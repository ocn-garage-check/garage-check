import { prettyStreet, titleCase } from "./normalize.js";
import { decode, infer } from "./engine.js";
import { state, loadMeta as loadMetaData, loadStreets, loadRecords, viaCep, findStreets, parseQuery, geocode } from "./iptu.js";
import { initDadoCheck } from "./dado-check.js";
import { initAdmin, usuarioMudou } from "./admin.js";

const $ = (s) => document.querySelector(s);

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

// ------------------------------------------------------------------ dados
async function loadMeta() {
  const m = await loadMetaData();
  $("#base-info").textContent = m
    ? `Base do IPTU${m.exercicio ? " " + m.exercicio : ""}: ${m.registros.toLocaleString("pt-BR")} unidades, ` +
      `${m.enderecos.toLocaleString("pt-BR")} endereços. Atualizada em ${new Date(m.gerado_em + "T12:00").toLocaleDateString("pt-BR")}.`
    : "A base do IPTU ainda não foi carregada neste site. Por enquanto, o app oferece só a verificação visual pelo Street View.";
}

// ------------------------------------------------------------------ UI
const status = (msg, err = false) => { const el = $("#status"); el.textContent = msg || ""; el.classList.toggle("err", err); };

function show(id, html) {
  for (const s of ["#choices", "#result"]) { $(s).hidden = s !== id; if (s !== id) $(s).innerHTML = ""; }
  if (id) { $(id).innerHTML = html; $(id).hidden = false; }
}

const BAIRRO_ABBR = [[/\bVL\b/g, "VILA"], [/\bJDS\b/g, "JARDINS"], [/\bJD\b/g, "JARDIM"], [/\bPQ\b/g, "PARQUE"],
  [/\bCJ\b/g, "CONJUNTO"], [/\bSTO\b/g, "SANTO"], [/\bSTA\b/g, "SANTA"], [/\bS\b/g, "SÃO"], [/\bCD\b/g, "CIDADE"],
  [/\bRES\b/g, "RESIDENCIAL"], [/\bCHAC\b/g, "CHÁCARA"], [/\bN\s?SRA\b/g, "NOSSA SENHORA"]];
const prettyBairro = (b) => titleCase(BAIRRO_ABBR.reduce((acc, [re, v]) => acc.replace(re, v), (b || "").toUpperCase()));

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function splitStreet(nome) {
  const p = prettyStreet(nome);
  const m = p.match(/^(Rua particular|Travessa particular|Rua|Avenida|Alameda|Praça|Travessa|Estrada|Largo|Viaduto|Rodovia|Passagem|Vila|Beco|Ponte|Parque|Escadaria|Jardim|Conjunto|Viela|Ladeira|Caminho|Acesso|Servidão|Via)\s+(.+)$/);
  return m ? { tipo: m[1], nome: m[2], full: p } : { tipo: "", nome: p, full: p };
}

function placaHTML(nome, num, bairro, cep) {
  const s = splitStreet(nome);
  const cepTxt = cep ? `CEP ${cep.slice(0, 5)}-${cep.slice(5)}` : "";
  return `<div class="placa" role="img" aria-label="${esc(s.full)}, ${esc(num)}">
    ${s.tipo ? `<div class="tipo">${esc(s.tipo)}</div>` : ""}
    <div class="numero">${esc(num)}</div>
    <div class="nome">${esc(s.nome)}</div>
    <div class="rodape"><span>${esc(prettyBairro(bairro || ""))}</span><span>${esc(cepTxt)}</span></div>
  </div>`;
}

function mapsLinks(addr, geo) {
  const q = encodeURIComponent(addr);
  const sv = geo ? `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${geo.lat},${geo.lon}`
                 : `https://www.google.com/maps/search/?api=1&query=${q}`;
  return { sv, map: `https://www.google.com/maps/search/?api=1&query=${q}` };
}

