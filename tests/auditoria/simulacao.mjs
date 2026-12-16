// Auditoria de precisão do motor da aba Endereço: simulação em massa com verdade conhecida.
//   node tests/auditoria/simulacao.mjs [N] [semente]
// Gera históricos aleatórios de rastreador para perfis de locatário cuja resposta certa é conhecida,
// com ruídos realistas, roda o motor e mede acertos e erros. Não usa dados reais.
import { analisar, concluir, distM, parseCSV, findHeader, guessMapping, toPoints } from "../../app/dado-engine.js";

const N = +(process.argv[2] || 1200), SEMENTE = +(process.argv[3] || 20261216);
const H = 3600e3, MIN = 60e3, DIA = 24 * H;

let s = SEMENTE >>> 0;
const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
const entre = (a, b) => a + rnd() * (b - a);
const sorteio = (pesos) => { let x = rnd() * Object.values(pesos).reduce((a, b) => a + b, 0); for (const [k, p] of Object.entries(pesos)) { if ((x -= p) <= 0) return k; } return Object.keys(pesos)[0]; };
const normal = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
// desloca um ponto `m` metros numa direção aleatória
function desloca(p, m) { const a = rnd() * 2 * Math.PI; return { lat: p.lat + (m * Math.cos(a)) / 111320, lon: p.lon + (m * Math.sin(a)) / (111320 * Math.cos(p.lat * Math.PI / 180)) }; }

// Perfis (verdade) e o que se espera do motor.
//  esperado: veredito certo; tolerado: não é o ideal, mas não é erro grave.
const PERFIS = {
  mora:          { peso: 30, esperado: ["compativel"], tolerado: ["manual", "insuficiente", "aproximado"], grave: ["divergente"] },
  noturno:       { peso: 10, esperado: ["compativel"], tolerado: ["manual", "insuficiente", "aproximado"], grave: ["divergente"] },
  viaja:         { peso: 8,  esperado: ["compativel"], tolerado: ["manual", "inconclusivo", "insuficiente", "aproximado"], grave: ["divergente"] },
  estac:         { peso: 8,  esperado: ["manual"], tolerado: ["compativel", "inconclusivo", "insuficiente", "aproximado"], grave: ["divergente"] },
  estacDecl:     { peso: 6,  esperado: ["compativel"], tolerado: ["manual", "insuficiente", "aproximado"], grave: ["divergente"] },
  falso:         { peso: 22, esperado: ["divergente"], tolerado: ["inconclusivo", "insuficiente", "aproximado"], grave: ["compativel"] },
  falsoPerto:    { peso: 6,  esperado: ["manual"], tolerado: ["divergente", "inconclusivo", "insuficiente", "aproximado"], grave: ["compativel"] },
  misto:         { peso: 10, esperado: ["inconclusivo", "manual"], tolerado: ["divergente", "compativel", "insuficiente", "aproximado"], grave: [] },
  // fraudador que dorme no endereço declarado de vez em quando (~40% das noites)
  falsoAstuto:   { peso: 6,  esperado: ["divergente", "inconclusivo"], tolerado: ["manual", "insuficiente", "aproximado"], grave: ["compativel"] },
};

