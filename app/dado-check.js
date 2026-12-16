// Aba Endereço (antes "Dado Check"): verificação do endereço declarado pelos pernoites do veículo.
// Fluxo: login Google → endereço (IPTU + garagem → raio) → arquivo do rastreador → resultado → laudo.
// Nada é guardado nem enviado: o arquivo é lido no aparelho; só o mapeamento de colunas fica salvo.
import { ACESSO } from "./acesso-config.js";
import * as Acesso from "./acesso.js";
import { state, loadStreets, loadRecords, viaCep, findStreets, parseQuery, geocode, reverseGeocode } from "./iptu.js";
import { decode, infer } from "./engine.js";
import { prettyStreet, titleCase } from "./normalize.js";
import * as E from "./dado-engine.js";
import { gerarCSV, DEMO_CASA, DEMO_ESTAC, DEMO_LOCAIS, CENARIOS } from "./dado-demo.js";

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const SHEETJS = "https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs";

const S = { usuario: null, demo: false, endereco: null, guarda: null, arquivo: null, mapa: null, resultado: null, privado: null, consultas: {} };
const LIMPO = { endereco: null, guarda: null, arquivo: null, mapa: null, resultado: null, privado: null, consultas: {} };

const st = (id, msg, err = false) => { const el = $(id); el.textContent = msg || ""; el.classList.toggle("err", err); };

// ================================================================ acesso
// `aoMudarUsuario(usuario|null)` avisa o app (para mostrar a aba Administração a gerentes).
export function initDadoCheck(aoMudarUsuario = () => {}) {
  $("#dc-demo").onclick = () => entrar({ email: "demonstração", nome: "Demonstração" }, true);
  $("#dc-sair").onclick = sair;
  $("#dc-end").addEventListener("submit", localizar);
  $("#dc-file").addEventListener("change", (e) => { const f = e.target.files[0]; if (f) lerArquivo(f); e.target.value = ""; });
  $("#dc-exemplos").innerHTML = `<p class="hint">Escolha um caso. O arquivo é gerado aqui mesmo, no formato de uma planilha exportada.</p>
    <div class="dc-casos">${Object.entries(CENARIOS).map(([k, c]) => `<button type="button" class="dc-caso" data-c="${k}"><b>${esc(c.titulo)}</b><small>${esc(c.resumo)}</small></button>`).join("")}</div>`;
  $("#dc-exemplos").querySelectorAll("[data-c]").forEach((b) => b.onclick = () => exemplo(b.dataset.c));

  if (!Acesso.configurado()) {
    $("#dc-gate-msg").textContent = "O login com Google ainda não foi configurado neste site. Enquanto isso, só a demonstração está disponível.";
    return;
  }
  const dom = ACESSO.dominios.map((d) => "@" + d).join(" ou ");
  $("#dc-gate-msg").textContent = `Entre com sua conta Google ${dom} para verificar um locatário.`;
  $("#dc-google").innerHTML = `<button type="button" class="dc-google-btn" id="dc-entrar"><svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true"><path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92a8.78 8.78 0 0 0 2.68-6.62z"/><path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z"/><path fill="#FBBC05" d="M3.97 10.72A5.4 5.4 0 0 1 3.68 9c0-.6.1-1.18.29-1.72V4.95H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.05l3.01-2.33z"/><path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z"/></svg>Entrar com Google</button>`;
  $("#dc-entrar").onclick = async () => {
    $("#dc-gate-msg").classList.remove("err");
    try { await Acesso.entrar(); } catch (e) { negar(e.message); }
  };
  Acesso.observar(({ estado, usuario, msg }) => {
    aoMudarUsuario(estado === "ok" ? usuario : null);
    if (estado === "ok") {
      if (!S.usuario || S.demo || S.usuario.email !== usuario.email) entrar(usuario, false);
      else S.usuario = usuario;
      return;
    }
    if (S.usuario && !S.demo) limparSessao();
    if (msg) negar(msg);
  });
}

const negar = (msg) => { $("#dc-gate-msg").textContent = msg; $("#dc-gate-msg").classList.add("err"); };

function entrar(usuario, demo) {
  Object.assign(S, { usuario, demo, ...LIMPO });
  $("#dc-gate").hidden = true; $("#dc-app").hidden = false;
  $("#dc-quem").textContent = demo ? "Modo demonstração" : `${usuario.email}${usuario.papel === "gerente" ? " · gerente" : ""}`;
  $("#dc-sair").textContent = demo ? "Encerrar demonstração" : "Sair";
  $("#dc-demo-aviso").hidden = !demo;
  $("#dc-exemplos").hidden = !demo;
  $("#dc-arquivo-wrap").hidden = demo;
  reiniciar();
  if (demo) definirEndereco({ texto: "Endereço fictício de demonstração · São Paulo", lat: DEMO_CASA.lat, lon: DEMO_CASA.lon, ponto: "exato",
    garagem: { code: "sim", label: "Sim (simulado)" } });
}

async function sair() {
  if (S.demo || !S.usuario) return limparSessao();
  try { await Acesso.sair(S.usuario.email); } catch { limparSessao(); }   // a saída real chega pelo observar()
}

function limparSessao() {
  Object.assign(S, { usuario: null, demo: false, ...LIMPO });
  $("#dc-app").hidden = true; $("#dc-gate").hidden = false;
  $("#dc-gate-msg").classList.remove("err");
  if (Acesso.configurado()) $("#dc-gate-msg").textContent = `Entre com sua conta Google ${ACESSO.dominios.map((d) => "@" + d).join(" ou ")} para verificar um locatário.`;
  reiniciar();
}

