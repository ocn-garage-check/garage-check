// OCN Check, aba Endereço — motor de verificação de endereço por pernoites do veículo.
// Puro (sem DOM): lê a tabela exportada do rastreador, identifica as paradas com
// ignição desligada e, para cada dia, onde o carro ficou parado por mais tempo.
// Nada aqui guarda ou envia dados: tudo roda no aparelho de quem usa.

export const CRITERIOS = {
  versao: "DC-2",
  raioParada: 150,        // m: posições dentro deste raio contam como a mesma parada
  horasMinPernoite: 3,    // h: parada principal do dia abaixo disso = dia indefinido
  diasMinimos: 7,         // dias válidos necessários para concluir
  compativel: 0.6,        // ≥ 60% dos dias válidos no endereço
  inconclusivo: 0.4,      // entre 40% e 60%: revisão humana
  fuso: -3,               // America/Sao_Paulo (sem horário de verão desde 2019)
  janela: "12h às 12h do dia seguinte",
  raioGuarda: 100,        // m: local de guarda declarado (garagem ou estacionamento)
  diasRecorrente: 3,      // noites no mesmo local fora do endereço para virar "local recorrente"
  raioRecorrente: 200,    // m: noites a até esta distância contam como o mesmo local
  proximo: 1000,          // m: local recorrente até esta distância do endereço = verificação manual
  // Margem estatística: "compatível" exige que, mesmo no pior caso plausível (limite inferior de 90%),
  // a taxa de noites no endereço fique acima de 45%; "divergente" exige que, no melhor caso, fique abaixo de 60%.
  // Evita concluir com poucos dias ou taxas no limite (ex.: quem dorme lá só de vez em quando).
  margemInferior: 0.45,
  margemSuperior: 0.6,
};

// Intervalo de Wilson (90%, z = 1,645) para uma proporção x/n.
export function wilson(x, n, z = 1.645) {
  if (!n) return [0, 1];
  const p = x / n, den = 1 + z * z / n, c = p + z * z / (2 * n), m = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  return [Math.max(0, (c - m) / den), Math.min(1, (c + m) / den)];
}

// Tipos de local que, identificados, levam a verificação manual em vez de divergência.
export const TIPOS_GUARDA = new Set(["garagem", "estacionamento"]);

// Raio da cerca conforme a garagem: com garagem o carro dorme no lote;
// sem garagem, dorme na rua e pode ficar a algumas quadras.
export function raioPorGaragem(code) {
  if (code === "sim" || code === "provavel") return 150;   // 150 m: em condomínio grande a garagem fica longe do ponto
  if (code === "improvavel" || code === "nao") return 250;
  return 200;
}

// ------------------------------------------------------------ leitura de arquivo
export function decodeBytes(buf) {
  const u8 = new Uint8Array(buf);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(u8).replace(/^﻿/, ""); }
  catch { return new TextDecoder("windows-1252").decode(u8); }
}

export function parseCSV(text) {
  const delim = detectDelim(text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 30));
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => String(x).trim() !== ""));
}
// O separador é o que aparece com a mesma contagem (> 0) no maior número de linhas;
// empate: o de contagem maior (com vírgula decimal, ";" aparece mais vezes que ",").
function detectDelim(lines) {
  let best = [";", 0, 0];
  for (const d of [";", "\t", ",", "|"]) {
    const freq = new Map();
    for (const l of lines) { const n = countOutsideQuotes(l, d); if (n > 0) freq.set(n, (freq.get(n) || 0) + 1); }
    for (const [n, f] of freq) if (f > best[2] || (f === best[2] && n > best[1])) best = [d, n, f];
  }
  return best[0];
}
function countOutsideQuotes(line, d) {
  let n = 0, q = false;
  for (const c of line) { if (c === '"') q = !q; else if (c === d && !q) n++; }
  return n;
}

