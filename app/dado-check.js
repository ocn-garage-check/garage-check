// Aba Dado Check: verificação do endereço declarado pelos pernoites do veículo.
// Fluxo: login Google → endereço (IPTU + garagem → raio) → arquivo do rastreador → resultado → laudo.
// Nada é guardado nem enviado: o arquivo é lido no aparelho; só o mapeamento de colunas fica salvo.
import { DADO_CONFIG } from "./dado-config.js";
import { state, loadStreets, loadRecords, viaCep, findStreets, parseQuery, geocode } from "./iptu.js";
import { decode, infer } from "./engine.js";
import { prettyStreet, titleCase } from "./normalize.js";
import * as E from "./dado-engine.js";
import { gerarCSV, DEMO_CASA, CENARIOS } from "./dado-demo.js";

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const SHEETJS = "https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs";

const S = { usuario: null, demo: false, endereco: null, arquivo: null, mapa: null, resultado: null };

const st = (id, msg, err = false) => { const el = $(id); el.textContent = msg || ""; el.classList.toggle("err", err); };

// ================================================================ acesso
export function initDadoCheck() {
  $("#dc-demo").onclick = () => entrar({ email: "demonstração", nome: "Demonstração" }, true);
  $("#dc-sair").onclick = sair;
  $("#dc-end").addEventListener("submit", localizar);
  $("#dc-file").addEventListener("change", (e) => { const f = e.target.files[0]; if (f) lerArquivo(f); e.target.value = ""; });
  $("#dc-exemplos").innerHTML = `<p class="hint">Escolha um caso. O arquivo é gerado aqui mesmo, no formato de uma planilha exportada.</p>
    <div class="dc-casos">${Object.entries(CENARIOS).map(([k, c]) => `<button type="button" class="dc-caso" data-c="${k}"><b>${esc(c.titulo)}</b><small>${esc(c.resumo)}</small></button>`).join("")}</div>`;
  $("#dc-exemplos").querySelectorAll("[data-c]").forEach((b) => b.onclick = () => exemplo(b.dataset.c));

  const cfg = DADO_CONFIG;
  if (!cfg.googleClientId) {
    $("#dc-gate-msg").textContent = "O login com Google ainda não foi configurado neste site. Enquanto isso, só a demonstração está disponível.";
    return;
  }
  if (!cfg.dominiosPermitidos.length && !cfg.emailsPermitidos.length) {
    $("#dc-gate-msg").textContent = "O login está configurado, mas nenhum domínio ou e-mail foi autorizado. Ajuste o arquivo dado-config.js.";
    return;
  }
  $("#dc-gate-msg").textContent = "Entre com sua conta Google da empresa para verificar um locatário.";
  const s = document.createElement("script");
  s.src = "https://accounts.google.com/gsi/client"; s.async = true;
  s.onload = () => {
    google.accounts.id.initialize({
      client_id: cfg.googleClientId, callback: aoLogar, auto_select: false, cancel_on_tap_outside: true,
      ...(cfg.dominiosPermitidos.length === 1 ? { hd: cfg.dominiosPermitidos[0] } : {}),
    });
    google.accounts.id.renderButton($("#dc-google"), { theme: "outline", size: "large", text: "signin_with", locale: "pt-BR", shape: "pill" });
  };
  s.onerror = () => { $("#dc-gate-msg").textContent = "Não foi possível carregar o login do Google. Verifique a conexão."; };
  document.head.appendChild(s);
}

function jwt(token) {
  const b = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b + "===".slice((b.length + 3) % 4));
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
}

