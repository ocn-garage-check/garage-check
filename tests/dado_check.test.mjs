// Testes do motor do Dado Check:  node tests/dado_check.test.mjs
import assert from "node:assert/strict";
import { parseCSV, findHeader, guessMapping, mappingProblems, toPoints, analisar, concluir, classificarLocal, parseDateTime, parseIgn, num, raioPorGaragem, fmtDist } from "../app/dado-engine.js";
import { gerarCSV, DEMO_CASA, DEMO_ESTAC } from "../app/dado-demo.js";

let ok = 0;
const t = (nome, fn) => { fn(); ok++; console.log("ok  " + nome); };

t("números com vírgula decimal e milhar", () => {
  assert.equal(num("-23,550520"), -23.55052);
  assert.equal(num("1.234,5"), 1234.5);
  assert.equal(num(""), null);
});
t("datas em vários formatos, lidas no horário de Brasília", () => {
  const esperado = Date.UTC(2026, 10, 2, 22 + 3, 15, 0);
  assert.equal(parseDateTime("02/11/2026 22:15:00"), esperado);
  assert.equal(parseDateTime("02/11/2026, 22:15:00"), esperado);
  assert.equal(parseDateTime("2026-11-02 22:15:00"), esperado);
  assert.equal(parseDateTime("02/11/2026", "22:15:00"), esperado);
  assert.equal(parseDateTime(esperado), esperado);
  assert.equal(parseDateTime("2026-11-03T01:15:00Z"), esperado);
  const serial = 46328 + (22 * 60 + 15) / 1440;       // 02/11/2026 22:15 no Excel
  assert.equal(parseDateTime(serial), esperado);
});
t("ignição em textos variados", () => {
  for (const v of ["Ligada", "ON", "1", "true", "Sim", 1, true]) assert.equal(parseIgn(v), true, String(v));
  for (const v of ["Desligada", "OFF", "0", "false", "Não", 0, false]) assert.equal(parseIgn(v), false, String(v));
  assert.equal(parseIgn(""), null);
});
t("cabeçalho achado mesmo com linhas de título antes", () => {
  const rows = parseCSV(gerarCSV("mora", { dias: 2 }));
  const h = findHeader(rows);
  assert.equal(rows[h][0], "Data/Hora");
  const m = guessMapping(rows[h], rows.slice(h + 1, h + 30));
  assert.deepEqual(m, { datahora: 0, lat: 1, lon: 2, ignicao: 4, velocidade: 3 });
  assert.deepEqual(mappingProblems(m), []);
});
t("formato da API SmartGPS (posição em lista, timestamp em ms)", () => {
  const rows = [["timestamp", "position", "speed", "ignition"], [1780997881491, "[-23.55052, -46.633308]", 0, 1]];
  const m = guessMapping(rows[0], rows.slice(1));
  assert.equal(m.posicao, 1);
  const { pontos } = toPoints(rows.slice(1), m);
  assert.equal(pontos[0].lat, -23.55052);
  assert.equal(pontos[0].ign, true);
});
t("raio conforme a garagem", () => {
  assert.equal(raioPorGaragem("sim"), 150);
  assert.equal(raioPorGaragem("improvavel"), 250);
  assert.equal(raioPorGaragem(null), 200);
  assert.equal(fmtDist(6234), "~6,2 km");
});