// ------------------------------------------------------------ colunas
const norm = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const PADROES = {
  datahora: [/data.*hora/, /datahora/, /date.?time/, /timestamp/, /^dt$/, /humanreadable/, /^momento$/, /data.*evento/, /horario/, /^time$/, /gps.*time|time.*gps/],
  data: [/^data$/, /^date$/, /^dia$/],
  hora: [/^hora$/, /^horario$/, /^time$/],
  lat: [/^lat$/, /latitude/],
  lon: [/^lon$/, /^lng$/, /^long$/, /longitude/],
  posicao: [/posicao/, /position/, /coordenada/, /lat.*lon/],
  ignicao: [/igni/, /^ign$/, /ignition/, /^motor$/],
  velocidade: [/veloc/, /speed/, /km\/h/],
};
export const CAMPOS = [
  ["datahora", "Data e hora"], ["data", "Data (se separada)"], ["hora", "Hora (se separada)"],
  ["lat", "Latitude"], ["lon", "Longitude"], ["posicao", "Posição (lat, lon juntas)"],
  ["ignicao", "Ignição"], ["velocidade", "Velocidade"],
];

// Localiza a linha de cabeçalho (relatórios costumam ter linhas de título antes).
export function findHeader(rows) {
  let best = 0, bestScore = -1;
  for (let i = 0; i < Math.min(rows.length, 20); i++) {
    const cells = rows[i].map(norm);
    let score = 0;
    for (const pats of Object.values(PADROES)) if (cells.some((c) => c && pats.some((p) => p.test(c)))) score++;
    if (score > bestScore) { best = i; bestScore = score; }
  }
  return bestScore >= 2 ? best : 0;
}

export function guessMapping(headers, sample = []) {
  const h = headers.map(norm), m = {};
  const used = new Set();
  const take = (campo) => {
    const i = h.findIndex((c, j) => !used.has(j) && c && PADROES[campo].some((p) => p.test(c)));
    if (i >= 0) { m[campo] = i; used.add(i); }
  };
  // ordem importa: "data/hora" antes de "data" e "hora"; lat/lon antes de "posição"
  ["datahora", "lat", "lon", "ignicao", "velocidade"].forEach(take);
  // Confere pelos valores: "Horário" pode ser só a hora (com a data noutra coluna).
  const ehDataHora = (j) => { const vs = sample.map((r) => r[j]).filter((v) => String(v ?? "").trim() !== "");
    return vs.length > 0 && vs.filter((v) => parseDateTime(v) != null && (typeof v === "number" || /\d:\d\d|^\d{10,13}$/.test(String(v).trim()))).length >= vs.length * 0.8; };
  if (m.datahora != null && sample.length && !ehDataHora(m.datahora)) { used.delete(m.datahora); delete m.datahora; }
  if (m.datahora == null) { take("data"); take("hora"); }
  // Sem cabeçalho reconhecível: procura a coluna cujos valores são data e hora.
  if (m.datahora == null && m.data == null && sample.length) {
    const j = headers.findIndex((_, k) => !used.has(k) && ehDataHora(k));
    if (j >= 0) { m.datahora = j; used.add(j); }
  }
  // Coluna "Data" que já traz a hora junto ("02/11/2026 22:15:00") vale como data e hora.
  if (m.datahora == null && m.data != null && m.hora == null && sample.length) {
    const comHora = sample.filter((r) => /\d{1,2}:\d{2}/.test(String(r[m.data] ?? ""))).length;
    if (comHora >= sample.length * 0.8) { m.datahora = m.data; delete m.data; }
  }
  if (m.lat == null || m.lon == null) {
    delete m.lat; delete m.lon; take("posicao");
    // "Posição" com endereço por extenso não serve: só fica se os valores forem coordenadas.
    if (m.posicao != null && sample.length) {
      const ok = sample.filter((r) => parsePos(r[m.posicao])).length;
      if (ok < sample.length * 0.8) { used.delete(m.posicao); delete m.posicao; }
    }
  }
  // Ignição sem cabeçalho reconhecível: coluna de textos que se leem como ligado/desligado, com os dois valores.
  if (m.ignicao == null && sample.length) {
    const j = headers.findIndex((_, k) => {
      if (used.has(k)) return false;
      const vals = sample.map((r) => r[k]).filter((v) => String(v ?? "").trim() !== "");
      if (vals.length < sample.length * 0.8 || vals.some((v) => typeof v === "number" || /^-?[\d.,]+$/.test(String(v).trim()))) return false;
      const b = vals.map(parseIgn);
      return b.every((x) => x != null) && b.includes(true) && b.includes(false);
    });
    if (j >= 0) { m.ignicao = j; used.add(j); }
  }
  // Sem cabeçalho reconhecível: procura colunas numéricas com cara de coordenada no Brasil.
  if (m.lat == null && m.posicao == null && sample.length) {
    const cols = headers.map((_, j) => sample.map((r) => num(r[j])).filter((x) => x != null));
    const fits = (j, a, b) => cols[j].length >= sample.length * 0.8 && cols[j].every((x) => x >= a && x <= b);
    const la = cols.findIndex((_, j) => !used.has(j) && fits(j, -34, 6));
    const lo = cols.findIndex((_, j) => !used.has(j) && j !== la && fits(j, -74, -28));
    if (la >= 0 && lo >= 0) { m.lat = la; m.lon = lo; }
  }
  return m;
}