// Esta conferência no navegador controla a tela, não protege dados: na fase 1 não há
// dado nenhum no servidor. Na fase 2, a função de servidor repete a validação do token.
function aoLogar({ credential }) {
  const cfg = DADO_CONFIG;
  let p;
  try { p = jwt(credential); } catch { return negar("Não foi possível ler o login."); }
  const email = String(p.email || "").toLowerCase();
  const dominio = p.hd || email.split("@")[1];
  const ok = p.aud === cfg.googleClientId && /accounts\.google\.com$/.test(p.iss) && p.exp * 1000 > Date.now() && p.email_verified
    && (cfg.dominiosPermitidos.map((d) => d.toLowerCase()).includes(dominio) || cfg.emailsPermitidos.map((e) => e.toLowerCase()).includes(email));
  if (!ok) return negar(`A conta ${email || "informada"} não tem acesso ao Dado Check.`);
  entrar({ email, nome: p.name || email }, false);
}
const negar = (msg) => { $("#dc-gate-msg").textContent = msg; $("#dc-gate-msg").classList.add("err"); };

function entrar(usuario, demo) {
  Object.assign(S, { usuario, demo, endereco: null, arquivo: null, mapa: null, resultado: null });
  $("#dc-gate").hidden = true; $("#dc-app").hidden = false;
  $("#dc-quem").textContent = demo ? "Modo demonstração" : usuario.email;
  $("#dc-sair").textContent = demo ? "Encerrar demonstração" : "Sair";
  $("#dc-demo-aviso").hidden = !demo;
  $("#dc-exemplos").hidden = !demo;
  $("#dc-arquivo-wrap").hidden = demo;
  reiniciar();
  if (demo) definirEndereco({ texto: "Endereço fictício de demonstração · São Paulo", lat: DEMO_CASA.lat, lon: DEMO_CASA.lon, ponto: "exato",
    garagem: { code: "sim", label: "Sim (simulado)" } });
}

function sair() {
  if (!S.demo && window.google?.accounts?.id) google.accounts.id.disableAutoSelect();
  Object.assign(S, { usuario: null, demo: false, endereco: null, arquivo: null, mapa: null, resultado: null });
  $("#dc-app").hidden = true; $("#dc-gate").hidden = false;
  $("#dc-gate-msg").classList.remove("err");
  reiniciar();
}

function reiniciar() {
  $("#dc-end").reset(); $("#dc-ids").reset?.();
  for (const id of ["#dc-escolha", "#dc-end-res", "#dc-colunas", "#dc-p3"]) { $(id).hidden = true; $(id).innerHTML = ""; }
  $("#dc-p2").hidden = true; $("#dc-end").hidden = false;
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
  const g = await geocode(`${rua}, ${num}, ${cidade} - ${uf}`);
  st("#dc-st1", "");
  definirEndereco({ texto, lat: g ? +g.lat : null, lon: g ? +g.lon : null, ponto: g ? (g.exato ? "exato" : "aproximado") : "ausente",
    garagem: garagem || { code: null, label: `Sem dado (${motivo})` } });
}