function rodar(cenario, casa = DEMO_CASA, raio = 100, guarda = null) {
  const rows = parseCSV(gerarCSV(cenario));
  const h = findHeader(rows);
  const m = guessMapping(rows[h], rows.slice(h + 1, h + 30));
  const { pontos, rejeitadas } = toPoints(rows.slice(h + 1), m);
  assert.equal(rejeitadas, 0);
  return analisar(pontos, casa, raio, guarda);
}
t("cenário: mora no endereço → compatível", () => {
  const r = rodar("mora");
  assert.equal(r.veredito, "compativel", JSON.stringify(r.contagem));
  assert.ok(r.contagem.casa >= 24 && r.contagem.fora <= 4, JSON.stringify(r.contagem));
  assert.equal(r.metodo, "ignicao");
});
t("cenário: endereço falso → divergente, local recorrente a ~6 km", () => {
  const r = rodar("falso");
  assert.equal(r.veredito, "divergente", JSON.stringify(r.contagem));
  assert.equal(r.recorrentes.length, 1);
  assert.ok(r.recorrentes[0].distancia > 5000 && r.recorrentes[0].distancia < 7000);
  assert.equal(r.recorrentes[0].proximo, false);
  // identificado como residência: continua divergente
  r.recorrentes[0].tipo = "residencia";
  assert.equal(concluir(r).veredito, "divergente");
  // se fosse um estacionamento, viraria verificação manual
  r.recorrentes[0].tipo = "estacionamento";
  assert.equal(concluir(r).veredito, "manual");
});
t("cenário: estacionamento a ~450 m → verificação manual (próximo)", () => {
  const r = rodar("estacionamento");
  assert.equal(r.veredito, "manual", JSON.stringify(r.contagem));
  assert.ok(r.recorrentes[0].proximo && r.recorrentes[0].distancia < 600);
  assert.equal(r.contagem.manual, 27);
});
t("estacionamento declarado como local de guarda → compatível", () => {
  const r = rodar("estacionamento", DEMO_CASA, 100, DEMO_ESTAC);
  assert.equal(r.veredito, "compativel", JSON.stringify(r.contagem));
  assert.equal(r.contagem.guarda, 27);
});
t("classificação do local pelo IPTU e pelo OpenStreetMap", () => {
  assert.equal(classificarLocal({ osm: { categoria: "amenity", tipo: "parking" } }).tipo, "estacionamento");
  assert.equal(classificarLocal({ rec: { gar: 40, n: 42 } }).tipo, "garagem");
  assert.equal(classificarLocal({ rec: { gar: 0, n: 1, terreno: true } }).tipo, "terreno");
  assert.equal(classificarLocal({ rec: { gar: 12, n: 30, vertical: true } }).tipo, "residencia");
  assert.equal(classificarLocal({}).tipo, "nao_identificado");
});
t("cenário: trabalha à noite → compatível (não confunde)", () => {
  const r = rodar("noturno");
  assert.equal(r.veredito, "compativel", JSON.stringify(r.contagem));
  assert.ok(r.contagem.casa >= 25, JSON.stringify(r.contagem));
});
t("sem ignição, usa a velocidade", () => {
  const rows = parseCSV(gerarCSV("mora"));
  const h = findHeader(rows);
  const m = guessMapping(rows[h], []); delete m.ignicao;
  const r = analisar(toPoints(rows.slice(h + 1), m).pontos, DEMO_CASA, 100);
  assert.equal(r.metodo, "velocidade");
  assert.equal(r.veredito, "compativel");
});
t("coordenadas só na parte privada do resultado", () => {
  const { privado, ...r } = rodar("falso");
  assert.ok(!JSON.stringify(r).includes('"lat"'));
  assert.equal(privado.recorrentes.length, 1);
});
t("poucos dias → dados insuficientes", () => {
  const rows = parseCSV(gerarCSV("mora", { dias: 4 }));
  const h = findHeader(rows);
  const m = guessMapping(rows[h], []);
  const r = analisar(toPoints(rows.slice(h + 1), m).pontos, DEMO_CASA, 100);
  assert.equal(r.veredito, "insuficiente");
});

