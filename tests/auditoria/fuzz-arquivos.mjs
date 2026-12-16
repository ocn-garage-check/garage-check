// Verificação difusa da leitura de arquivos: o mesmo histórico escrito de centenas de jeitos
// (ordem e nome das colunas, separador, decimal, formato de data, ignição, linhas de título,
// colunas extras, codificação) tem de dar exatamente o mesmo resultado.
//   node tests/auditoria/fuzz-arquivos.mjs [N]
import { parseCSV, decodeBytes, findHeader, guessMapping, mappingProblems, toPoints, analisar } from "../../app/dado-engine.js";
import { gerarCSV, DEMO_CASA } from "../../app/dado-demo.js";

const N = +(process.argv[2] || 400);
let s = 7; const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
const um = (xs) => xs[Math.floor(rnd() * xs.length)];
const H = 3600e3, pad = (x) => String(x).padStart(2, "0");

// histórico de referência (caso "mora", 30 dias), lido do gerador da demonstração
const ref = (() => { const rows = parseCSV(gerarCSV("mora")); const h = findHeader(rows); return toPoints(rows.slice(h + 1), guessMapping(rows[h], [])).pontos; })();
const base = analisar(ref, DEMO_CASA, 150);

const NOMES = {
  dt: ["Data/Hora", "Data e hora", "DataHora", "data_hora", "Date Time", "Momento", "Horário GPS", "Data do evento"],
  lat: ["Latitude", "Lat", "lat", "LATITUDE"], lon: ["Longitude", "Lng", "Lon", "long", "LONGITUDE"],
  vel: ["Velocidade", "Velocidade (km/h)", "Speed", "Vel. km/h"], ign: ["Ignição", "Ignicao", "IGN", "Ignition", "Motor"],
};
const IGN = [["Ligada", "Desligada"], ["ON", "OFF"], ["1", "0"], ["Sim", "Não"], ["true", "false"], ["Ignição ligada", "Ignição desligada"]];

let falhas = 0; const exemplos = [];
for (let i = 0; i < N; i++) {
  const sep = um([";", ",", "\t", "|"]);
  const decVirgula = sep !== "," && rnd() < 0.6;
  const fmtData = um(["br", "br-virgula", "iso", "iso-T", "separada", "epoch-ms"]);
  const ign = um(IGN), titulo = rnd() < 0.5, extra = rnd() < 0.5, latin1 = rnd() < 0.4, aspas = rnd() < 0.3;
  const usaPos = rnd() < 0.15;   // lat/lon juntas numa coluna "Posição"
  const cols = [];
  if (fmtData === "separada") cols.push(["Data", "d"], ["Hora", "h"]); else cols.push([um(NOMES.dt), "dt"]);
  if (usaPos) cols.push(["Posição", "pos"]); else cols.push([um(NOMES.lat), "lat"], [um(NOMES.lon), "lon"]);
  cols.push([um(NOMES.vel), "vel"], [um(NOMES.ign), "ign"]);
  if (extra) cols.push(["Placa", "placa"], ["Endereço", "end"], ["Bateria (%)", "bat"]);
  for (let k = cols.length - 1; k > 0; k--) { const j = Math.floor(rnd() * (k + 1)); [cols[k], cols[j]] = [cols[j], cols[k]]; }
  const num = (x, n) => { const t = x.toFixed(n); return decVirgula ? t.replace(".", ",") : t; };
  const q = (v) => (aspas || String(v).includes(sep) ? `"${String(v).replace(/"/g, '""')}"` : v);
  const linhas = [];
  if (titulo) linhas.push("Relatório de histórico de posições", "Veículo: ABC1D23", "");
  linhas.push(cols.map((c) => q(c[0])).join(sep));
  for (const p of ref) {
    const d = new Date(p.t - 3 * H);
    const dBR = `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`, hh = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
    const dISO = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
    const v = {
      dt: fmtData === "br" ? `${dBR} ${hh}` : fmtData === "br-virgula" ? `${dBR}, ${hh}` : fmtData === "iso" ? `${dISO} ${hh}` : fmtData === "iso-T" ? `${dISO}T${hh}` : String(p.t),
      d: dBR, h: hh, lat: num(p.lat, 6), lon: num(p.lon, 6), pos: `[${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}]`,
      vel: num(p.vel ?? 0, 0), ign: p.ign ? ign[0] : ign[1], placa: "ABC1D23", end: "Rua Exemplo, 123 - São Paulo", bat: "87",
    };
    linhas.push(cols.map((c) => q(v[c[1]])).join(sep));
  }
  const texto = linhas.join(rnd() < 0.3 ? "\r\n" : "\n");
  const bytes = latin1 ? Uint8Array.from([...texto].map((ch) => { const c = ch.charCodeAt(0); return c < 256 ? c : 63; })) : new TextEncoder().encode(texto);
  const rows = parseCSV(decodeBytes(bytes.buffer));
  const h = findHeader(rows);
  const m = guessMapping(rows[h], rows.slice(h + 1, h + 51));
  const prob = mappingProblems(m);
  const r = prob.length ? null : analisar(toPoints(rows.slice(h + 1), m).pontos, DEMO_CASA, 150);
  const ok = r && !r.erro && r.veredito === base.veredito && r.contagem.casa === base.contagem.casa && r.contagem.validos === base.contagem.validos;
  if (!ok) { falhas++; if (exemplos.length < 8) exemplos.push({ sep, decVirgula, fmtData, ign: ign.join("/"), cols: cols.map((c) => c[0]).join(" | "), titulo, latin1, prob, r: r && (r.erro || `${r.veredito} ${r.contagem.casa}/${r.contagem.validos}`) }); }
}
console.log(`Referência: ${base.veredito}, ${base.contagem.casa}/${base.contagem.validos} dias.`);
console.log(`Variações de arquivo: ${N} · iguais à referência: ${N - falhas} · diferentes: ${falhas}`);
for (const e of exemplos) console.log("  ✗", JSON.stringify(e));
process.exitCode = falhas ? 1 : 0;
