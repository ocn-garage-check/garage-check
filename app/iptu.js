// Acesso à base do IPTU e busca de endereço — compartilhado entre a aba
// Garagem (app.js) e a aba Endereço (dado-check.js).
import { normStreet, streetType } from "./normalize.js";

const DATA = "data/";
export const state = { meta: null, streets: null, shards: new Map() };

export async function loadMeta() {
  try {
    const r = await fetch(DATA + "meta.json", { cache: "no-cache" });
    if (!r.ok) throw 0;
    state.meta = await r.json();
  } catch {
    state.meta = null;
  }
  return state.meta;
}

export async function loadStreets() {
  if (state.streets) return state.streets;
  const r = await fetch(DATA + "streets.json");
  if (!r.ok) throw new Error("Não foi possível carregar o índice de ruas.");
  const raw = await r.json();
  state.streets = raw.map(([key, codlog, nome, bairro, ceps, n]) => ({ key, codlog, nome, bairro, ceps: ceps ? ceps.split(",") : [], n }));
  return state.streets;
}

export async function loadRecords(codlog) {
  const i = Number(codlog) % state.meta.shards;
  if (!state.shards.has(i)) {
    const r = await fetch(`${DATA}s/${String(i).padStart(4, "0")}.json`);
    if (!r.ok) throw new Error("Falha ao carregar os dados desta rua.");
    state.shards.set(i, await r.json());
  }
  return state.shards.get(i)[codlog] || {};
}

export async function viaCep(cep) {
  const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
  if (!r.ok) throw new Error("Não consegui consultar o CEP agora. Tente pelo nome da rua.");
  const j = await r.json();
  if (j.erro) throw new Error("CEP não encontrado. Confira os números ou digite o nome da rua.");
  return j;
}

function lev(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length; if (!m || !n) return m || n;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
// Similaridade entre nomes normalizados: média do melhor casamento de cada palavra
// digitada (tolerante a erros de digitação), penalizando palavras sobrando.
function similarity(q, k) {
  if (q === k) return 1;
  const a = q.split(" "), b = k.split(" ");
  let sum = 0;
  for (const t of a) {
    let best = 0;
    for (const u of b) {
      const sim = u.startsWith(t) && t.length >= 3 ? 0.95 : 1 - lev(t, u) / Math.max(t.length, u.length);
      if (sim > best) best = sim;
    }
    sum += best;
  }
  return (sum / a.length) * (0.85 + 0.15 * Math.min(a.length, b.length) / Math.max(a.length, b.length));
}

export function findStreets(name, cep, bairro) {
  const key = normStreet(name);
  if (!key) return { exact: [], fuzzy: [] };
  let exact = state.streets.filter((s) => s.key === key);
  const tipo = streetType(name);
  if (tipo && exact.length > 1) {
    const byType = exact.filter((s) => streetType(s.nome) === tipo || s.nome.toUpperCase().startsWith(tipo + " "));
    if (byType.length) exact = byType;
  }
  if (cep && exact.length > 1) {
    const c5 = cep.slice(0, 5);
    const byCep = exact.filter((s) => s.ceps.includes(c5));
    if (byCep.length) exact = byCep;
  }
  if (bairro && exact.length > 1) {
    const b = normStreet(bairro);
    const byB = exact.filter((s) => normStreet(s.bairro) === b);
    if (byB.length) exact = byB;
  }
  if (exact.length) return { exact, fuzzy: [] };
  const scored = [];
  for (const s of state.streets) {
    const sc = similarity(key, s.key);
    if (sc >= 0.6) scored.push([sc + Math.min(s.n, 500) / 50000, s]);
  }
  scored.sort((x, y) => y[0] - x[0]);
  return { exact: [], fuzzy: scored.slice(0, 8).map((x) => x[1]) };
}

export function parseQuery(q, n) {
  q = q.trim();
  const cep = q.replace(/\D/g, "");
  if (/^\d{5}-?\d{3}$/.test(q) || (cep.length === 8 && /^[\d.\-\s]+$/.test(q))) return { cep, num: n };
  let num = n, street = q, bairro = "";
  const m = q.match(/^(.*?)[,\s]+(?:n[ºo°.]?\s*)?(\d{1,5})(?:\s*[-,]\s*(.*))?$/i);
  if (m && m[1].trim().length > 2) { street = m[1]; num = num || m[2]; bairro = (m[3] || "").trim(); }
  else if (num) street = q.replace(/,.*$/, "");
  return { street: street.trim(), num, bairro };
}

// Endereço mais próximo de um ponto (Nominatim, reverso). Envia só o ponto: sem nome, placa ou contrato.
export async function reverseGeocode(lat, lon) {
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=18&lat=${lat.toFixed(6)}&lon=${lon.toFixed(6)}`, { headers: { "Accept-Language": "pt-BR" } });
    const j = await r.json();
    if (!j || j.error) return null;
    const a = j.address || {};
    return {
      categoria: j.category, tipo: j.type, rua: a.road || a.pedestrian || "", numero: a.house_number || "",
      bairro: a.suburb || a.neighbourhood || a.quarter || "", cidade: a.city || a.town || a.municipality || "",
      cep: (a.postcode || "").replace(/\D/g, ""),
    };
  } catch { return null; }
}

// Geocodificação pelo OpenStreetMap (Nominatim). Envia só o endereço, nunca dados de pessoas.
// `exato` indica se o ponto é do imóvel (número encontrado) ou só da rua.
// Com `partes` ({ rua, num, cidade, uf }), tenta primeiro a busca estruturada, que acerta mais o número.
export async function geocode(addr, partes = null) {
  const base = "https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=1&countrycodes=br";
  const buscar = async (qs) => { const r = await fetch(`${base}&${qs}`, { headers: { "Accept-Language": "pt-BR" } }); return (await r.json())[0] || null; };
  try {
    let g = null;
    if (partes && partes.num) {
      g = await buscar(`street=${encodeURIComponent(`${partes.num} ${partes.rua}`)}&city=${encodeURIComponent(partes.cidade)}&state=${encodeURIComponent(partes.uf)}`);
      if (g && !(g.address && g.address.house_number)) g = null;   // estruturada sem número: tenta a busca livre
    }
    if (!g) g = await buscar(`q=${encodeURIComponent(addr)}`);
    if (!g) return null;
    // Número interpolado (place=house vindo de uma linha de interpolação) pode errar por dezenas de metros.
    const interpolado = g.category === "place" && g.type === "house" && g.osm_type === "way";
    // O mapa às vezes devolve outro imóvel da mesma rua (um shopping, um prédio conhecido):
    // só é ponto exato se o número encontrado for o número pedido.
    const pedido = String(partes?.num ?? (addr.match(/,\s*(\d{1,5})\b/) || [])[1] ?? "").replace(/\D/g, "");
    const achado = String(g.address?.house_number ?? "").split(/[;,]/)[0].replace(/\D/g, "");
    const mesmoNumero = !pedido || (achado !== "" && achado === pedido);
    const exato = !interpolado && mesmoNumero && Boolean(achado || ["building", "house"].includes(g.addresstype) && !pedido);
    return { lat: (+g.lat).toFixed(6), lon: (+g.lon).toFixed(6), exato, numero: achado };
  } catch { return null; }
}