// ------------------------------------------------------------ auditoria: arquivos difíceis
const H = 3600e3;
const pad = (x) => String(x).padStart(2, "0");
const br = (t) => { const d = new Date(t - 3 * H); return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:00`; };
// Rastreador que só transmite em movimento: um ponto ao desligar à noite, o próximo já rodando de manhã.
function dorminhoco(distManha, dias = 14) {
  const casa = DEMO_CASA, linhas = [];
  const t0 = Date.UTC(2026, 10, 1, 15);   // 12h de Brasília
  for (let d = 0; d < dias; d++) {
    const base = t0 + d * 24 * H;
    for (let k = 0; k < 18; k++) linhas.push([base + k * 30 * 60e3, casa.lat + 0.02 + k * 0.001, casa.lon, 40, 1]);       // rodando à tarde
    linhas.push([base + 10 * H, casa.lat, casa.lon, 0, 0]);                                                           // 22h: desliga em casa
    const dLat = distManha / 111000;
    for (let k = 0; k < 8; k++) linhas.push([base + 18.5 * H + k * 15 * 60e3, casa.lat + dLat + k * 0.002, casa.lon, 35, 1]); // 6h30: já rodando
  }
  return linhas.map(([t, la, lo, v, ig]) => ({ t, lat: la, lon: lo, vel: v, ign: !!ig }));
}
t("rastreador que dorme: primeiro ponto da manhã a 800 m → noite conta em casa", () => {
  const r = analisar(dorminhoco(800), DEMO_CASA, 100);
  assert.ok(r.contagem.casa >= 12, JSON.stringify(r.contagem));
  assert.equal(r.veredito, "compativel");
});
t("rastreador que dorme: primeiro ponto da manhã a 5 km → não presume (sem parada longa)", () => {
  const r = analisar(dorminhoco(5000), DEMO_CASA, 100);
  assert.equal(r.contagem.casa, 0, JSON.stringify(r.contagem));
  assert.equal(r.veredito, "insuficiente");
});
t("CSV com vírgula, ponto decimal e linha de título", () => {
  const csv = "Relatório de posições, gerado em 01/12/2026\n\nData,Lat,Lng,Velocidade,Ignição\n02/11/2026 22:15:00,-23.573300,-46.641700,0,Desligada\n02/11/2026 22:45:00,-23.573300,-46.641700,0,Desligada\n";
  const rows = parseCSV(csv);
  const h = findHeader(rows);
  assert.deepEqual(rows[h], ["Data", "Lat", "Lng", "Velocidade", "Ignição"]);
  const m = guessMapping(rows[h], rows.slice(h + 1));
  assert.equal(m.datahora, 0, "coluna Data com hora vira data e hora");
  assert.deepEqual(mappingProblems(m), []);
  assert.equal(toPoints(rows.slice(h + 1), m).pontos[0].lat, -23.5733);
});
t("coluna de endereço por extenso não é tomada como posição", () => {
  const rows = [["Data/Hora", "Posição", "Ignição"], ["02/11/2026 22:15", "Rua Augusta, 1500 - São Paulo, 01305-100", "OFF"], ["02/11/2026 22:45", "Rua Augusta, 1500 - São Paulo, 01305-100", "OFF"]];
  const m = guessMapping(rows[0], rows.slice(1));
  assert.equal(m.posicao, undefined);
  assert.ok(mappingProblems(m).length > 0);
});
t("ignição sem cabeçalho reconhecível é achada pelos valores", () => {
  const rows = [["Quando", "Latitude", "Longitude", "Estado"], ["02/11/2026 22:15", "-23,57", "-46,64", "Desligado"], ["02/11/2026 23:15", "-23,57", "-46,64", "Desligado"], ["03/11/2026 06:15", "-23,58", "-46,65", "Ligado"]];
  const m = guessMapping(rows[0], rows.slice(1));
  assert.equal(m.ignicao, 3);
});
t("linha com ignição vazia usa a velocidade", () => {
  const pts = dorminhoco(100).map((p, i) => (i % 5 === 0 ? { ...p, ign: null } : p));
  const r = analisar(pts, DEMO_CASA, 100);
  assert.equal(r.veredito, "compativel");
});
t("arquivo de menos de um dia → mensagem clara, sem quebrar", () => {
  const pts = Array.from({ length: 40 }, (_, k) => ({ t: Date.UTC(2026, 10, 2, 15) + k * 10 * 60e3, lat: DEMO_CASA.lat, lon: DEMO_CASA.lon, vel: 0, ign: false }));
  const r = analisar(pts, DEMO_CASA, 100);
  assert.ok(r.erro && /menos de um dia/.test(r.erro), JSON.stringify(r).slice(0, 120));
});
t("ignição travada (sempre ligada) → usa a velocidade", () => {
  const pts = dorminhoco(100).map((p) => ({ ...p, ign: true }));
  const r = analisar(pts, DEMO_CASA, 150);
  assert.equal(r.metodo, "velocidade"); assert.equal(r.ignTravada, true);
  assert.equal(r.veredito, "compativel");
});
t("GPS que pula com o carro parado (garagem subterrânea) não quebra o pernoite", () => {
  const base = Date.UTC(2026, 10, 1, 15), pts = [];
  for (let d = 0; d < 10; d++) {
    const b = base + d * 24 * H;
    for (let k = 0; k < 18; k++) pts.push({ t: b + k * 30 * 60e3, lat: DEMO_CASA.lat + 0.03, lon: DEMO_CASA.lon + k * 0.001, vel: 40, ign: true });
    for (let k = 0; k < 20; k++) { const pulo = k % 4 === 2 ? 0.0025 : 0; pts.push({ t: b + 10 * H + k * 25 * 60e3, lat: DEMO_CASA.lat + pulo, lon: DEMO_CASA.lon, vel: 0, ign: false }); }
  }
  pts.sort((a, b) => a.t - b.t);
  const r = analisar(pts, DEMO_CASA, 150);
  assert.ok(r.contagem.casa >= 8, JSON.stringify(r.contagem));
});
t("ponto aproximado: divergência vira 'sem conclusão'", () => {
  const rows = parseCSV(gerarCSV("falso")); const h = findHeader(rows);
  const pts = toPoints(rows.slice(h + 1), guessMapping(rows[h], [])).pontos;
  assert.equal(analisar(pts, DEMO_CASA, 150).veredito, "divergente");
  assert.equal(analisar(pts, DEMO_CASA, 150, null, { pontoAproximado: true }).veredito, "aproximado");
});
// geocodificação com respostas simuladas do OpenStreetMap
const { geocode } = await import("../app/iptu.js");
const resp = (o) => async () => ({ json: async () => [o] });
globalThis.fetch = resp({ lat: "-23.5", lon: "-46.6", category: "place", type: "house", osm_type: "way", address: { house_number: "120" } });
assert.equal((await geocode("x")).exato, false); ok++; console.log("ok  geocodificação: número interpolado não conta como ponto exato");
globalThis.fetch = resp({ lat: "-23.5", lon: "-46.6", category: "place", type: "house", osm_type: "node", address: { house_number: "120" } });
assert.equal((await geocode("x")).exato, true); ok++; console.log("ok  geocodificação: ponto de endereço conta como exato");
globalThis.fetch = resp({ lat: "-23.5", lon: "-46.6", category: "highway", type: "residential", addresstype: "road", address: { road: "Rua X" } });
assert.equal((await geocode("x")).exato, false); ok++; console.log("ok  geocodificação: só a rua → aproximado");
globalThis.fetch = resp({ lat: "-23.56", lon: "-46.65", category: "shop", type: "mall", addresstype: "shop", address: { house_number: "1230", road: "Avenida Paulista" } });
assert.equal((await geocode("Avenida Paulista, 1506, São Paulo - SP", { rua: "Avenida Paulista", num: "1506", cidade: "São Paulo", uf: "SP" })).exato, false);
ok++; console.log("ok  geocodificação: outro número da mesma rua (ex.: um shopping) não conta como exato");
globalThis.fetch = resp({ lat: "-23.56", lon: "-46.65", category: "building", type: "yes", addresstype: "building", address: { house_number: "1506", road: "Avenida Paulista" } });
assert.equal((await geocode("Avenida Paulista, 1506, São Paulo - SP", { rua: "Avenida Paulista", num: "1506", cidade: "São Paulo", uf: "SP" })).exato, true);
ok++; console.log("ok  geocodificação: mesmo número conta como exato");
console.log(`\n${ok} testes passaram.`);
