// OCN Check, aba Endereço — gerador de históricos sintéticos para demonstração e testes.
// Tudo é fictício: pontos, endereço e movimentação são inventados.

export const DEMO_CASA = { lat: -23.5733, lon: -46.6417 };   // ponto fictício em São Paulo
const OUTRO = { lat: -23.6150, lon: -46.6005 };              // ~6 km dali
export const DEMO_ESTAC = { lat: -23.5763, lon: -46.6385 };  // estacionamento fictício a ~450 m

// Como a demonstração "identifica" os locais (sem consultar a internet).
export const DEMO_LOCAIS = [
  { ...OUTRO, tipo: "residencia", rotulo: "Prédio residencial (simulado)", fonte: null, endereco: "Rua Fictícia das Acácias, 210 (simulado)" },
  { ...DEMO_ESTAC, tipo: "estacionamento", rotulo: "Estacionamento (simulado)", fonte: null, endereco: "Rua Fictícia do Comércio, 88 (simulado)" },
];

export const CENARIOS = {
  mora: { titulo: "Mora no endereço declarado", resumo: "Dorme no endereço quase todas as noites; algumas noites fora." },
  falso: { titulo: "Endereço declarado falso", resumo: "O carro dorme quase sempre em outro lugar, a uns 6 km." },
  noturno: { titulo: "Motorista que trabalha à noite", resumo: "Roda de madrugada e dorme em casa de manhã até a tarde." },
  estacionamento: { titulo: "Carro guardado em estacionamento", resumo: "Mora no endereço, mas o carro dorme num estacionamento a duas quadras." },
};

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

const H = 3600e3, MIN = 60e3;
const pad2 = (x) => String(x).padStart(2, "0");

// Gera o histórico e devolve como texto CSV no estilo das planilhas brasileiras
// (ponto e vírgula, vírgula decimal, data dd/mm/aaaa, ignição "Ligada"/"Desligada").
export function gerarCSV(cenario, { dias = 30, inicio = "2026-11-01" } = {}) {
  const r = rng({ mora: 11, falso: 23, noturno: 37, estacionamento: 41 }[cenario] || 5);
  const [Y, M, D] = inicio.split("-").map(Number);
  const t0 = Date.UTC(Y, M - 1, D, 12) + 3 * H;          // meio-dia de Brasília
  const linhas = [];
  let pos = { ...DEMO_CASA };
  const ponto = (t, p, ign, vel) => linhas.push([t, p.lat + (r() - .5) * 0.00012, p.lon + (r() - .5) * 0.00012, vel, ign]);

  const parado = (ini, fim, p) => { for (let t = ini; t < fim; t += 30 * MIN) ponto(t, p, false, 0); };
  const dirigir = (ini, fim, de, para) => {
    const passos = Math.max(2, Math.round((fim - ini) / (2 * MIN)));
    for (let k = 0; k < passos; k++) {
      const f = k / passos, alvo = k === passos - 1 ? para : null;
      const p = alvo || { lat: de.lat + (para.lat - de.lat) * f + (r() - .5) * .004, lon: de.lon + (para.lon - de.lon) * f + (r() - .5) * .004 };
      ponto(ini + k * 2 * MIN, p, true, Math.round(18 + r() * 35));
    }
  };
  const aleatorio = () => ({ lat: DEMO_CASA.lat + (r() - .5) * .16, lon: DEMO_CASA.lon + (r() - .5) * .16 });

  // Expediente com corridas e paradas curtas (de 10 a 40 min).
  const expediente = (ini, fim) => {
    let t = ini;
    while (t < fim - 40 * MIN) {
      const dest = aleatorio(), dur = (15 + r() * 30) * MIN;
      dirigir(t, Math.min(t + dur, fim), pos, dest); t += dur; pos = dest;
      const espera = (10 + r() * 30) * MIN; parado(t, Math.min(t + espera, fim), pos); t += espera;
    }
    return t;
  };

  for (let d = 0; d < dias; d++) {
    const dia0 = t0 + d * 24 * H;                         // meio-dia do dia d
    let dormir;
    if (cenario === "falso") dormir = d % 9 === 4 ? DEMO_CASA : OUTRO;
    else if (cenario === "mora") dormir = [6, 17, 25].includes(d) ? OUTRO : DEMO_CASA;
    else if (cenario === "estacionamento") dormir = [3, 10, 21].includes(d) ? DEMO_CASA : DEMO_ESTAC;
    else dormir = d === 12 ? OUTRO : DEMO_CASA;

    if (cenario === "noturno") {
      // 12h–15h em casa; 15h–17h recados; 17h–19h em casa; 19h–05h30 corridas; 06h–12h em casa.
      parado(dia0, dia0 + 3 * H, pos);
      let t = expediente(dia0 + 3 * H, dia0 + 5 * H);
      dirigir(t, dia0 + 5.5 * H, pos, dormir); pos = dormir; parado(dia0 + 5.5 * H, dia0 + 7 * H, pos);
      t = expediente(dia0 + 7 * H, dia0 + 17.5 * H);
      dirigir(t, dia0 + 18 * H, pos, dormir); pos = dormir;
      parado(dia0 + 18 * H, dia0 + 24 * H, pos);
    } else {
      // 12h–21h corridas; 21h30–07h pernoite; 07h–12h corridas.
      let t = expediente(dia0, dia0 + 9 * H);
      dirigir(t, dia0 + 9.5 * H, pos, dormir); pos = dormir;
      const acorda = dia0 + (19 + r()) * H;
      parado(dia0 + 9.5 * H, acorda, pos);
      expediente(acorda, dia0 + 24 * H);
    }
  }

  const fmt = (x, n) => x.toFixed(n).replace(".", ",");
  const quando = (t) => { const d = new Date(t - 3 * H); return `${pad2(d.getUTCDate())}/${pad2(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`; };
  linhas.sort((a, b) => a[0] - b[0]);
  return "Histórico de posições - veículo de demonstração\n\n" +
    "Data/Hora;Latitude;Longitude;Velocidade (km/h);Ignição\n" +
    linhas.map(([t, la, lo, v, ig]) => `${quando(t)};${fmt(la, 6)};${fmt(lo, 6)};${v};${ig ? "Ligada" : "Desligada"}`).join("\n") + "\n";
}