function reiniciar() {
  $("#dc-end").reset(); $("#dc-ids").reset?.();
  for (const id of ["#dc-escolha", "#dc-end-res", "#dc-guarda", "#dc-colunas", "#dc-p3"]) { $(id).hidden = true; $(id).innerHTML = ""; }
  $("#dc-p2").hidden = false; $("#dc-end").hidden = false;
  st("#dc-st1", ""); st("#dc-st2", "");
}

// ================================================================ passo 1: endereço
async function localizar(e) {
  e.preventDefault();
  const btn = $("#dc-end button[type=submit]"); btn.disabled = true;
  $("#dc-escolha").hidden = true;
  try {
    let { street, cep, num, bairro = "" } = parseQuery($("#dc-q").value, $("#dc-n").value.replace(/\D/g, ""));
    let cidade = "São Paulo", uf = "SP";
    if (cep) {
      st("#dc-st1", "Consultando o CEP…");
      const c = await viaCep(cep);
      street = c.logradouro; bairro = c.bairro; cidade = c.localidade; uf = c.uf;
      if (!street) throw new Error("Este CEP é geral da cidade. Digite o nome da rua.");
    }
    if (!num) { $("#dc-n").focus(); throw new Error("Informe o número do imóvel."); }
    if (cidade !== "São Paulo" || !state.meta) {
      // Fora da capital (ou sem base): sem IPTU, segue só com a localização.
      return await fecharEndereco({ nome: street, num, bairro, cidade, uf, garagem: null,
        motivo: cidade !== "São Paulo" ? `${cidade} não publica o IPTU em dados abertos` : "base do IPTU não carregada neste site" });
    }
    st("#dc-st1", "Procurando a rua…");
    await loadStreets();
    const { exact, fuzzy } = findStreets(street, cep, bairro);
    const lista = exact.length ? exact : fuzzy;
    if (!lista.length) throw new Error("Rua não encontrada no cadastro da capital. Confira a grafia ou tente pelo CEP.");
    if (lista.length === 1 && exact.length) return await comRua(lista[0], num);
    st("#dc-st1", "");
    $("#dc-escolha").innerHTML = `<h4>${exact.length ? "Há mais de uma rua com esse nome. Qual delas?" : "Você quis dizer"}</h4><ul class="dc-lista">${lista.map((s, i) =>
      `<li><button type="button" data-i="${i}"><span>${esc(prettyStreet(s.nome))}</span><small>${esc(titleCase(s.bairro))}</small></button></li>`).join("")}</ul>`;
    $("#dc-escolha").hidden = false;
    $("#dc-escolha").querySelectorAll("[data-i]").forEach((b) => b.onclick = () => { $("#dc-escolha").hidden = true; comRua(lista[+b.dataset.i], num); });
  } catch (err) { st("#dc-st1", err.message || "Algo falhou. Tente de novo.", true); }
  finally { btn.disabled = false; }
}

async function comRua(street, num) {
  try {
    st("#dc-st1", "Consultando o cadastro do IPTU…");
    const recs = await loadRecords(street.codlog);
    const arr = recs[String(+num)];
    let garagem = null, motivo = "número não encontrado no IPTU";
    if (arr) { const v = infer(decode(arr, state.meta)); garagem = { code: v.code, label: v.label }; motivo = ""; }
    await fecharEndereco({ nome: street.nome, num: +num, bairro: street.bairro, cidade: "São Paulo", uf: "SP", garagem, motivo });
  } catch (err) { st("#dc-st1", err.message || "Algo falhou. Tente de novo.", true); }
}

async function fecharEndereco({ nome, num, bairro, cidade, uf, garagem, motivo }) {
  const rua = prettyStreet(nome);
  const texto = `${rua}, ${num}${bairro ? " - " + titleCase(bairro) : ""}, ${cidade} - ${uf}`;
  st("#dc-st1", "Localizando o imóvel no mapa…");
  const g = await geocode(`${rua}, ${num}, ${cidade} - ${uf}`, { rua, num, cidade, uf });
  st("#dc-st1", "");
  definirEndereco({ texto, lat: g ? +g.lat : null, lon: g ? +g.lon : null, ponto: g ? (g.exato ? "exato" : "aproximado") : "ausente",
    garagem: garagem || { code: null, label: `Sem dado (${motivo})` } });
}

