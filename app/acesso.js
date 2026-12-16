// Acesso via Firebase: login Google, cadastro de pessoas (usuário/gerente) e registro de uso.
// Quem protege os dados são as regras do Firestore (firestore.rules); este módulo só conversa com elas.
import { ACESSO } from "./acesso-config.js";

const CDN = "https://www.gstatic.com/firebasejs/12.19.0/";
const ANO = 365 * 24 * 3600e3;
let fb = null;            // { auth, db, A: módulo auth, F: módulo firestore }
let explicito = false;    // login feito agora pelo botão (registra "login"; senão, "acesso")

export const configurado = () => Boolean(ACESSO.firebase && ACESSO.firebase.apiKey);
export const doDominio = (email) => ACESSO.dominios.some((d) => String(email || "").toLowerCase().endsWith("@" + d.toLowerCase()));
export const ehDono = (email) => Boolean(ACESSO.dono) && String(email || "").toLowerCase() === ACESSO.dono.toLowerCase();

async function carregar() {
  if (fb) return fb;
  const [app, A, F] = await Promise.all([import(CDN + "firebase-app.js"), import(CDN + "firebase-auth.js"), import(CDN + "firebase-firestore.js")]);
  const a = app.initializeApp(ACESSO.firebase);
  fb = { auth: A.getAuth(a), db: F.getFirestore(a), A, F };
  return fb;
}

// Observa o login. `cb` recebe { estado: "fora" | "negado" | "dominio" | "ok" | "erro", usuario?, msg? }.
// usuario = { email, nome, papel: "usuario" | "gerente", dono }
export async function observar(cb) {
  if (!configurado()) return cb({ estado: "fora" });
  let f;
  try { f = await carregar(); } catch { return cb({ estado: "erro", msg: "Não foi possível carregar o login. Verifique a conexão." }); }
  f.A.onAuthStateChanged(f.auth, async (u) => {
    if (!u) return cb({ estado: "fora" });
    const email = u.email.toLowerCase();
    if (!u.emailVerified || !doDominio(email)) {
      await f.A.signOut(f.auth);
      return cb({ estado: "dominio", msg: `A conta ${email} não é de um domínio autorizado (${ACESSO.dominios.map((d) => "@" + d).join(", ")}).` });
    }
    try {
      const snap = await f.F.getDoc(f.F.doc(f.db, "usuarios", email));
      let papel = snap.exists() ? snap.data().papel : null;
      if (ehDono(email)) {
        if (papel !== "gerente") await f.F.setDoc(f.F.doc(f.db, "usuarios", email), { papel: "gerente", alteradoPor: email, alteradoEm: f.F.serverTimestamp() });
        papel = "gerente";
      }
      if (!papel) {
        await registrar("negado", {}, email).catch(() => {});
        await f.A.signOut(f.auth);
        return cb({ estado: "negado", msg: `A conta ${email} ainda não tem acesso. Peça a um gerente para incluí-la.` });
      }
      const usuario = { email, nome: u.displayName || email, papel, dono: ehDono(email) };
      registrar(explicito ? "login" : "acesso", {}, email).catch(() => {});
      explicito = false;
      cb({ estado: "ok", usuario });
    } catch (e) {
      cb({ estado: "erro", msg: "Não foi possível conferir o acesso agora. Tente de novo em instantes." });
    }
  });
}

export async function entrar() {
  const f = await carregar();
  const p = new f.A.GoogleAuthProvider();
  if (ACESSO.dominios.length === 1) p.setCustomParameters({ hd: ACESSO.dominios[0], prompt: "select_account" });
  else p.setCustomParameters({ prompt: "select_account" });
  explicito = true;
  try { await f.A.signInWithPopup(f.auth, p); }
  catch (e) {
    explicito = false;
    if (e && /popup-closed|cancelled-popup/.test(e.code || "")) return;
    throw new Error(/popup-blocked/.test(e?.code || "") ? "O navegador bloqueou a janela de login. Permita pop-ups para este site e tente de novo."
      : /unauthorized-domain/.test(e?.code || "") ? "Este endereço ainda não foi autorizado no Firebase (Domínios autorizados)."
      : "Não foi possível entrar. Tente de novo.");
  }
}

export async function sair(email) {
  const f = await carregar();
  if (email) await registrar("saida", {}, email).catch(() => {});
  await f.A.signOut(f.auth);
}

export async function registrar(evento, extra = {}, email) {
  const f = await carregar();
  const quem = (email || f.auth.currentUser?.email || "").toLowerCase();
  return f.F.addDoc(f.F.collection(f.db, "registros"), {
    email: quem, evento, quando: f.F.serverTimestamp(), expira: f.F.Timestamp.fromMillis(Date.now() + ANO), ...extra,
  });
}

export const registrarLaudo = (contrato, veredito) => ACESSO.registrarLaudos && configurado()
  ? registrar("laudo", { contrato: contrato || "", veredito }).catch(() => {}) : Promise.resolve();

// ------------------------------------------------------------ administração (só gerentes; as regras conferem)
export async function listarUsuarios() {
  const f = await carregar();
  const s = await f.F.getDocs(f.F.collection(f.db, "usuarios"));
  return s.docs.map((d) => ({ email: d.id, ...d.data(), alteradoEm: d.data().alteradoEm?.toMillis?.() || null }))
    .sort((a, b) => (a.papel === b.papel ? a.email.localeCompare(b.email) : a.papel === "gerente" ? -1 : 1));
}

export async function salvarUsuario(email, papel, eu, novo) {
  email = String(email || "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+$/.test(email)) throw new Error("E-mail inválido.");
  if (!doDominio(email)) throw new Error(`Só e-mails ${ACESSO.dominios.map((d) => "@" + d).join(" ou ")} podem ter acesso.`);
  if (ehDono(email) && !ehDono(eu)) throw new Error("O cadastro do dono só pode ser alterado por ele mesmo.");
  const f = await carregar();
  await f.F.setDoc(f.F.doc(f.db, "usuarios", email), { papel, alteradoPor: eu, alteradoEm: f.F.serverTimestamp() });
  await registrar(novo ? "incluido" : "alterado", { alvo: email, papel }, eu).catch(() => {});
}

export async function removerUsuario(email, eu) {
  if (email === eu) throw new Error("Você não pode remover o próprio acesso.");
  if (ehDono(email)) throw new Error("O dono não pode ser removido.");
  const f = await carregar();
  await f.F.deleteDoc(f.F.doc(f.db, "usuarios", email));
  await registrar("removido", { alvo: email }, eu).catch(() => {});
}

// Registros mais recentes primeiro, em páginas.
export async function listarRegistros(depois = null, n = 200) {
  const f = await carregar();
  const partes = [f.F.collection(f.db, "registros"), f.F.orderBy("quando", "desc")];
  if (depois) partes.push(f.F.startAfter(depois));
  partes.push(f.F.limit(n));
  const s = await f.F.getDocs(f.F.query(...partes));
  return {
    itens: s.docs.map((d) => ({ id: d.id, ...d.data(), quando: d.data().quando?.toMillis?.() || null })),
    cursor: s.docs.length === n ? s.docs[s.docs.length - 1] : null,
  };
}