function fachadaHTML(addr) {
  const key = store.get("gkey", "");
  if (!key) return "";
  const src = `https://maps.googleapis.com/maps/api/streetview?size=640x400&fov=85&source=outdoor&location=${encodeURIComponent(addr)}&key=${encodeURIComponent(key)}`;
  return `<figure class="fachada"><img src="${esc(src)}" alt="Fachada aproximada pelo Street View" loading="lazy" onerror="this.parentNode.remove()"></figure>`;
}

const fmtSQL = (d) => d && d.length === 11 ? `${d.slice(0,3)}.${d.slice(3,6)}.${d.slice(6,10)}-${d.slice(10)}` : d;
const n0 = (x) => Number(x).toLocaleString("pt-BR", { maximumFractionDigits: 1 });

function renderResult({ nome, num, bairro, cep, rec, verdict, neighbors, note }) {
  const addr = `${splitStreet(nome).full}, ${num} - ${prettyBairro(bairro || "")}, São Paulo - SP`;
  const links = mapsLinks(addr);
  const v = verdict;
  let meter = "";
  if (v.range) meter = `<div class="medidor" aria-hidden="true"><i style="left:${v.range[0]}%;right:${100 - v.range[1]}%"></i></div>`;
  const faixa = v.range ? `${v.range[0]}–${v.range[1]}%<small>probabilidade estimada</small>` : `<small>sem base para estimar</small>`;
  const evid = v.ev.map(([t, w]) => `<li class="${w === "+" ? "mais" : w === "-" ? "menos" : "neutro"}">${esc(t)}</li>`).join("");
  const dados = rec ? `<details class="dados"><summary>Dados do IPTU</summary><dl>
      <dt>Uso principal</dt><dd>${esc(rec.usoTxt || "—")}</dd>
      <dt>Padrão</dt><dd>${esc(rec.padTxt || "—")}</dd>
      <dt>Unidades no número</dt><dd>${rec.n}</dd>
      <dt>Vagas autônomas</dt><dd>${rec.gar}</dd>
      <dt>Ano de construção</dt><dd>${rec.ano || "—"}</dd>
      <dt>Pavimentos</dt><dd>${rec.pav || "—"}</dd>
      <dt>Área do terreno</dt><dd>${rec.at ? n0(rec.at) + " m²" : "—"}</dd>
      <dt>Área construída (soma)</dt><dd>${rec.ac ? n0(rec.ac) + " m²" : "—"}</dd>
      <dt>Área ocupada</dt><dd>${rec.ao ? n0(rec.ao) + " m²" : "—"}</dd>
      <dt>Testada</dt><dd>${rec.test ? n0(rec.test) + " m" : "—"}</dd>
      <dt>Contribuinte (SQL)</dt><dd>${esc(fmtSQL(rec.sql) || "—")}</dd>
    </dl></details>` : "";
  const viz = neighbors && neighbors.length
    ? `<h3>Números cadastrados nesta rua mais próximos</h3><div class="vizinhos">${neighbors.map((x) => `<button type="button" data-num="${x}">${x}</button>`).join("")}</div>` : "";

  show("#result", `
    ${placaHTML(nome, num, bairro, cep || rec?.cep)}
    <div class="verdict v-${v.code}">
      <div class="palavra">${esc(v.label)}</div>
      <div class="faixa">${faixa}</div>
      ${meter}
    </div>
    <p class="headline">${esc(v.headline)}</p>
    ${note ? `<p class="note">${esc(note)}</p>` : ""}
    ${evid ? `<ul class="evid">${evid}</ul>` : ""}
    ${v.notes.map((t) => `<p class="note">${esc(t)}</p>`).join("")}
    ${viz}
    ${fachadaHTML(addr)}
    <div class="acoes">
      <a class="cheio" id="lnk-sv" href="${links.sv}" target="_blank" rel="noopener">Ver a fachada no Street View</a>
      <a href="${links.map}" target="_blank" rel="noopener">Abrir no mapa</a>
      <button type="button" id="btn-share">Compartilhar</button>
    </div>
    ${dados}`);
  const res = $("#result");
  res.classList.remove("entra"); void res.offsetWidth; res.classList.add("entra");
  res.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });

  $("#btn-share").onclick = async () => {
    const text = `${splitStreet(nome).full}, ${num}: ${v.label}${v.range ? ` (${v.range[0]}–${v.range[1]}%)` : ""}. ${v.headline}`;
    try { if (navigator.share) await navigator.share({ title: "OCN Check", text, url: location.href }); else { await navigator.clipboard.writeText(text); status("Resumo copiado."); } } catch {}
  };
  // Geocodifica para abrir o Street View já no ponto certo.
  // Street View no ponto só quando o mapa achou exatamente este número; senão, o link fica na busca do
  // Google Maps (que localiza bem o endereço) e o Street View é aberto de lá.
  geocode(addr, { rua: splitStreet(nome).full, num: String(num), cidade: "São Paulo", uf: "SP" })
    .then((g) => { const a = $("#lnk-sv"); if (g && g.exato && a) a.href = mapsLinks(addr, g).sv; });
}