function definirEndereco(end) {
  end.raio = E.raioPorGaragem(end.garagem?.code);
  S.endereco = end;
  $("#dc-end").hidden = true;
  const pontoTxt = { exato: "no imóvel", aproximado: "aproximado: número não localizado com precisão", manual: "informado manualmente", ausente: "não localizado" }[end.ponto];
  const precisa = end.ponto === "aproximado" || end.ponto === "ausente";
  $("#dc-end-res").innerHTML = `
    <div class="dc-endereco">
      <div class="dc-end-txt">${esc(end.texto)}</div>
      <dl class="dc-ficha">
        <dt>Garagem no IPTU</dt><dd class="v-${esc(end.garagem?.code || "indet")}"><b>${esc(end.garagem?.label || "—")}</b></dd>
        <dt>Raio da verificação</dt><dd>${end.raio} m ${end.garagem?.code === "sim" || end.garagem?.code === "provavel" ? "(carro dorme no lote)" : "(carro pode dormir na rua)"}</dd>
        <dt>Ponto no mapa</dt><dd class="${precisa ? "dc-alerta" : ""}">${esc(pontoTxt)}</dd>
      </dl>
      ${end.lat != null && !S.demo ? `<a class="dc-mapa" href="https://www.google.com/maps/search/?api=1&query=${end.lat},${end.lon}" target="_blank" rel="noopener">Conferir o ponto no mapa</a>` : ""}
    </div>
    ${precisa ? `<p class="note">${end.ponto === "ausente" ? "O endereço não foi encontrado no mapa." : "O mapa não tem este número exato (achou a rua ou estimou a posição): o ponto pode estar longe do imóvel."}
      Para precisão, no Google Maps toque e segure sobre o imóvel e copie os números que aparecem (ex.: -23.5733, -46.6417).</p>` : ""}
    ${S.demo ? "" : `<details class="dc-ajuste" ${precisa ? "open" : ""}><summary>Ajustar o ponto do imóvel</summary>
      <div class="dc-linha"><input id="dc-coord" type="text" inputmode="decimal" placeholder="-23.5733, -46.6417" spellcheck="false">
      <button type="button" class="ghost" id="dc-coord-ok">Usar</button></div></details>`}
    <div class="dc-linha dc-acoes-end">
      ${end.ponto === "aproximado" ? `<button type="button" class="ghost" id="dc-aprox">Usar ponto aproximado</button>` : ""}
      ${S.demo ? "" : `<button type="button" class="ghost" id="dc-trocar">Trocar endereço</button>`}
    </div>`;
  $("#dc-end-res").hidden = false;
  if ($("#dc-trocar")) $("#dc-trocar").onclick = () => { S.endereco = null; S.guarda = null; reiniciar(); };
  renderGuarda();
  const ok = $("#dc-coord-ok");
  if (ok) ok.onclick = () => {
    const m = ($("#dc-coord").value.match(/-?\d+(?:[.,]\d+)?/g) || []).map(E.num);
    if (m.length < 2 || Math.abs(m[0]) > 90 || Math.abs(m[1]) > 180) return st("#dc-st1", "Coordenadas inválidas. Use o formato -23.5733, -46.6417.", true);
    st("#dc-st1", "");
    definirEndereco({ ...end, lat: m[0], lon: m[1], ponto: "manual" });
  };
  const aprox = $("#dc-aprox");
  if (aprox) aprox.onclick = () => { end.confirmadoAprox = true; aprox.remove(); reanalisar(); };
  reanalisar();
}


// ---------------------------------------------------------------- local de guarda declarado
function renderGuarda() {
  const g = S.guarda, el = $("#dc-guarda");
  const valido = g && (g.ponto === "exato" || g.ponto === "manual");
  let corpo;
  if (g) {
    corpo = `<div class="dc-endereco dc-guarda-on">
        <div class="dc-end-txt">${esc(g.texto)}</div>
        <dl class="dc-ficha">
          <dt>Tipo</dt><dd>${esc(g.rotulo || "—")}</dd>
          <dt>Ponto no mapa</dt><dd class="${valido ? "" : "dc-alerta"}">${valido ? (g.ponto === "manual" ? "informado manualmente" : "no imóvel") : "aproximado: cole as coordenadas abaixo"}</dd>
        </dl>
        ${g.lat != null && !S.demo ? `<a class="dc-mapa" href="https://www.google.com/maps/search/?api=1&query=${g.lat},${g.lon}" target="_blank" rel="noopener">Conferir o ponto no mapa</a>` : ""}
      </div>
      ${valido || S.demo ? "" : `<div class="dc-linha"><input id="dc-g-coord" type="text" inputmode="decimal" placeholder="-23.5763, -46.6385" spellcheck="false">
        <button type="button" class="ghost" id="dc-g-coord-ok">Usar</button></div>`}
      <div class="dc-linha dc-acoes-end"><button type="button" class="ghost" id="dc-g-tirar">Remover local de guarda</button></div>`;
  } else if (S.demo) {
    corpo = `<button type="button" class="ghost dc-g-demo" id="dc-g-demo">Declarar o estacionamento fictício (a ~450 m) como local de guarda</button>`;
  } else {
    corpo = `<details class="dc-ajuste"><summary>Informar garagem ou estacionamento onde o carro fica</summary>
        <form id="dc-g-form" class="fields dc-g-form" autocomplete="off">
          <label class="field street"><span>Rua ou CEP</span><input id="dc-g-q" type="text" required></label>
          <label class="field number"><span>Número</span><input id="dc-g-n" type="text" inputmode="numeric"></label>
          <button class="ghost" type="submit">Localizar</button>
        </form></details>`;
  }
  el.innerHTML = `<h4>Local de guarda declarado <small>opcional</small></h4>
    <p class="hint">Se o contrato informa que o carro fica numa garagem ou estacionamento fora do endereço, as noites lá contam como compatíveis.</p>${corpo}`;
  el.hidden = false;
  const on = (id, fn) => { const b = $(id); if (b) b.onclick = fn; };
  on("#dc-g-tirar", () => { S.guarda = null; renderGuarda(); reanalisar(); });
  on("#dc-g-demo", () => { const l = DEMO_LOCAIS.find((x) => x.tipo === "estacionamento");
    S.guarda = { texto: l.endereco, lat: DEMO_ESTAC.lat, lon: DEMO_ESTAC.lon, ponto: "exato", rotulo: l.rotulo }; renderGuarda(); reanalisar(); });
  on("#dc-g-coord-ok", () => {
    const m = ($("#dc-g-coord").value.match(/-?\d+(?:[.,]\d+)?/g) || []).map(E.num);
    if (m.length < 2 || Math.abs(m[0]) > 90 || Math.abs(m[1]) > 180) return st("#dc-st1", "Coordenadas inválidas. Use o formato -23.5763, -46.6385.", true);
    st("#dc-st1", ""); Object.assign(S.guarda, { lat: m[0], lon: m[1], ponto: "manual" }); renderGuarda(); reanalisar();
  });
  const f = $("#dc-g-form");
  if (f) f.onsubmit = async (e) => { e.preventDefault(); await localizarGuarda($("#dc-g-q").value, $("#dc-g-n").value.replace(/\D/g, "")); };
}