function definirEndereco(end) {
  end.raio = E.raioPorGaragem(end.garagem?.code);
  S.endereco = end;
  $("#dc-end").hidden = true;
  const pontoTxt = { exato: "no imóvel", aproximado: "aproximado: só a rua foi localizada", manual: "informado manualmente", ausente: "não localizado" }[end.ponto];
  const precisa = end.ponto === "aproximado" || end.ponto === "ausente";
  $("#dc-end-res").innerHTML = `
    <div class="dc-endereco">
      <div class="dc-end-txt">${esc(end.texto)}</div>
      <dl class="dc-ficha">
        <dt>Garagem no IPTU</dt><dd class="v-${esc(end.garagem?.code || "indet")}"><b>${esc(end.garagem?.label || "—")}</b></dd>
        <dt>Raio da verificação</dt><dd>${end.raio} m ${end.garagem?.code === "sim" || end.garagem?.code === "provavel" ? "(carro dorme no lote)" : "(carro pode dormir na rua)"}</dd>
        <dt>Ponto no mapa</dt><dd class="${precisa ? "dc-alerta" : ""}">${esc(pontoTxt)}</dd>
      </dl>
    </div>
    ${precisa ? `<p class="note">${end.ponto === "ausente" ? "O endereço não foi encontrado no mapa." : "O mapa achou a rua, mas não o número: o ponto pode estar longe do imóvel."}
      Para precisão, no Google Maps toque e segure sobre o imóvel e copie os números que aparecem (ex.: -23.5733, -46.6417).</p>` : ""}
    ${S.demo ? "" : `<details class="dc-ajuste" ${precisa ? "open" : ""}><summary>Ajustar o ponto do imóvel</summary>
      <div class="dc-linha"><input id="dc-coord" type="text" inputmode="decimal" placeholder="-23.5733, -46.6417" spellcheck="false">
      <button type="button" class="ghost" id="dc-coord-ok">Usar</button></div></details>`}
    <div class="dc-linha dc-acoes-end">
      ${end.ponto === "aproximado" ? `<button type="button" class="ghost" id="dc-aprox">Usar ponto aproximado</button>` : ""}
      ${S.demo ? "" : `<button type="button" class="ghost" id="dc-trocar">Trocar endereço</button>`}
    </div>`;
  $("#dc-end-res").hidden = false;
  if ($("#dc-trocar")) $("#dc-trocar").onclick = () => { S.endereco = null; reiniciar(); };
  const ok = $("#dc-coord-ok");
  if (ok) ok.onclick = () => {
    const m = ($("#dc-coord").value.match(/-?\d+(?:[.,]\d+)?/g) || []).map(E.num);
    if (m.length < 2 || Math.abs(m[0]) > 90 || Math.abs(m[1]) > 180) return st("#dc-st1", "Coordenadas inválidas. Use o formato -23.5733, -46.6417.", true);
    st("#dc-st1", "");
    definirEndereco({ ...end, lat: m[0], lon: m[1], ponto: "manual" });
  };
  const aprox = $("#dc-aprox");
  if (aprox) aprox.onclick = () => { end.confirmadoAprox = true; aprox.remove(); liberarPasso2(); };
  if (!precisa || end.confirmadoAprox) liberarPasso2(); else $("#dc-p2").hidden = true;
}

function liberarPasso2() {
  $("#dc-p2").hidden = false;
  if (S.arquivo) analisar();
}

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
  inconclusivo: { palavra: "Inconclusivo", cls: "possivel", frase: "O carro divide os pernoites entre o endereço e outros locais. Requer revisão humana." },
  divergente: { palavra: "Divergente", cls: "improvavel", frase: "O carro pernoita, na maior parte dos dias, longe do endereço declarado. Requer revisão humana." },
  insuficiente: { palavra: "Sem conclusão", cls: "indet", frase: "Há poucos dias com pernoite identificável no arquivo para concluir." },
};

function analisar() {
  const end = S.endereco, a = S.arquivo;
  if (!end || !a || end.lat == null) return;
  const { pontos, rejeitadas } = E.toPoints(a.dados, S.mapa);
  const r = E.analisar(pontos, { lat: end.lat, lon: end.lon }, end.raio);
  if (r.erro) { $("#dc-p3").hidden = true; return st("#dc-st2", r.erro, true); }
  r.rejeitadas = rejeitadas;
  r.emitido = Date.now();
  S.resultado = r;
  mostrar(r);
}

const dataBR = (t) => new Date(t).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const diaBR = (iso) => { const [y, m, d] = iso.split("-"); return `${d}/${m}`; };
const pct = (x) => `${Math.round(x * 100)}%`;
const horas = (h) => `${Math.round(h)} h`;