function gerar(perfil) {
  const casa = { lat: -23.55 + entre(-0.15, 0.15), lon: -46.63 + entre(-0.15, 0.15) };
  const f = {   // fatores de ruído sorteados
    dias: Math.round(entre(10, 35)),
    jitter: entre(4, 25),                       // m, desvio do GPS
    outliers: rnd() < 0.3 ? entre(0.002, 0.02) : 0,
    amostraParado: sorteio({ 5: 2, 15: 3, 30: 3, 60: 2, 120: 1 }) * 1,   // min entre posições com o carro parado
    dorme: rnd() < 0.3,                         // rastreador não transmite com o carro desligado
    falhaDias: rnd() < 0.25 ? Math.round(entre(1, 5)) : 0,
    semIgnicao: rnd() < 0.2,
    ignVazia: rnd() < 0.15 ? 0.05 : 0,
    utc: rnd() < 0.2,                           // exportação em UTC lida como horário local
    erroPonto: entre(0, 60),                    // m, erro do ponto do imóvel (coordenada conferida)
    garagem: rnd() < 0.5,                       // com garagem: raio 100 m; sem: 200 m (dorme na rua)
    // estressores do mundo real
    atrasoGPS: rnd() < 0.35 ? entre(200, 3000) : 0,   // 1ª posição ao ligar já longe (GPS demora a fixar)
    subsolo: rnd() < 0.25,                      // garagem subterrânea: posições paradas derivam 50–300 m
    vagaVaria: rnd() < 0.3,                     // sem garagem: estaciona em pontos diferentes da rua (até ~250 m)
    ignTravada: rnd() < 0.08,                   // instalação com ignição sempre "ligada"
    velRuido: rnd() < 0.3,                      // parado, mas o aparelho reporta 1–6 km/h
    condoGrande: rnd() < 0.2,                   // entrada da garagem longe do ponto do imóvel (80–160 m)
    pontoAprox: rnd() < 0.1 ? entre(250, 1200) : 0,   // operador usou "ponto aproximado"
  };
  // pernoite do morador sem garagem: na rua, a até ~120 m de casa
  const vaga = f.garagem ? (f.condoGrande ? desloca(casa, entre(80, 160)) : desloca(casa, entre(0, 40))) : desloca(casa, entre(20, 120));
  const vagaDoDia = () => (!f.garagem && f.vagaVaria ? desloca(casa, entre(20, 250)) : vaga);
  const outro = desloca(casa, entre(2000, 15000));          // casa real de quem declarou endereço falso / parceiro
  const perto = desloca(casa, entre(300, 900));             // endereço declarado falso, mas perto da casa real
  const estac = desloca(casa, entre(150, 600));             // estacionamento contratado
  let declarado = casa, guarda = null;
  if (perfil === "falso") declarado = outro;
  if (perfil === "falsoPerto") declarado = perto;
  if (perfil === "falsoAstuto") declarado = outro;
  if (perfil === "estacDecl") guarda = estac;
  const declaradoMedido = desloca(declarado, f.pontoAprox || f.erroPonto);

  const pts = [];
  const t0 = Date.UTC(2026, 9, 1, 15);                       // 12h de Brasília
  let pos = { ...vaga };
  const push = (t, p, ign, vel) => {
    let q = desloca(p, Math.abs(normal()) * f.jitter);
    if (f.outliers && rnd() < f.outliers) q = desloca(p, entre(200, 1500));
    pts.push({ t, lat: q.lat, lon: q.lon, ign, vel });
  };
  const velParado = () => (f.velRuido ? Math.round(entre(0, 6)) : 0);
  const parado = (ini, fim, p, longo = false) => {
    if (fim <= ini) return;
    const deriva = () => (longo && f.subsolo ? desloca(p, entre(50, 300)) : p);
    if (f.dorme) { push(ini, p, false, velParado()); return; }
    for (let t = ini; t < fim; t += f.amostraParado * MIN) push(t, t === ini ? p : deriva(), false, velParado());
  };
  const dirigir = (ini, fim, de, para, aposPernoite = false) => {
    const passos = Math.max(2, Math.round((fim - ini) / (2 * MIN)));
    // GPS que demora a fixar: os primeiros pontos depois de ligar o carro não existem
    const pula = aposPernoite && f.atrasoGPS ? Math.min(passos - 1, Math.ceil(f.atrasoGPS / 700)) : 0;
    for (let k = pula; k <= passos; k++) {
      const x = k / passos;
      push(ini + (fim - ini) * x, { lat: de.lat + (para.lat - de.lat) * x, lon: de.lon + (para.lon - de.lon) * x }, true, Math.round(entre(15, 60)));
    }
  };
  const expediente = (ini, fim) => {
    let t = ini;
    while (t < fim - 30 * MIN) {
      const dest = desloca(casa, entre(500, 15000)), dur = entre(12, 40) * MIN;
      dirigir(t, Math.min(t + dur, fim), pos, dest); t += dur; pos = dest;
      const esp = entre(5, 45) * MIN; parado(t, Math.min(t + esp, fim), pos); t += esp;
    }
    return t;
  };
  const noturno = perfil === "noturno";
  for (let d = 0; d < f.dias; d++) {
    const base = t0 + d * DIA;
    let dorme = vaga;
    if (perfil === "falso" || perfil === "falsoPerto") dorme = rnd() < 0.85 ? vaga : desloca(casa, entre(1000, 8000));
    if (perfil === "estac" || perfil === "estacDecl") dorme = rnd() < 0.85 ? estac : vaga;
    if (perfil === "misto") dorme = rnd() < 0.5 ? vaga : outro;
    if (perfil === "viaja") dorme = rnd() < 0.2 ? desloca(casa, entre(20000, 80000)) : vaga;
    if (perfil === "mora") dorme = rnd() < 0.1 ? desloca(casa, entre(1000, 10000)) : vagaDoDia();
    if (perfil === "noturno" || perfil === "estac" && dorme === vaga) dorme = dorme === vaga ? vagaDoDia() : dorme;
    if (perfil === "falsoAstuto") dorme = rnd() < 0.4 ? declarado : vaga;
    if (noturno) {
      let t = expediente(base + entre(2, 3.5) * H, base + 6 * H);            // tarde: recados
      dirigir(t, t + 20 * MIN, pos, dorme); pos = dorme; t += 20 * MIN;
      parado(t, base + 7 * H, pos, true);
      t = expediente(base + 7 * H, base + 17.5 * H);                       // 19h–05h30
      dirigir(t, t + 25 * MIN, pos, dorme); pos = dorme; t += 25 * MIN;
      parado(t, base + 24 * H + entre(1, 2.5) * H, pos, true);             // dorme até 13h–14h30
    } else {
      const fimDia = base + entre(8, 10.5) * H;                             // volta entre 20h e 22h30
      let t = expediente(base, fimDia);
      dirigir(t, t + 25 * MIN, pos, dorme); pos = dorme; t += 25 * MIN;
      const acorda = base + entre(17.5, 20) * H;                            // sai entre 5h30 e 8h
      parado(t, acorda, pos, true);
      const dest = desloca(casa, entre(2000, 12000)), dur = entre(15, 35) * MIN;
      dirigir(acorda, acorda + dur, pos, dest, true); pos = dest;
      expediente(acorda + dur, base + 24 * H);
    }
  }
  pts.sort((a, b) => a.t - b.t);
  // falhas de transmissão de dias inteiros
  let saida = pts;
  for (let k = 0; k < f.falhaDias; k++) {
    const ini = t0 + Math.floor(entre(1, f.dias - 1)) * DIA + entre(0, 12) * H;
    saida = saida.filter((p) => p.t < ini || p.t > ini + DIA);
  }
  saida = saida.map((p) => ({
    t: p.t + (f.utc ? 3 * H : 0),
    lat: p.lat, lon: p.lon,
    vel: p.vel,
    ign: f.semIgnicao ? null : f.ignTravada ? true : (f.ignVazia && rnd() < f.ignVazia ? null : p.ign),
  }));
  const raio = f.garagem ? 150 : 200;
  return { pontos: saida, declarado: declaradoMedido, raio, guarda, f };
}