export function mappingProblems(m) {
  const p = [];
  if (m.datahora == null && m.data == null) p.push("Indique a coluna de data e hora.");
  if (m.datahora == null && m.data != null && m.hora == null) p.push("Indique também a coluna de hora (ou uma coluna com data e hora juntas).");
  if (m.posicao == null && (m.lat == null || m.lon == null)) p.push("Indique latitude e longitude (ou a coluna de posição).");
  return p;
}

// ------------------------------------------------------------ valores
export function num(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let s = String(v ?? "").trim();
  if (!s) return null;
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, "");   // 1.234,5
  s = s.replace(",", ".").replace(/[^\d.\-eE]/g, "");
  const x = parseFloat(s);
  return Number.isFinite(x) ? x : null;
}

const H = 3600e3;
// Converte data/hora em milissegundos UTC. Textos sem fuso são lidos no horário de Brasília.
export function parseDateTime(v, v2) {
  // Datas já convertidas: os campos locais são o horário de parede de Brasília.
  if (v instanceof Date) return isNaN(v) ? null
    : Date.UTC(v.getFullYear(), v.getMonth(), v.getDate(), v.getHours(), v.getMinutes(), v.getSeconds()) - CRITERIOS.fuso * H + (v2 != null && v2 !== "" ? timePart(v2) : 0);
  if (typeof v === "number") {
    if (v > 1e12) return v;               // epoch em ms
    if (v > 1e9) return v * 1000;         // epoch em s
    if (v > 20000 && v < 80000) return Math.round((v - 25569) * 86400e3) - CRITERIOS.fuso * H + timePart(v2); // série do Excel
    return null;
  }
  let s = String(v ?? "").trim();
  if (v2 != null && v2 !== "") s += " " + (v2 instanceof Date ? hhmmss(v2) : typeof v2 === "number" && v2 < 1 ? fracToHMS(v2) : String(v2).trim());
  if (!s) return null;
  if (/^\d{12,13}$/.test(s)) return +s;
  if (/^\d{9,10}$/.test(s)) return +s * 1000;
  let m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})[,\sT]*(\d{1,2})?:?(\d{2})?:?(\d{2})?/);
  let Y, Mo, D, hh = 0, mi = 0, ss = 0, tz = null;
  if (m) { D = +m[1]; Mo = +m[2]; Y = +m[3]; if (Y < 100) Y += 2000; hh = +(m[4] || 0); mi = +(m[5] || 0); ss = +(m[6] || 0); }
  else {
    m = s.match(/^(\d{4})-(\d{2})-(\d{2})[T\s]*(\d{2})?:?(\d{2})?:?(\d{2})?(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?/);
    if (!m) return null;
    Y = +m[1]; Mo = +m[2]; D = +m[3]; hh = +(m[4] || 0); mi = +(m[5] || 0); ss = +(m[6] || 0);
    if (m[7]) tz = m[7] === "Z" ? 0 : (m[7][0] === "-" ? -1 : 1) * (+m[7].slice(1, 3) + +m[7].slice(-2) / 60);
  }
  if (Mo < 1 || Mo > 12 || D < 1 || D > 31) return null;
  return Date.UTC(Y, Mo - 1, D, hh, mi, ss) - (tz ?? CRITERIOS.fuso) * H;
}
const pad2 = (x) => String(x).padStart(2, "0");
const hhmmss = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
const fracToHMS = (f) => { const t = Math.round(f * 86400); return `${pad2(Math.floor(t / 3600))}:${pad2(Math.floor(t / 60) % 60)}:${pad2(t % 60)}`; };
function timePart(v2) {
  if (v2 == null || v2 === "") return 0;
  if (v2 instanceof Date) return (v2.getHours() * 3600 + v2.getMinutes() * 60 + v2.getSeconds()) * 1000;
  if (typeof v2 === "number" && v2 < 1) return Math.round(v2 * 86400e3);
  const m = String(v2).match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  return m ? ((+m[1]) * 3600 + (+m[2]) * 60 + (+(m[3] || 0))) * 1000 : 0;
}