function renderChoices(list, num, fuzzy) {
  const items = list.map((s, i) => `<li><button type="button" data-i="${i}">
      <span>${esc(prettyStreet(s.nome))}</span><small>${esc(prettyBairro(s.bairro))}${s.ceps[0] ? `, CEP ${s.ceps[0]}-xxx` : ""}</small></button></li>`).join("");
  show("#choices", `<h2>${fuzzy ? "Você quis dizer" : "Há mais de uma rua com esse nome. Qual delas?"}</h2><ul>${items}</ul>`);
  $("#choices").querySelectorAll("button[data-i]").forEach((b) => b.onclick = () => lookup(list[+b.dataset.i], num));
}

async function lookup(street, num, cep) {
  status("Consultando o cadastro…");
  try {
    const recs = await loadRecords(street.codlog);
    const arr = recs[String(+num)];
    const nums = Object.keys(recs).map(Number).filter((x) => x > 0);
    if (!arr) {
      const near = nums.sort((a, b) => Math.abs(a - num) - Math.abs(b - num)).slice(0, 6).sort((a, b) => a - b);
      renderResult({ nome: street.nome, num, bairro: street.bairro, cep,
        verdict: { code: "indet", label: "Não encontrado", range: null, ev: [], notes: [],
          headline: "Este número não aparece no cadastro do IPTU para esta rua." },
        note: "Prédios de esquina e lotes grandes costumam estar cadastrados com outro número. Tente um dos números próximos ou confira pela fachada.",
        neighbors: near });
      wireNeighbors(street, cep);
      status("");
      return;
    }
    const rec = decode(arr, state.meta);
    const verdict = infer(rec);
    renderResult({ nome: street.nome, num: +num, bairro: street.bairro, cep, rec, verdict });
    saveRecent(street, +num, verdict);
    status("");
  } catch (e) { status(e.message || "Algo falhou na consulta. Tente de novo.", true); }
}

function wireNeighbors(street, cep) {
  $("#result").querySelectorAll("button[data-num]").forEach((b) => b.onclick = () => { $("#n").value = b.dataset.num; lookup(street, b.dataset.num, cep); });
}

function renderVisualOnly({ nome, num, bairro, cep, cidade }) {
  renderResult({ nome, num, bairro, cep,
    verdict: { code: "indet", label: "Só visual", range: null, ev: [], notes: [],
      headline: cidade ? `${cidade} não publica o cadastro imobiliário em dados abertos.` : "A base do IPTU ainda não foi carregada." },
    note: "Confira a fachada no Street View: portão de garagem, rampa ou guia rebaixada na calçada indicam vaga para carro." });
}