// Simula a identificação do tipo de local (OpenStreetMap + IPTU): acerta estacionamento ~60% das vezes.
function identificar(res, g, perfil) {
  res.recorrentes.forEach((r) => { r.tipo = (perfil === "estac" || perfil === "estacDecl") && r.proximo && rnd() < 0.6 ? "estacionamento" : "residencia"; });
  return concluir(res);
}

const resultados = [];
const t0 = Date.now();
for (let i = 0; i < N; i++) {
  const perfil = sorteio(Object.fromEntries(Object.entries(PERFIS).map(([k, v]) => [k, v.peso])));
  const g = gerar(perfil);
  let r = analisar(g.pontos, g.declarado, g.raio, g.guarda, { pontoAproximado: g.f.pontoAprox > 0 });
  if (r.erro) { resultados.push({ perfil, veredito: "erro", erro: r.erro, f: g.f }); continue; }
  const { privado, ...res } = r;
  r = identificar(res, g, perfil);
  resultados.push({ perfil, veredito: r.veredito, taxa: r.taxa, validos: r.contagem.validos, f: g.f });
}
const ms = Date.now() - t0;

// ---------------------------------------------------------------- relatório
const VERED = ["compativel", "manual", "inconclusivo", "divergente", "aproximado", "insuficiente", "erro"];
const pct = (a, b) => (b ? (100 * a / b).toFixed(1) + "%" : "—");
const linhas = [];
linhas.push(`Simulação: ${N} históricos, semente ${SEMENTE}, ${(ms / 1000).toFixed(1)} s\n`);
linhas.push("| Perfil (verdade) | n | " + VERED.join(" | ") + " | Certo | Grave |");
linhas.push("|---|---|" + VERED.map(() => "---").join("|") + "|---|---|");
const tot = { n: 0, certo: 0, grave: 0 };
for (const [p, def] of Object.entries(PERFIS)) {
  const rs = resultados.filter((x) => x.perfil === p), n = rs.length;
  const c = (v) => rs.filter((x) => x.veredito === v).length;
  const certo = rs.filter((x) => def.esperado.includes(x.veredito)).length;
  const grave = rs.filter((x) => def.grave.includes(x.veredito)).length;
  tot.n += n; tot.certo += certo; tot.grave += grave;
  linhas.push(`| ${p} | ${n} | ${VERED.map((v) => pct(c(v), n)).join(" | ")} | ${pct(certo, n)} | ${pct(grave, n)} |`);
}
linhas.push(`\nTotal: certo ${pct(tot.certo, tot.n)} · erro grave ${pct(tot.grave, tot.n)}`);