export function parseIgn(v) {
  if (v === true || v === false) return v;
  if (typeof v === "number") return v > 0;
  const s = norm(v);
  if (!s) return null;
  if (/^(1|true|on|sim|s|ligad[ao]|ligada?|ativ[ao])$/.test(s) || /ligad/.test(s) && !/deslig/.test(s)) return true;
  if (/^(0|false|off|nao|n|desligad[ao]|inativ[ao])$/.test(s) || /deslig/.test(s)) return false;
  return null;
}

function parsePos(v) {
  const nums = String(v ?? "").match(/-?\d{1,3}[.,]\d{3,}/g);   // coordenadas têm casas decimais
  if (!nums || nums.length < 2) return null;
  const a = num(nums[0]), b = num(nums[1]);
  return a == null || b == null || Math.abs(a) > 90 || Math.abs(b) > 180 ? null : [a, b];
}

// Linhas da tabela → posições { t, lat, lon, ign, vel }.
export function toPoints(rows, m) {
  const pts = []; let rejeitadas = 0;
  for (const r of rows) {
    const t = m.datahora != null ? parseDateTime(r[m.datahora]) : parseDateTime(r[m.data], m.hora != null ? r[m.hora] : null);
    let lat, lon;
    if (m.lat != null && m.lon != null) { lat = num(r[m.lat]); lon = num(r[m.lon]); }
    else if (m.posicao != null) { const p = parsePos(r[m.posicao]); if (p) [lat, lon] = p; }
    if (t == null || lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) { rejeitadas++; continue; }
    pts.push({ t, lat, lon, ign: m.ignicao != null ? parseIgn(r[m.ignicao]) : null, vel: m.velocidade != null ? num(r[m.velocidade]) : null });
  }
  pts.sort((a, b) => a.t - b.t);
  const uniq = pts.filter((p, i) => i === 0 || p.t !== pts[i - 1].t);
  return { pontos: uniq, rejeitadas };
}