async function localizarGuarda(q, n) {
  try {
    let { street, cep, num, bairro = "" } = parseQuery(q, n);
    let cidade = "São Paulo", uf = "SP";
    if (cep) { const c = await viaCep(cep); street = c.logradouro; bairro = c.bairro; cidade = c.localidade; uf = c.uf; }
    if (!street) throw new Error("Informe a rua do local de guarda.");
    st("#dc-st1", "Localizando o local de guarda…");
    let rotulo = "Não identificado no IPTU", nome = street;
    if (cidade === "São Paulo" && state.meta && num) {
      await loadStreets();
      const { exact, fuzzy } = findStreets(street, cep, bairro);
      const rua = exact[0] || fuzzy[0];
      if (rua) {
        nome = rua.nome; bairro = rua.bairro;
        const arr = (await loadRecords(rua.codlog))[String(+num)];
        if (arr) rotulo = E.classificarLocal({ rec: decode(arr, state.meta) }).rotulo;
      }
    }
    const texto = `${prettyStreet(nome)}${num ? ", " + num : ""}${bairro ? " - " + titleCase(bairro) : ""}, ${cidade} - ${uf}`;
    const g = await geocode(`${prettyStreet(nome)}${num ? ", " + num : ""}, ${cidade} - ${uf}`, num ? { rua: prettyStreet(nome), num, cidade, uf } : null);
    st("#dc-st1", "");
    S.guarda = { texto, rotulo, lat: g ? +g.lat : null, lon: g ? +g.lon : null, ponto: g ? (g.exato ? "exato" : "aproximado") : "ausente" };
    renderGuarda(); reanalisar();
  } catch (err) { st("#dc-st1", err.message || "Não consegui localizar o local de guarda.", true); }
}

function reanalisar() { if (S.arquivo) analisar(); }

// O ponto do imóvel serve para a análise se for exato, informado à mão ou aceito como aproximado.
const pontoPronto = (end) => end && end.lat != null && (end.ponto === "exato" || end.ponto === "manual" || end.confirmadoAprox);

// ================================================================ passo 2: arquivo
async function exemplo(c) {
  const texto = gerarCSV(c);
  const bytes = new TextEncoder().encode(texto);
  await carregarTabela({ nome: `exemplo-${c}.csv`, tamanho: bytes.length, hash: await sha256(bytes), linhas: E.parseCSV(texto), exemplo: c });
}

async function lerArquivo(f) {
  try {
    st("#dc-st2", "Lendo o arquivo…");
    const buf = await f.arrayBuffer();
    let linhas;
    if (/\.xlsx?$/i.test(f.name)) {
      const XLSX = await import(SHEETJS);
      const wb = XLSX.read(buf, { type: "array", cellDates: false });
      // usa a aba com mais linhas
      const ws = wb.SheetNames.map((n) => wb.Sheets[n]).sort((a, b) => (XLSX.utils.decode_range(b["!ref"] || "A1").e.r) - (XLSX.utils.decode_range(a["!ref"] || "A1").e.r))[0];
      linhas = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: "" }).filter((r) => r.some((x) => String(x).trim() !== ""));
    } else linhas = E.parseCSV(E.decodeBytes(buf));
    await carregarTabela({ nome: f.name, tamanho: f.size, hash: await sha256(buf), linhas });
  } catch (err) {
    st("#dc-st2", /import|fetch|module/i.test(String(err)) ? "Não consegui carregar o leitor de Excel. Verifique a conexão ou exporte em CSV." : "Não consegui ler este arquivo. Tente exportar em CSV.", true);
  }
}