// erro grave por fator de ruído
const moradores = resultados.filter((x) => ["mora", "noturno", "viaja", "estac", "estacDecl"].includes(x.perfil));
const falsos = resultados.filter((x) => ["falso", "falsoPerto", "falsoAstuto"].includes(x.perfil));
const taxa = (arr, fil, v) => { const a = arr.filter(fil); return `${pct(a.filter((x) => x.veredito === v).length, a.length)} (n=${a.length})`; };
linhas.push("\nMorador real acusado de divergente, por fator:");
for (const [nome, fil] of [
  ["todos", () => true], ["rastreador que dorme", (x) => x.f.dorme], ["sem ignição", (x) => x.f.semIgnicao],
  ["exportação em UTC", (x) => x.f.utc], ["com outliers de GPS", (x) => x.f.outliers > 0], ["falhas de dias", (x) => x.f.falhaDias > 0],
  ["sem garagem (raio 200 m)", (x) => !x.f.garagem], ["período ≤ 14 dias", (x) => x.f.dias <= 14], ["erro do ponto > 40 m", (x) => x.f.erroPonto > 40],
  ["GPS demora a fixar", (x) => x.f.atrasoGPS > 0], ["garagem subterrânea (deriva)", (x) => x.f.subsolo], ["vaga varia na rua", (x) => x.f.vagaVaria && !x.f.garagem],
  ["ignição travada", (x) => x.f.ignTravada], ["velocidade com ruído parado", (x) => x.f.velRuido], ["condomínio grande", (x) => x.f.condoGrande],
  ["ponto aproximado (250–1200 m)", (x) => x.f.pontoAprox > 0],
]) linhas.push(`- ${nome}: ${taxa(moradores, fil, "divergente")}`);
linhas.push("\nEndereço falso aprovado como compatível, por fator:");
for (const [nome, fil] of [["todos", () => true], ["falso perto (300–900 m)", (x) => x.perfil === "falsoPerto"], ["falso astuto (40% no endereço)", (x) => x.perfil === "falsoAstuto"],
  ["sem ignição", (x) => x.f.semIgnicao], ["rastreador que dorme", (x) => x.f.dorme], ["ponto aproximado", (x) => x.f.pontoAprox > 0]])
  linhas.push(`- ${nome}: ${taxa(falsos, fil, "compativel")}`);
linhas.push("\nMorador real classificado como compatível, por fator:");
for (const [nome, fil] of [["todos", () => true], ["rastreador que dorme", (x) => x.f.dorme], ["sem ignição", (x) => x.f.semIgnicao], ["exportação em UTC", (x) => x.f.utc],
  ["com outliers de GPS", (x) => x.f.outliers > 0], ["sem garagem (raio 200 m)", (x) => !x.f.garagem], ["amostra parado ≥ 60 min", (x) => x.f.amostraParado >= 60], ["período ≤ 14 dias", (x) => x.f.dias <= 14],
  ["GPS demora a fixar", (x) => x.f.atrasoGPS > 0], ["garagem subterrânea (deriva)", (x) => x.f.subsolo], ["vaga varia na rua", (x) => x.f.vagaVaria && !x.f.garagem],
  ["ignição travada", (x) => x.f.ignTravada], ["velocidade com ruído parado", (x) => x.f.velRuido], ["condomínio grande", (x) => x.f.condoGrande], ["ponto aproximado", (x) => x.f.pontoAprox > 0]])
  linhas.push(`- ${nome}: ${taxa(moradores.filter((x) => x.perfil !== "estac"), fil, "compativel")}`);
const erros = resultados.filter((x) => x.veredito === "erro");
if (erros.length) linhas.push(`\nArquivos recusados pelo motor: ${erros.length} (${[...new Set(erros.map((e) => e.erro))].join(" | ")})`);

console.log(linhas.join("\n"));
if (process.argv[4]) (await import("node:fs")).writeFileSync(process.argv[4], JSON.stringify({ N, SEMENTE, resultados }, null, 0));