// ------------------------------------------------------------ geometria
export function distM(a, b) {
  const R = 6371000, toR = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toR, dLon = (b.lon - a.lon) * toR;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
const median = (xs) => { const s = [...xs].sort((a, b) => a - b), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };

// ------------------------------------------------------------ análise
function isParked(p, metodo) {
  if (metodo === "ignicao" && p.ign != null) return p.ign === false;
  // Sem ignição na linha (ou no arquivo): velocidade baixa. Parado, muitos aparelhos marcam 1–6 km/h
  // por imprecisão do GPS; um carro andando devagar sai do raio da parada e a encerra mesmo assim.
  return p.vel != null && p.vel < 7;
}

// Paradas: sequências de posições paradas no mesmo lugar, do primeiro registro
// parado até o primeiro registro em movimento (ou ignição ligada).
export function paradas(pts, metodo) {
  const out = []; let i = 0;
  while (i < pts.length) {
    if (!isParked(pts[i], metodo)) { i++; continue; }
    const grupo = [pts[i]]; let j = i + 1;
    for (;;) {
      if (j >= pts.length || !isParked(pts[j], metodo)) break;
      if (distM(pts[j], grupo[0]) <= CRITERIOS.raioParada) { grupo.push(pts[j]); j++; continue; }
      // Posição parada fora do raio: em garagem subterrânea ou com sinal ruim o GPS "pula".
      // Se uma das próximas 3 posições (ainda paradas) volta para perto, o carro não saiu: ignora o pulo.
      let volta = -1;
      for (let k = j + 1; k < Math.min(pts.length, j + 4) && isParked(pts[k], metodo); k++) if (distM(pts[k], grupo[0]) <= CRITERIOS.raioParada) { volta = k; break; }
      if (volta < 0) break;
      j = volta;
    }
    const ultimo = grupo[grupo.length - 1];
    let fim = ultimo.t;
    if (j < pts.length) {
      const prox = pts[j];
      // Se o próximo registro já está longe e veio muito depois, não sabemos exatamente quando o carro saiu.
      // Muitos rastreadores param de transmitir com o carro desligado e demoram a fixar o GPS ao ligar:
      // se o próximo ponto está a até 5 km, o carro saiu pouco antes dele (desconta o trajeto a ~20 km/h).
      // Mais longe que isso, conta só até o último registro parado — pode ter havido deslocamento sem sinal.
      const d = distM(prox, grupo[0]), gap = prox.t - ultimo.t;
      if (d <= CRITERIOS.raioParada || gap <= 2 * H) fim = prox.t;
      else if (d <= 5000) fim = Math.max(ultimo.t, prox.t - (d / 5.5) * 1000 - 5 * 60e3);
      else fim = ultimo.t + 10 * 60e3;
    }
    out.push({ ini: grupo[0].t, fim, lat: median(grupo.map((p) => p.lat)), lon: median(grupo.map((p) => p.lon)) });
    i = j;
  }
  return out.filter((s) => s.fim > s.ini);
}

const DIA = 24 * H;
// Início (UTC) da janela "meio-dia a meio-dia" que contém t, no horário de Brasília.
const inicioJanela = (t) => { const local = t + CRITERIOS.fuso * H; return Math.floor((local - 12 * H) / DIA) * DIA + 12 * H - CRITERIOS.fuso * H; };
const rotulo = (ini) => { const d = new Date(ini + CRITERIOS.fuso * H); return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`; };

export function analisar(pontos, casa, raio, guarda = null, opcoes = {}) {
  let metodo = pontos.some((p) => p.ign != null) ? "ignicao" : pontos.some((p) => p.vel != null) ? "velocidade" : null;
  // Ignição "travada" (instalação que marca sempre ligada ou sempre desligada): não serve para achar paradas.
  let ignTravada = false;
  if (metodo === "ignicao") {
    const com = pontos.filter((p) => p.ign != null), deslig = com.filter((p) => p.ign === false).length;
    if (deslig < com.length * 0.01 || deslig > com.length * 0.99) {
      ignTravada = true;
      metodo = pontos.some((p) => p.vel != null) ? "velocidade" : null;
      if (!metodo) return { erro: "A coluna de ignição do arquivo não varia (fica sempre ligada ou sempre desligada) e não há velocidade para compensar." };
    }
  }
  if (!metodo) return { erro: "O arquivo não tem coluna de ignição nem de velocidade, então não dá para saber quando o carro estava parado." };
  if (pontos.length < 20) return { erro: "Há poucas posições válidas no arquivo para uma análise." };
  const st = paradas(pontos, metodo);
  const t0 = pontos[0].t, t1 = pontos[pontos.length - 1].t;
  const dias = [];
  for (let w = inicioJanela(t0); w < t1; w += DIA) {
    const we = w + DIA;
    // Só janelas que o arquivo cobre quase por inteiro (pelo menos 18 h).
    if (Math.min(we, t1) - Math.max(w, t0) < 18 * H) continue;
    const grupos = [];
    for (const s of st) {
      const dur = Math.min(s.fim, we) - Math.max(s.ini, w);
      if (dur <= 0) continue;
      const g = grupos.find((x) => distM(x, s) <= CRITERIOS.raioParada);
      if (g) g.dur += dur; else grupos.push({ lat: s.lat, lon: s.lon, dur });
    }
    const temPontos = pontos.some((p) => p.t >= w && p.t < we);
    grupos.sort((a, b) => b.dur - a.dur);
    const p = grupos[0];
    const dia = { data: rotulo(w), ini: w };
    if (!p && !temPontos) dia.status = "vazio";
    else if (!p || p.dur < CRITERIOS.horasMinPernoite * H) { dia.status = "indef"; dia.horas = p ? p.dur / H : 0; }
    else {
      const d = distM(p, casa);
      dia.horas = p.dur / H; dia.dist = d; dia.local = { lat: p.lat, lon: p.lon };
      dia.status = d <= raio ? "casa" : guarda && distM(p, guarda) <= CRITERIOS.raioGuarda ? "guarda" : "fora";
    }
    dias.push(dia);
  }
  if (!dias.length) return { erro: "O arquivo cobre menos de um dia inteiro. Exporte um período maior (o ideal são 30 dias)." };
  const r = resumir(dias, casa, raio, metodo, pontos, guarda, Boolean(opcoes.pontoAproximado));
  r.ignTravada = ignTravada;
  return r;
}

function resumir(dias, casa, raio, metodo, pontos, guarda, pontoAproximado) {
  // Locais recorrentes: noites fora do endereço que se repetem no mesmo ponto.
  const grupos = [];
  for (const d of dias.filter((x) => x.status === "fora")) {
    const g = grupos.find((x) => distM(x, d.local) <= CRITERIOS.raioRecorrente);
    if (g) g.dias.push(d); else grupos.push({ lat: d.local.lat, lon: d.local.lon, dias: [d] });
  }
  const rec = grupos.filter((g) => g.dias.length >= CRITERIOS.diasRecorrente).sort((a, b) => b.dias.length - a.dias.length);
  rec.forEach((g, i) => g.dias.forEach((d) => { d.rec = i; }));
  const recorrentes = rec.map((g) => {
    const distancia = distM(g, casa);
    return { dias: g.dias.length, distancia, proximo: distancia <= CRITERIOS.proximo, tipo: null, rotulo: null, fonte: null };
  });
  // Coordenadas ficam à parte (só para identificar o tipo de local); nunca vão para a tela nem para o laudo.
  const privado = { recorrentes: rec.map((g) => ({ lat: g.lat, lon: g.lon })) };
  const diasPub = dias.map(({ local, ...d }) => d);
  const base = {
    criterios: { ...CRITERIOS, raio }, metodo, guarda: Boolean(guarda), pontoAproximado,
    periodo: { ini: pontos[0].t, fim: pontos[pontos.length - 1].t }, posicoes: pontos.length,
    dias: diasPub, recorrentes,
  };
  return { ...concluir(base), privado };
}

// Recalcula status e veredito — chamado de novo quando o tipo dos locais recorrentes é identificado.
export function concluir(res) {
  const manual = new Set(res.recorrentes.map((r, i) => (r.proximo || TIPOS_GUARDA.has(r.tipo) ? i : -1)).filter((i) => i >= 0));
  for (const d of res.dias) if (d.status === "fora" || d.status === "manual") d.status = d.rec != null && manual.has(d.rec) ? "manual" : "fora";
  const n = (s) => res.dias.filter((d) => d.status === s).length;
  const c = { casa: n("casa"), guarda: n("guarda"), manual: n("manual"), fora: n("fora"), indef: n("indef"), vazio: n("vazio"), total: res.dias.length };
  c.validos = c.casa + c.guarda + c.manual + c.fora;
  const ok = c.casa + c.guarda;
  const taxa = c.validos ? ok / c.validos : 0;
  const taxaManual = c.validos ? (ok + c.manual) / c.validos : 0;
  const [baixo] = wilson(ok, c.validos), [baixoM, altoM] = wilson(ok + c.manual, c.validos);
  let veredito;
  if (c.validos < CRITERIOS.diasMinimos) veredito = "insuficiente";
  else if (taxa >= CRITERIOS.compativel && baixo >= CRITERIOS.margemInferior) veredito = "compativel";
  else if (taxaManual >= CRITERIOS.compativel && baixoM >= CRITERIOS.margemInferior) veredito = "manual";
  else if (taxaManual < CRITERIOS.inconclusivo && altoM < CRITERIOS.margemSuperior) veredito = "divergente";
  else veredito = "inconclusivo";
  // Com o ponto do imóvel aproximado, a distância até o endereço pode ser erro do mapa:
  // não se afirma nem compatibilidade nem divergência.
  if (res.pontoAproximado && veredito !== "insuficiente") veredito = "aproximado";
  const recorrentesN = res.recorrentes.reduce((a, r) => a + r.dias, 0);
  const forasDispersos = res.dias.filter((d) => d.status === "fora" && d.rec == null);
  return { ...res, veredito, taxa, taxaManual, intervalo: wilson(ok, c.validos), contagem: c,
    dispersos: forasDispersos.length ? { dias: forasDispersos.length, distancia: median(forasDispersos.map((d) => d.dist)) } : null,
    recorrentesN };
}

// Classifica um local a partir do registro do IPTU (decodificado por engine.js) e/ou da categoria do OpenStreetMap.
export function classificarLocal({ osm, rec }) {
  if (osm && osm.categoria === "amenity" && /^parking/.test(osm.tipo || "")) return { tipo: "estacionamento", rotulo: "Estacionamento", fonte: "OpenStreetMap" };
  if (osm && /^garages?$/.test(osm.tipo || "")) return { tipo: "garagem", rotulo: "Garagem", fonte: "OpenStreetMap" };
  if (rec) {
    if (rec.gar > 0 && rec.gar >= rec.n * 0.6) return { tipo: "garagem", rotulo: "Edifício-garagem ou garagem comercial", fonte: "IPTU" };
    if (rec.terreno) return { tipo: "terreno", rotulo: "Terreno sem construção (pode ser estacionamento a céu aberto)", fonte: "IPTU" };
    if (rec.vertical || rec.horizontalRes) return { tipo: "residencia", rotulo: rec.vertical ? "Prédio residencial" : "Residência (casa)", fonte: "IPTU" };
    return { tipo: "outro", rotulo: rec.usoTxt ? `Outro uso: ${rec.usoTxt}` : "Outro uso", fonte: "IPTU" };
  }
  return { tipo: "nao_identificado", rotulo: "Não identificado", fonte: null };
}

export function fmtDist(m) {
  if (m < 1000) return `~${Math.max(100, Math.round(m / 100) * 100)} m`;
  if (m < 10000) return `~${(m / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} km`;
  return `~${Math.round(m / 1000)} km`;
}