async function sha256(buf) {
  const h = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function carregarTabela(arq) {
  if (arq.linhas.length < 3) return st("#dc-st2", "O arquivo está vazio ou não tem linhas de dados.", true);
  const h = E.findHeader(arq.linhas);
  arq.cab = arq.linhas[h].map((x, i) => String(x).trim() || `Coluna ${i + 1}`);
  arq.dados = arq.linhas.slice(h + 1);
  delete arq.linhas;
  S.arquivo = arq; S.resultado = null;
  const chave = "dado-map:" + arq.cab.join("|");
  let salvo = null; try { salvo = JSON.parse(localStorage.getItem(chave)); } catch {}
  S.mapa = salvo || E.guessMapping(arq.cab, arq.dados.slice(0, 50));
  st("#dc-st2", `${arq.nome}: ${arq.dados.length.toLocaleString("pt-BR")} linhas.`);
  colunas(E.mappingProblems(S.mapa).length > 0);
  if (!E.mappingProblems(S.mapa).length) analisar();
}

function colunas(aberto) {
  const a = S.arquivo, m = S.mapa;
  const amostra = (j) => { const v = a.dados.find((r) => String(r[j] ?? "").trim() !== "")?.[j]; return v == null ? "" : String(v).slice(0, 28); };
  const opcoes = (campo) => `<option value="">— não usar —</option>` + a.cab.map((c, j) => `<option value="${j}" ${m[campo] === j ? "selected" : ""}>${esc(c)}${amostra(j) ? ` · ${esc(amostra(j))}` : ""}</option>`).join("");
  const resumo = E.CAMPOS.filter(([k]) => m[k] != null).map(([, rot]) => rot.replace(/ \(.*\)/, "")).join(", ");
  const prob = E.mappingProblems(m);
  $("#dc-colunas").innerHTML = `<details class="dc-map" ${aberto ? "open" : ""}>
      <summary>${prob.length ? "Indique as colunas do arquivo" : `Colunas reconhecidas: ${esc(resumo)}`}<span>ajustar</span></summary>
      <div class="dc-map-grid">${E.CAMPOS.map(([k, rot]) => `<label class="field"><span>${esc(rot)}</span><select data-k="${k}">${opcoes(k)}</select></label>`).join("")}</div>
      ${prob.length ? `<p class="status err">${esc(prob.join(" "))}</p>` : ""}
      <button type="button" class="primary" id="dc-map-ok">Analisar com estas colunas</button>
    </details>`;
  $("#dc-colunas").hidden = false;
  $("#dc-map-ok").onclick = () => {
    const novo = {};
    $("#dc-colunas").querySelectorAll("select").forEach((s) => { if (s.value !== "") novo[s.dataset.k] = +s.value; });
    S.mapa = novo;
    const p = E.mappingProblems(novo);
    if (p.length) return colunas(true);
    try { localStorage.setItem("dado-map:" + a.cab.join("|"), JSON.stringify(novo)); } catch {}
    colunas(false);
    analisar();
  };
}

// ================================================================ passo 3: resultado
const VEREDITOS = {
  compativel: { palavra: "Compatível", cls: "sim", frase: "O carro pernoita no endereço declarado na maior parte dos dias." },
  manual: { palavra: "Verificar", cls: "possivel", frase: "O carro dorme com frequência numa garagem, num estacionamento ou num local próximo do endereço. Confirme com o locatário e, se for o caso, registre o local de guarda." },
  inconclusivo: { palavra: "Inconclusivo", cls: "possivel", frase: "O carro divide os pernoites entre o endereço e outros locais. Requer revisão humana." },
  divergente: { palavra: "Divergente", cls: "improvavel", frase: "O carro pernoita, na maior parte dos dias, longe do endereço declarado. Requer revisão humana." },
  insuficiente: { palavra: "Sem conclusão", cls: "indet", frase: "Há poucos dias com pernoite identificável no arquivo para concluir." },
  aproximado: { palavra: "Sem conclusão", cls: "indet", frase: "O ponto do imóvel é aproximado, então a distância até os pernoites pode ser erro do mapa, para mais ou para menos. Cole as coordenadas do imóvel no passo 1 para concluir." },
};
const STATUS = { casa: "Pernoite no endereço", guarda: "Pernoite no local de guarda", manual: "Pernoite em local a verificar", fora: "Pernoite fora", indef: "Sem parada longa", vazio: "Sem dados" };

const frase = (r) => r.veredito === "compativel" && r.contagem.guarda
  ? { ...VEREDITOS.compativel, frase: "O carro pernoita no endereço declarado ou no local de guarda declarado na maior parte dos dias." } : VEREDITOS[r.veredito];
const guardaValida = () => S.guarda && (S.guarda.ponto === "exato" || S.guarda.ponto === "manual");

function analisar() {
  const end = S.endereco, a = S.arquivo;
  if (!a) return;
  if (!end || !pontoPronto(end)) {
    $("#dc-p3").hidden = true;
    return st("#dc-st2", !end
      ? `${a.nome}: arquivo lido (${a.dados.length.toLocaleString("pt-BR")} linhas). Agora informe o endereço declarado no passo 1 para ver o resultado.`
      : end.lat == null
        ? `${a.nome}: arquivo lido. O endereço não foi localizado no mapa: no passo 1, cole as coordenadas do imóvel para ver o resultado.`
        : `${a.nome}: arquivo lido. O ponto do imóvel no mapa é aproximado: no passo 1, cole as coordenadas do imóvel ou toque em “Usar ponto aproximado” para ver o resultado.`);
  }
  const { pontos, rejeitadas } = E.toPoints(a.dados, S.mapa);
  const g = guardaValida() ? { lat: S.guarda.lat, lon: S.guarda.lon } : null;
  const res = E.analisar(pontos, { lat: end.lat, lon: end.lon }, end.raio, g, { pontoAproximado: end.ponto === "aproximado" });
  if (res.erro) { $("#dc-p3").hidden = true; return st("#dc-st2", res.erro, true); }
  const { privado, ...r } = res;
  r.rejeitadas = rejeitadas;
  r.emitido = Date.now();
  S.resultado = r; S.privado = { ...privado, enderecos: {} }; S.consultas = {};
  mostrar(r, true);
  identificar(r);
}

// Identifica o tipo dos locais recorrentes (garagem, estacionamento, residência…): até 3 locais.
let seqId = 0;
async function identificar(r) {
  const seq = ++seqId, locais = S.privado.recorrentes.slice(0, 3);
  for (let i = 0; i < locais.length; i++) {
    const p = locais[i];
    let cls, endereco = null;
    if (S.demo) {
      const l = DEMO_LOCAIS.find((x) => E.distM(x, p) <= 300);
      cls = l ? { tipo: l.tipo, rotulo: l.rotulo, fonte: l.fonte } : E.classificarLocal({});
      endereco = l ? l.endereco : null;
    } else {
      if (i > 0) await new Promise((ok) => setTimeout(ok, 1100));   // limite do OpenStreetMap: 1 consulta por segundo
      const rg = await reverseGeocode(p.lat, p.lon);
      let rec = null;
      if (rg && rg.rua && state.meta && /s[aã]o paulo/i.test(rg.cidade)) { try { rec = await registroProximo(rg.rua, rg.cep, rg.numero); } catch {} }
      cls = E.classificarLocal({ osm: rg ? { categoria: rg.categoria, tipo: rg.tipo } : null, rec });
      if (rg && rg.rua) endereco = `${rg.rua}${rg.numero ? ", " + rg.numero : ""}${rg.bairro ? " - " + rg.bairro : ""} (endereço aproximado do ponto)`;
    }
    if (seq !== seqId || S.resultado !== r) return;
    Object.assign(r.recorrentes[i], cls);
    S.privado.enderecos[i] = endereco;
    Object.assign(r, E.concluir(r));
    mostrar(r, false);
  }
}

async function registroProximo(rua, cep, numero) {
  await loadStreets();
  const { exact, fuzzy } = findStreets(rua, cep, "");
  const s = exact[0] || fuzzy[0];
  const n = +numero;
  if (!s || !n) return null;
  const recs = await loadRecords(s.codlog);
  const k = Object.keys(recs).map(Number).filter((x) => Math.abs(x - n) <= 30).sort((a, b) => Math.abs(a - n) - Math.abs(b - n))[0];
  return k ? decode(recs[String(k)], state.meta) : null;
}

const dataBR = (t) => new Date(t).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const diaBR = (iso) => { const [y, m, d] = iso.split("-"); return `${d}/${m}`; };
const pct = (x) => `${Math.round(x * 100)}%`;
const horas = (h) => `${Math.round(h)} h`;
const ehManual = (x) => x.proximo || E.TIPOS_GUARDA.has(x.tipo);

function faixa(r) {
  const dias = r.dias;
  const primeiro = new Date(dias[0].data + "T12:00:00Z").getUTCDay();
  const vazios = (primeiro + 6) % 7;     // calendário de segunda a domingo
  const cel = dias.map((d) => {
    const det = d.status === "casa" ? `${horas(d.horas)} parado no endereço`
      : d.status === "guarda" ? `${horas(d.horas)} parado no local de guarda`
      : d.status === "fora" || d.status === "manual" ? `${horas(d.horas)} parado a ${E.fmtDist(d.dist)} do endereço`
      : d.status === "indef" ? "nenhuma parada de 3 h ou mais" : "sem registros";
    return `<li class="d-${d.status}" title="${diaBR(d.data)} (noite): ${esc(STATUS[d.status])} · ${esc(det)}"><span>${+d.data.slice(8)}</span></li>`;
  });
  const leg = [["casa", "No endereço"], r.guarda && ["guarda", "Local de guarda"], r.contagem.manual && ["manual", "A verificar"], ["fora", "Fora"],
    ["indef", "Sem parada longa"], ["vazio", "Sem dados"]].filter(Boolean);
  return `<div class="dc-semana" aria-hidden="true"><span>S</span><span>T</span><span>Q</span><span>Q</span><span>S</span><span>S</span><span>D</span></div>
    <ol class="dc-dias" aria-label="Pernoites por dia">${"<li class=\"d-pad\"></li>".repeat(vazios)}${cel.join("")}</ol>
    <ul class="dc-legenda">${leg.map(([k, t]) => `<li class="d-${k}">${t}</li>`).join("")}</ul>`;
}

function locaisHTML(r, tela) {
  if (!r.recorrentes.length && !r.dispersos) return "";
  const itens = r.recorrentes.map((x, i) => {
    const tipo = x.tipo ? `${esc(x.rotulo)}${x.fonte ? ` <small>(${esc(x.fonte)})</small>` : ""}`
      : i < 3 && tela ? "identificando o tipo de local…" : "tipo de local não verificado";
    const consulta = S.consultas[i];
    const endTxt = consulta ? `<div class="dc-rec-end">${esc(consulta.endereco || "Endereço não encontrado para este ponto.")}${tela ? "" : ` · consultado em ${dataBR(consulta.quando)}`}</div>` : "";
    const botao = tela && !consulta && x.tipo ? `<button type="button" class="dc-link" data-ver="${i}">Mostrar endereço para verificação</button>` : "";
    return `<li class="${ehManual(x) ? "r-manual" : "r-fora"}">
      <div><b>${x.dias} noites</b> num mesmo local, a ${E.fmtDist(x.distancia)} do endereço${x.proximo ? " · <em>próximo</em>" : ""}</div>
      <div class="dc-rec-tipo">${tipo}</div>${endTxt}${botao}</li>`;
  });
  if (r.dispersos) itens.push(`<li class="r-fora"><div><b>${r.dispersos.dias} ${r.dispersos.dias === 1 ? "noite" : "noites"}</b> em locais variados, a ${E.fmtDist(r.dispersos.distancia)} do endereço (mediana)</div></li>`);
  return `<h4 class="dc-h4">Onde o carro dorme quando não está no endereço</h4><ul class="dc-recs">${itens.join("")}</ul>
    ${tela && r.recorrentes.some(ehManual) ? `<p class="note">Locais próximos (até 1 km) ou identificados como garagem ou estacionamento não contam como divergência: são para verificação manual. A identificação é um indício; o endereço do ponto pode ser o do lote vizinho.</p>` : ""}`;
}

function contaTexto(r) {
  const c = r.contagem, ok = c.casa + c.guarda;
  return `${ok} de ${c.validos} dias com pernoite no endereço${r.guarda ? " ou no local de guarda" : ""}${c.validos ? ` (${pct(r.taxa)})` : ""}${c.manual ? `; ${c.manual} em local a verificar` : ""}`;
}

function mostrar(r, rolar) {
  const v = frase(r), c = r.contagem, ok = c.casa + c.guarda;
  const nota = r.veredito === "compativel"
    ? "Indicador de compatibilidade, não prova de residência."
    : "Antes de qualquer medida, fale com o locatário e registre a explicação. Pernoites fora podem ter motivo legítimo (garagem alugada, casa de parente, oficina, viagem).";
  const pOk = c.validos ? Math.round(ok / c.validos * 100) : 0, pMan = c.validos ? Math.round(c.manual / c.validos * 100) : 0;
  $("#dc-p3").innerHTML = `
    <h3><span class="n">3</span> Resultado</h3>
    <div class="verdict v-${v.cls}">
      <div class="palavra">${v.palavra}</div>
      <div class="faixa">${ok} de ${c.validos} dias<small>com pernoite no endereço${r.guarda ? " ou no local de guarda" : ""}${c.validos ? ` (${pct(r.taxa)})` : ""}${c.manual ? ` · ${c.manual} a verificar` : ""}</small></div>
      <div class="medidor"><i class="m-ok" style="left:0;right:${100 - pOk}%"></i>${pMan ? `<i class="m-man" style="left:${pOk}%;right:${100 - pOk - pMan}%"></i>` : ""}</div>
    </div>
    <p class="headline">${esc(v.frase)}</p>
    ${faixa(r)}
    ${locaisHTML(r, true)}
    <ul class="evid dc-num">
      <li class="neutro">Período: ${dataBR(r.periodo.ini)} a ${dataBR(r.periodo.fim)} · ${r.posicoes.toLocaleString("pt-BR")} posições</li>
      <li class="neutro">Parado identificado pela ${r.metodo === "ignicao" ? "ignição desligada" : r.ignTravada ? "velocidade baixa (a ignição do arquivo não varia: possível defeito na instalação do rastreador)" : "velocidade baixa (o arquivo não tem ignição)"}</li>
      ${c.indef || c.vazio ? `<li class="neutro">${c.indef ? `${c.indef} ${c.indef === 1 ? "dia" : "dias"} sem parada longa` : ""}${c.indef && c.vazio ? " e " : ""}${c.vazio ? `${c.vazio} sem dados` : ""}, fora da conta</li>` : ""}
      ${r.rejeitadas ? `<li class="neutro">${r.rejeitadas.toLocaleString("pt-BR")} linhas sem data ou posição válidas foram ignoradas</li>` : ""}
    </ul>
    <p class="note">${esc(nota)}</p>
    <div class="acoes">
      <button type="button" class="cheio" id="dc-laudo">Gerar laudo</button>
      <button type="button" id="dc-outro">Outro arquivo</button>
      <button type="button" id="dc-novo">Nova verificação</button>
    </div>`;
  $("#dc-p3").hidden = false;
  $("#dc-p3").querySelectorAll("[data-ver]").forEach((b) => b.onclick = () => {
    const i = +b.dataset.ver;
    S.consultas[i] = { endereco: S.privado.enderecos[i] || null, quando: Date.now() };
    mostrar(r, false);
  });
  $("#dc-laudo").onclick = laudo;
  $("#dc-outro").onclick = () => S.demo ? $("#dc-exemplos").scrollIntoView({ behavior: "smooth" }) : $("#dc-file").click();
  $("#dc-novo").onclick = () => { if (S.demo) entrar(S.usuario, true); else { Object.assign(S, LIMPO); reiniciar(); } };
  if (rolar) $("#dc-p3").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
}

// ================================================================ laudo
function laudo() {
  const r = S.resultado, end = S.endereco, a = S.arquivo, v = frase(r), c = r.contagem, k = r.criterios;
  const placa = $("#dc-placa").value.trim().toUpperCase(), contrato = $("#dc-contrato").value.trim();
  const pontoTxt = (p) => ({ exato: "localizado no imóvel", aproximado: "aproximado (rua)", manual: "informado manualmente pelo operador" }[p] || p);
  const g = guardaValida() ? S.guarda : null;
  const el = $("#laudo");
  el.innerHTML = `
    ${S.demo ? `<div class="l-demo">DEMONSTRAÇÃO · DADOS FICTÍCIOS · SEM VALOR</div>` : ""}
    <header class="l-cab">
      <img src="icons/ocn.svg" alt="OCN" width="70">
      <div><h1>Laudo de verificação de endereço</h1><p>OCN Check · versão de teste · critérios ${esc(k.versao)} · emitido em ${dataBR(r.emitido)}</p></div>
    </header>
    <p class="l-teste">Versão de teste: os critérios ainda estão em calibração com casos reais. Use este laudo como apoio à análise, não como decisão.</p>
    <h2>Identificação</h2>
    <dl>
      <dt>Operador</dt><dd>${esc(S.usuario.email)}</dd>
      <dt>Contrato</dt><dd>${esc(contrato || "—")}</dd>
      <dt>Veículo (placa)</dt><dd>${esc(placa || "—")}</dd>
    </dl>
    <h2>Endereço declarado</h2>
    <dl>
      <dt>Endereço</dt><dd>${esc(end.texto)}</dd>
      <dt>Ponto de referência</dt><dd>${esc(pontoTxt(end.ponto))}</dd>
      <dt>Garagem (IPTU)</dt><dd>${esc(end.garagem?.label || "—")}</dd>
      <dt>Raio considerado</dt><dd>${end.raio} m</dd>
      <dt>Local de guarda declarado</dt><dd>${g ? `${esc(g.texto)} · ${esc(g.rotulo || "")} · ${esc(pontoTxt(g.ponto))} · raio ${k.raioGuarda} m` : "não informado"}</dd>
    </dl>
    <h2>Arquivo analisado</h2>
    <dl>
      <dt>Nome</dt><dd>${esc(a.nome)} (${(a.tamanho / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 0 })} KB)</dd>
      <dt>Impressão digital (SHA-256)</dt><dd class="l-hash">${esc(a.hash)}</dd>
      <dt>Período</dt><dd>${dataBR(r.periodo.ini)} a ${dataBR(r.periodo.fim)}</dd>
      <dt>Posições válidas</dt><dd>${r.posicoes.toLocaleString("pt-BR")}${r.rejeitadas ? ` (${r.rejeitadas.toLocaleString("pt-BR")} linhas ignoradas)` : ""}</dd>
      <dt>Critério de parada</dt><dd>${r.metodo === "ignicao" ? "ignição desligada" : r.ignTravada ? "velocidade baixa (ignição do arquivo não varia)" : "velocidade baixa"}</dd>
    </dl>
    <h2>Resultado</h2>
    <p class="l-ver l-${v.cls}"><b>${v.palavra}</b> · ${esc(contaTexto(r))}</p>
    ${r.contagem.validos ? `<p>Intervalo de confiança de 90% para a taxa no endereço: ${pct(r.intervalo[0])} a ${pct(r.intervalo[1])}.</p>` : ""}
    <p>${esc(v.frase)}</p>
    ${end.ponto === "aproximado" ? `<p class="l-teste">O ponto do imóvel usado é aproximado (rua localizada, número não). Diferenças podem decorrer de erro de localização.</p>` : ""}
    <p>Dias sem parada longa: ${c.indef} · dias sem dados: ${c.vazio} (não entram na conta).</p>
    ${faixa(r)}
    ${locaisHTML(r, false)}
    <h2>Critérios aplicados (${esc(k.versao)})</h2>
    <ul class="l-crit">
      <li>Cada dia vai das 12h às 12h do dia seguinte (horário de Brasília), para que o pernoite não seja dividido à meia-noite.</li>
      <li>Em cada dia, considera-se o local onde o carro ficou mais tempo parado (paradas a até ${k.raioParada} m umas das outras somam). Paradas principais com menos de ${k.horasMinPernoite} h não contam.</li>
      <li>Pernoite no endereço: a até ${k.raio} m do ponto do imóvel. No local de guarda declarado: a até ${k.raioGuarda} m dele.</li>
      <li>Local recorrente: ${k.diasRecorrente} noites ou mais no mesmo ponto (raio de ${k.raioRecorrente} m) fora do endereço. Se estiver a até ${(k.proximo / 1000).toLocaleString("pt-BR")} km do endereço, ou for identificado como garagem ou estacionamento (IPTU ou OpenStreetMap), vai para verificação manual em vez de contar como divergência.</li>
      <li>Compatível com ${pct(k.compativel)} ou mais dos dias válidos no endereço ou local de guarda; "verificar" quando isso só é atingido somando os locais em verificação manual; divergente abaixo de ${pct(k.inconclusivo)}; inconclusivo no meio; mínimo de ${k.diasMinimos} dias válidos.</li>
      <li>Margem estatística: compatível só se, mesmo no limite inferior de um intervalo de confiança de 90% (Wilson), a taxa ficar em ${pct(k.margemInferior)} ou mais; divergente só se, no limite superior, ficar abaixo de ${pct(k.margemSuperior)}. Com poucos dias ou taxa no limite, o resultado é inconclusivo.</li>
      <li>Ponto do imóvel aproximado (número não localizado no mapa): não se conclui nem compatibilidade nem divergência.</li>
    </ul>
    <p class="l-nota">Este laudo indica compatibilidade entre o endereço declarado e os locais de pernoite do veículo; não é prova de residência e mede o veículo, não a pessoa. Resultado não compatível exige revisão humana e oportunidade de explicação ao locatário antes de qualquer medida (LGPD, art. 20). O arquivo foi processado apenas no aparelho do operador; nenhum dado de localização foi armazenado e este laudo não contém coordenadas. O tipo dos locais recorrentes foi identificado a partir do ponto, enviado sem identificação ao OpenStreetMap, e do IPTU; endereços desses locais só constam quando consultados pelo operador para verificação. A impressão digital permite conferir, depois, que o arquivo analisado é o mesmo guardado no dossiê.</p>
    <div class="l-ass"><span>Revisado por</span><span>Data</span></div>`;
  el.hidden = false;
  if (!S.demo) Acesso.registrarLaudo(contrato, r.veredito);
  const fim = () => { el.hidden = true; el.innerHTML = ""; window.removeEventListener("afterprint", fim); };
  window.addEventListener("afterprint", fim);
  window.print();
}