function faixa(dias) {
  const STATUS = { casa: "Pernoite no endereço", fora: "Pernoite fora", indef: "Sem parada longa", vazio: "Sem dados" };
  // calendário alinhado por dia da semana (segunda a domingo)
  const primeiro = new Date(dias[0].data + "T12:00:00Z").getUTCDay();
  const vazios = (primeiro + 6) % 7;
  const cel = dias.map((d) => {
    const det = d.status === "casa" ? `${horas(d.horas)} parado no endereço`
      : d.status === "fora" ? `${horas(d.horas)} parado a ${E.fmtDist(d.dist)} do endereço`
      : d.status === "indef" ? "nenhuma parada de 3 h ou mais" : "sem registros";
    return `<li class="d-${d.status}" title="${diaBR(d.data)} (noite): ${esc(STATUS[d.status])} · ${esc(det)}"><span>${+d.data.slice(8)}</span></li>`;
  });
  return `<div class="dc-semana" aria-hidden="true"><span>S</span><span>T</span><span>Q</span><span>Q</span><span>S</span><span>S</span><span>D</span></div>
    <ol class="dc-dias" aria-label="Pernoites por dia">${"<li class=\"d-pad\"></li>".repeat(vazios)}${cel.join("")}</ol>
    <ul class="dc-legenda"><li class="d-casa">No endereço</li><li class="d-fora">Fora</li><li class="d-indef">Sem parada longa</li><li class="d-vazio">Sem dados</li></ul>`;
}

function textoFora(r) {
  if (!r.fora) return "";
  const f = r.fora;
  return f.concentrado
    ? `Nos dias fora, o carro pernoitou ${f.diasNoMesmoLocal === f.dias ? "sempre" : `${f.diasNoMesmoLocal} de ${f.dias} vezes`} no mesmo local, a ${E.fmtDist(f.distancia)} do endereço.`
    : `Nos dias fora, os pernoites foram em locais variados, a ${E.fmtDist(f.distancia)} do endereço, em mediana.`;
}