// ------------------------------------------------------------------ recentes
function saveRecent(s, num, v) {
  const list = store.get("recent", []).filter((x) => !(x.codlog === s.codlog && x.num === num));
  list.unshift({ codlog: s.codlog, nome: s.nome, bairro: s.bairro, num, label: v.label });
  store.set("recent", list.slice(0, 8));
  renderRecent();
}
function renderRecent() {
  const list = store.get("recent", []);
  $("#recent-list").innerHTML = list.map((x, i) => `<li><button type="button" data-i="${i}">
    <span>${esc(prettyStreet(x.nome))}, ${x.num}</span><small>${esc(prettyBairro(x.bairro))}: ${esc(x.label)}</small></button></li>`).join("");
  $("#recent-list").querySelectorAll("button").forEach((b) => b.onclick = async () => {
    const x = list[+b.dataset.i]; $("#q").value = prettyStreet(x.nome); $("#n").value = x.num; selectTab("consultar");
    await loadStreets(); lookup(state.streets.find((s) => s.codlog === x.codlog) || x, x.num);
  });
}

// ------------------------------------------------------------------ submit
$("#search").addEventListener("submit", async (e) => {
  e.preventDefault();
  const go = $("#go"); go.disabled = true;
  try {
    let { street, cep, num, bairro = "" } = parseQuery($("#q").value, $("#n").value.replace(/\D/g, ""));
    let cidade = "";
    if (cep) {
      status("Consultando o CEP…");
      const c = await viaCep(cep);
      street = c.logradouro; bairro = c.bairro; cidade = c.localidade;
      if (!street) throw new Error("Este CEP é geral da cidade. Digite o nome da rua.");
      if (cidade !== "São Paulo") {
        if (!num) throw new Error("Informe o número do imóvel.");
        renderVisualOnly({ nome: street, num, bairro, cep, cidade: `${cidade} (${c.uf})` }); status(""); return;
      }
    }
    if (!num) { $("#n").focus(); throw new Error("Informe o número do imóvel."); }
    if (!state.meta) { renderVisualOnly({ nome: street, num, bairro, cep }); status(""); return; }
    status("Procurando a rua…");
    await loadStreets();
    const { exact, fuzzy } = findStreets(street, cep, bairro);
    if (exact.length === 1) return await lookup(exact[0], num, cep);
    if (exact.length > 1) { status(""); return renderChoices(exact, num, false); }
    if (fuzzy.length) { status(""); return renderChoices(fuzzy, num, true); }
    show(null); throw new Error("Rua não encontrada no cadastro da capital. Confira a grafia ou tente pelo CEP.");
  } catch (err) {
    show(null);
    status(err.message || "Algo falhou na consulta. Tente de novo.", true);
  } finally { go.disabled = false; }
});

// ------------------------------------------------------------------ abas
const TABS = ["consultar", "dado", "admin", "recentes", "sobre"];
function selectTab(name, focus = false) {
  for (const t of TABS) {
    const on = t === name, tab = $("#aba-" + t);
    tab.setAttribute("aria-selected", on); tab.tabIndex = on ? 0 : -1;
    $("#painel-" + t).hidden = !on;
    if (on && focus) tab.focus();
  }
}
TABS.forEach((t, i) => {
  const tab = $("#aba-" + t);
  tab.onclick = () => selectTab(t);
  tab.onkeydown = (e) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (d) {
      e.preventDefault();
      const vis = TABS.filter((x) => !$("#aba-" + x).hidden), k = vis.indexOf(t);
      selectTab(vis[(k + d + vis.length) % vis.length], true);
    }
  };
});

// ------------------------------------------------------------------ ajustes
$("#btn-settings").onclick = () => { $("#gkey").value = store.get("gkey", ""); $("#settings").showModal(); };
$("#settings").addEventListener("close", () => {
  if ($("#settings").returnValue === "ok") { store.set("gkey", $("#gkey").value.trim()); status("Ajustes salvos."); }
});

// ------------------------------------------------------------------ início
(async () => {
  await loadMeta();
  renderRecent();
  initAdmin();
  initDadoCheck(usuarioMudou);
  if (state.meta && "requestIdleCallback" in window) requestIdleCallback(() => loadStreets().catch(() => {}));
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
})();
