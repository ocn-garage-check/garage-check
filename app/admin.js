// Aba Administração: cadastro de acessos e registro de uso. Só aparece para gerentes;
// as regras do Firestore recusam qualquer leitura ou alteração feita por quem não é gerente.
import * as Acesso from "./acesso.js";

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const st = (id, msg, err = false) => { const el = $(id); el.textContent = msg || ""; el.classList.toggle("err", err); };
const quando = (t) => t ? new Date(t).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—";

const EVENTOS = {
  login: "Entrou", acesso: "Abriu (sessão já ativa)", saida: "Saiu", negado: "Tentou entrar sem acesso",
  laudo: "Gerou laudo", incluido: "Incluiu acesso", alterado: "Alterou papel", removido: "Removeu acesso",
};
const PAPEL = { usuario: "Usuário", gerente: "Gerente" };

const A = { eu: null, registros: [], cursor: null, ligado: false };

export function initAdmin() {
  $("#adm-novo").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = $("#adm-email").value, papel = $("#adm-papel").value;
    const btn = $("#adm-novo button"); btn.disabled = true;
    try {
      await Acesso.salvarUsuario(email, papel, A.eu.email, true);
      $("#adm-novo").reset();
      st("#adm-st1", `${email.trim().toLowerCase()} incluído como ${PAPEL[papel].toLowerCase()}.`);
      await usuarios(); await registros(true);
    } catch (err) { st("#adm-st1", msgErro(err), true); }
    finally { btn.disabled = false; }
  });
  $("#adm-atualizar").onclick = () => registros(true);
  $("#adm-mais").onclick = () => registros(false);
  $("#adm-filtro").oninput = desenharRegistros;
  $("#adm-csv").onclick = csv;
}

// Chamado quando o login muda. Mostra a aba só para gerentes.
export function usuarioMudou(u) {
  const ger = Boolean(u && u.papel === "gerente");
  A.eu = ger ? u : null;
  $("#aba-admin").hidden = !ger;
  if (!ger) {
    if ($("#aba-admin").getAttribute("aria-selected") === "true") $("#aba-consultar").click();
    $("#adm-usuarios").innerHTML = ""; $("#adm-registros").innerHTML = ""; A.registros = []; A.ligado = false;
    return;
  }
  if (!A.ligado) { A.ligado = true; usuarios(); registros(true); }
}

function msgErro(e) {
  if (/permission|insufficient/i.test(String(e?.code || e?.message || ""))) return "Sem permissão: só gerentes podem fazer isso.";
  return e?.message || "Algo falhou. Tente de novo.";
}

async function usuarios() {
  try {
    const lista = await Acesso.listarUsuarios();
    $("#adm-usuarios").innerHTML = lista.map((u) => {
      const sou = u.email === A.eu.email, dono = Acesso.ehDono(u.email);
      const acoes = dono || sou ? `<span class="adm-tag">${dono ? "dono" : "você"}</span>`
        : `<button type="button" class="dc-link" data-papel="${esc(u.email)}" data-para="${u.papel === "gerente" ? "usuario" : "gerente"}">${u.papel === "gerente" ? "Tornar usuário" : "Tornar gerente"}</button>
           <button type="button" class="dc-link adm-remover" data-remover="${esc(u.email)}">Remover</button>`;
      return `<li><div><b>${esc(u.email)}</b><small>${PAPEL[u.papel] || u.papel} · por ${esc(u.alteradoPor || "—")} em ${quando(u.alteradoEm)}</small></div><div class="adm-acoes">${acoes}</div></li>`;
    }).join("") || `<li class="vazio">Ninguém incluído ainda.</li>`;
    $("#adm-usuarios").querySelectorAll("[data-papel]").forEach((b) => b.onclick = async () => {
      try { await Acesso.salvarUsuario(b.dataset.papel, b.dataset.para, A.eu.email, false); st("#adm-st1", "Papel alterado."); await usuarios(); await registros(true); }
      catch (err) { st("#adm-st1", msgErro(err), true); }
    });
    $("#adm-usuarios").querySelectorAll("[data-remover]").forEach((b) => b.onclick = async () => {
      if (!confirm(`Remover o acesso de ${b.dataset.remover}? A pessoa deixa de entrar no Dado Check na próxima vez que abrir o site.`)) return;
      try { await Acesso.removerUsuario(b.dataset.remover, A.eu.email); st("#adm-st1", "Acesso removido."); await usuarios(); await registros(true); }
      catch (err) { st("#adm-st1", msgErro(err), true); }
    });
  } catch (err) { st("#adm-st1", msgErro(err), true); }
}

async function registros(doZero) {
  try {
    st("#adm-st2", "Carregando…");
    const { itens, cursor } = await Acesso.listarRegistros(doZero ? null : A.cursor);
    A.registros = doZero ? itens : A.registros.concat(itens);
    A.cursor = cursor;
    $("#adm-mais").hidden = !cursor;
    st("#adm-st2", "");
    desenharRegistros();
  } catch (err) { st("#adm-st2", msgErro(err), true); }
}

function detalhe(r) {
  if (r.evento === "incluido" || r.evento === "alterado") return `${esc(r.alvo)} → ${PAPEL[r.papel] || r.papel}`;
  if (r.evento === "removido") return esc(r.alvo);
  if (r.evento === "laudo") return `${r.contrato ? "contrato " + esc(r.contrato) + " · " : ""}${esc(r.veredito || "")}`;
  return "";
}

function filtrados() {
  const f = $("#adm-filtro").value.trim().toLowerCase();
  return f ? A.registros.filter((r) => (r.email || "").includes(f) || (r.alvo || "").includes(f)) : A.registros;
}

function desenharRegistros() {
  const lista = filtrados();
  $("#adm-registros").innerHTML = lista.map((r) => `<tr class="ev-${esc(r.evento)}"><td>${quando(r.quando)}</td><td>${esc(r.email)}</td>
    <td>${esc(EVENTOS[r.evento] || r.evento)}${detalhe(r) ? `<small>${detalhe(r)}</small>` : ""}</td></tr>`).join("")
    || `<tr><td colspan="3" class="vazio">Nenhum registro${$("#adm-filtro").value ? " para este filtro" : ""}.</td></tr>`;
}

function csv() {
  const linhas = [["data_hora", "email", "evento", "alvo", "papel", "contrato", "veredito"]]
    .concat(filtrados().map((r) => [quando(r.quando), r.email, EVENTOS[r.evento] || r.evento, r.alvo || "", r.papel || "", r.contrato || "", r.veredito || ""]));
  const txt = "﻿" + linhas.map((l) => l.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(";")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([txt], { type: "text/csv;charset=utf-8" }));
  a.download = `registro-de-uso-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