function mostrar(r) {
  const v = VEREDITOS[r.veredito], c = r.contagem;
  const nota = r.veredito === "compativel"
    ? "Indicador de compatibilidade, não prova de residência."
    : "Antes de qualquer medida, fale com o locatário e registre a explicação. Pernoites fora podem ter motivo legítimo (casa de parente, oficina, viagem).";
  $("#dc-p3").innerHTML = `
    <h3><span class="n">3</span> Resultado</h3>
    <div class="verdict v-${v.cls}">
      <div class="palavra">${v.palavra}</div>
      <div class="faixa">${c.casa} de ${c.validos} dias<small>com pernoite no endereço${c.validos ? ` (${pct(r.taxa)})` : ""}</small></div>
      <div class="medidor"><i style="left:0;right:${100 - Math.round(r.taxa * 100)}%"></i></div>
    </div>
    <p class="headline">${esc(v.frase)}</p>
    ${r.fora ? `<p class="note">${esc(textoFora(r))}</p>` : ""}
    ${faixa(r.dias)}
    <ul class="evid dc-num">
      <li class="neutro">Período: ${dataBR(r.periodo.ini)} a ${dataBR(r.periodo.fim)} · ${r.posicoes.toLocaleString("pt-BR")} posições</li>
      <li class="neutro">Parado identificado pela ${r.metodo === "ignicao" ? "ignição desligada" : "velocidade zero (o arquivo não tem ignição)"}</li>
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
  $("#dc-laudo").onclick = laudo;
  $("#dc-outro").onclick = () => S.demo ? $("#dc-exemplos").scrollIntoView({ behavior: "smooth" }) : $("#dc-file").click();
  $("#dc-novo").onclick = () => { S.arquivo = null; S.resultado = null; reiniciar(); if (S.demo) entrar(S.usuario, true); };
  $("#dc-p3").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
}

// ================================================================ laudo
function laudo() {
  const r = S.resultado, end = S.endereco, a = S.arquivo, v = VEREDITOS[r.veredito], c = r.contagem, k = r.criterios;
  const placa = $("#dc-placa").value.trim().toUpperCase(), contrato = $("#dc-contrato").value.trim();
  const pontoTxt = { exato: "localizado no imóvel", aproximado: "aproximado (rua)", manual: "informado manualmente pelo operador" }[end.ponto] || end.ponto;
  const el = $("#laudo");
  el.innerHTML = `
    ${S.demo ? `<div class="l-demo">DEMONSTRAÇÃO · DADOS FICTÍCIOS · SEM VALOR</div>` : ""}
    <header class="l-cab">
      <img src="icons/ocn.svg" alt="OCN" width="70">
      <div><h1>Laudo de verificação de endereço</h1><p>Dado Check · critérios ${esc(k.versao)} · emitido em ${dataBR(r.emitido)}</p></div>
    </header>
    <h2>Identificação</h2>
    <dl>
      <dt>Operador</dt><dd>${esc(S.usuario.email)}</dd>
      <dt>Contrato</dt><dd>${esc(contrato || "—")}</dd>
      <dt>Veículo (placa)</dt><dd>${esc(placa || "—")}</dd>
    </dl>
    <h2>Endereço declarado</h2>
    <dl>
      <dt>Endereço</dt><dd>${esc(end.texto)}</dd>
      <dt>Ponto de referência</dt><dd>${esc(pontoTxt)}</dd>
      <dt>Garagem (IPTU)</dt><dd>${esc(end.garagem?.label || "—")}</dd>
      <dt>Raio considerado</dt><dd>${end.raio} m</dd>
    </dl>
    <h2>Arquivo analisado</h2>
    <dl>
      <dt>Nome</dt><dd>${esc(a.nome)} (${(a.tamanho / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 0 })} KB)</dd>
      <dt>Impressão digital (SHA-256)</dt><dd class="l-hash">${esc(a.hash)}</dd>
      <dt>Período</dt><dd>${dataBR(r.periodo.ini)} a ${dataBR(r.periodo.fim)}</dd>
      <dt>Posições válidas</dt><dd>${r.posicoes.toLocaleString("pt-BR")}${r.rejeitadas ? ` (${r.rejeitadas.toLocaleString("pt-BR")} linhas ignoradas)` : ""}</dd>
      <dt>Critério de parada</dt><dd>${r.metodo === "ignicao" ? "ignição desligada" : "velocidade zero"}</dd>
    </dl>
    <h2>Resultado</h2>
    <p class="l-ver l-${v.cls}"><b>${v.palavra}</b> · ${c.casa} de ${c.validos} dias válidos com pernoite no endereço${c.validos ? ` (${pct(r.taxa)})` : ""}</p>
    <p>${esc(v.frase)} ${esc(textoFora(r))}</p>
    <p>Dias sem parada longa: ${c.indef} · dias sem dados: ${c.vazio} (não entram na conta).</p>
    ${faixa(r.dias)}
    <h2>Critérios aplicados (${esc(k.versao)})</h2>
    <ul class="l-crit">
      <li>Cada dia vai das 12h às 12h do dia seguinte (horário de Brasília), para que o pernoite não seja dividido à meia-noite.</li>
      <li>Em cada dia, considera-se o local onde o carro ficou mais tempo parado (paradas a até ${k.raioParada} m umas das outras somam).</li>
      <li>Pernoite no endereço: esse local fica a até ${k.raio} m do ponto do imóvel. Paradas principais com menos de ${k.horasMinPernoite} h não contam.</li>
      <li>Compatível com ${pct(k.compativel)} ou mais dos dias válidos; inconclusivo entre ${pct(k.inconclusivo)} e ${pct(k.compativel)}; divergente abaixo disso; mínimo de ${k.diasMinimos} dias válidos.</li>
    </ul>
    <p class="l-nota">Este laudo indica compatibilidade entre o endereço declarado e os locais de pernoite do veículo; não é prova de residência e mede o veículo, não a pessoa. Resultado não compatível exige revisão humana e oportunidade de explicação ao locatário antes de qualquer medida (LGPD, art. 20). O arquivo foi processado apenas no aparelho do operador; nenhum dado de localização foi armazenado, e este laudo não contém coordenadas. A impressão digital permite conferir, depois, que o arquivo analisado é o mesmo guardado no dossiê.</p>
    <div class="l-ass"><span>Revisado por</span><span>Data</span></div>`;
  el.hidden = false;
  const fim = () => { el.hidden = true; el.innerHTML = ""; window.removeEventListener("afterprint", fim); };
  window.addEventListener("afterprint", fim);
  window.print();
}
