// Testes do motor do Dado Check:  node tests/dado_check.test.mjs
import assert from "node:assert/strict";
import { parseCSV, findHeader, guessMapping, mappingProblems, toPoints, analisar, parseDateTime, parseIgn, num, raioPorGaragem, fmtDist } from "../app/dado-engine.js";
import { gerarCSV, DEMO_CASA } from "../app/dado-demo.js";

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
  assert.equal(raioPorGaragem("sim"), 100);
  assert.equal(raioPorGaragem("improvavel"), 250);
  assert.equal(raioPorGaragem(null), 200);
  assert.equal(fmtDist(6234), "~6,2 km");
});

function rodar(cenario, casa = DEMO_CASA, raio = 100) {
  const rows = parseCSV(gerarCSV(cenario));
  const h = findHeader(rows);
  const m = guessMapping(rows[h], rows.slice(h + 1, h + 30));
  const { pontos, rejeitadas } = toPoints(rows.slice(h + 1), m);
  assert.equal(rejeitadas, 0);
  return analisar(pontos, casa, raio);
}
t("cenário: mora no endereço → compatível", () => {
  const r = rodar("mora");
  assert.equal(r.veredito, "compativel", JSON.stringify(r.contagem));
  assert.ok(r.contagem.casa >= 24 && r.contagem.fora <= 4, JSON.stringify(r.contagem));
  assert.equal(r.metodo, "ignicao");
});
t("cenário: endereço falso → divergente, concentrado a ~6 km", () => {
  const r = rodar("falso");
  assert.equal(r.veredito, "divergente", JSON.stringify(r.contagem));
  assert.ok(r.fora.concentrado);
  assert.ok(r.fora.distancia > 5000 && r.fora.distancia < 7000, String(r.fora.distancia));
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
t("o resultado não carrega coordenadas", () => {
  const r = rodar("falso");
  assert.ok(!JSON.stringify(r).includes('"lat"'));
});
t("poucos dias → dados insuficientes", () => {
  const rows = parseCSV(gerarCSV("mora", { dias: 4 }));
  const h = findHeader(rows);
  const m = guessMapping(rows[h], []);
  const r = analisar(toPoints(rows.slice(h + 1), m).pontos, DEMO_CASA, 100);
  assert.equal(r.veredito, "insuficiente");
});
console.log(`\n${ok} testes passaram.`);
