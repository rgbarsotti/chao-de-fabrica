#!/usr/bin/env node
// gestao-memoria.mjs — gestão de trabalho pela memória livre, ligada SOZINHA quando uma janela orquestra outras.
// Origem: pedido do dono da fábrica (28/11/2026): o orquestrador olha a memória disponível e libera os
// fluxos de trabalho conforme cabem; deve perceber sozinho quando uma sessão orquestra as outras, a menos que
// o humano diga para parar ou que tem pressa.
//
// Eventos:
//  - PostToolUse (matcher SendMessage): registra o destinatário. Duas ou mais janelas diferentes em 3 h = esta sessão
//    ORQUESTRA. A partir daí, cada mensagem enviada traz de volta a leitura da memória livre; a regra inteira volta a
//    cada 2 h.
//  - UserPromptSubmit: SÓ a primeira linha da mensagem do humano. "parar gestão de memória" desliga até
//    "voltar gestão de memória"; "tenho pressa" desliga por 6 h. Texto com marca de sistema nunca desliga.
// Sem dependência de outro módulo; qualquer erro = sai calado com {} (não bloqueia nada: este gancho só informa).
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { homedir, freemem, totalmem } from "node:os";

const JANELA_MS = 3 * 3600 * 1000;
const REGRA_MS = 2 * 3600 * 1000;
const PRESSA_MS = 6 * 3600 * 1000;
const MIN_JANELAS = Number(process.env.GESTAO_MEMORIA_MUTACAO === "uma-janela" ? 1 : 2);
const PISO_GB = 1.5;

const dir = () => process.env.GESTAO_MEMORIA_DIR || join(process.env.FABRICA_ESTADO || join(homedir(), ".claude", "chao-de-fabrica", "estado"), "gestao_memoria");
const agora = () => Number(process.env.GESTAO_MEMORIA_AGORA || Date.now());

export function lerMemoria() {
  const p = process.env.GESTAO_MEMORIA_MEMINFO || "/proc/meminfo";
  try {
    const t = readFileSync(p, "utf8");
    const kb = (k) => Number((t.match(new RegExp(`^${k}:\\s+(\\d+)`, "m")) || [])[1]);
    const disp = kb("MemAvailable"), tot = kb("MemTotal");
    if (disp && tot) return { livreGB: disp / 1048576, totalGB: tot / 1048576 };
  } catch {}
  return { livreGB: freemem() / 1073741824, totalGB: totalmem() / 1073741824 };
}

const semAcento = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const MARCA_SISTEMA = /<(task-notification|cross-session-message|system-reminder|command-name)|\[Cross-session/i;

function carregar(sessao) {
  try { return JSON.parse(readFileSync(join(dir(), `${sessao}.json`), "utf8")); } catch { return { destinos: {} }; }
}
function salvar(sessao, st) {
  mkdirSync(dir(), { recursive: true });
  writeFileSync(join(dir(), `${sessao}.json`), JSON.stringify(st));
}

export function orquestrando(st, t = agora()) {
  return Object.values(st.destinos || {}).filter((ts) => t - ts <= JANELA_MS).length >= MIN_JANELAS;
}
export function desligada(st, t = agora()) {
  const d = st.desligado;
  if (!d) return false;
  if (d.ate == null) return true;
  return t < d.ate;
}

export const REGRA = (m) =>
  `[GESTÃO DE MEMÓRIA LIGADA] Esta janela está orquestrando outras (mensagens a 2+ janelas em 3 h), então a gestão de ` +
  `trabalho pela memória livre vale sozinha (regra da fábrica). Memória livre agora: ${m.livreGB.toFixed(1)} de ` +
  `${m.totalGB.toFixed(1)} GB. Como agir: (1) trabalho LEVE (escrever código, teste pequeno, leitura) corre em paralelo ` +
  `sem pedir vez; (2) trabalho PESADO (suíte completa, compilação, máquina virtual, carregar modelo, cópia grande) só ` +
  `com "sua vez" seu: pergunte à janela o pico de memória e a duração, e libere só se a memória livre menos o pico ` +
  `ficar acima de ${PISO_GB} GB; (3) dois pesados juntos só se a soma dos picos couber; senão fila, e avise a próxima ` +
  `janela quando a anterior acabar; (4) vez PARCIAL é válida (libera a parte leve, segura a pesada); (5) releia a ` +
  `memória antes de cada "sua vez" (free -m, coluna available) e registre no diário quem está com a vez. ` +
  `Desligar: o humano escreve "parar gestão de memória" ou "tenho pressa" (6 h).`;
export const LINHA = (m) => `[MEMÓRIA] livre ${m.livreGB.toFixed(1)} de ${m.totalGB.toFixed(1)} GB (gestão por memória ligada; pesado só com "sua vez" e piso de ${PISO_GB} GB depois do pico).`;

// Resposta a uma mensagem vai para o endereco "uds:<socket>", nao para o nome: traduz pelo registro de sessoes
// do Claude Code (~/.claude/sessions/<pid>.json: so as chaves messagingSocketPath e name sao lidas).
export function nomeDaJanela(para) {
  const m = para.match(/^uds:(.+)$/);
  if (!m) return para.replace(/\s*\[[^\]]*\]$/, "");
  const pasta = process.env.GESTAO_MEMORIA_SESSOES || join(homedir(), ".claude", "sessions");
  try {
    for (const f of readdirSync(pasta)) {
      if (!f.endsWith(".json")) continue;
      try {
        const o = JSON.parse(readFileSync(join(pasta, f), "utf8"));
        if (o.messagingSocketPath === m[1] && o.name) return String(o.name);
      } catch {}
    }
  } catch {}
  return para;
}

export function aoEnviar(e) {
  const sessao = e.session_id;
  const para = String(e.tool_input?.to || "").trim();
  if (!sessao || !para || para === "main" || /^a[0-9a-f]{8,}$/.test(para)) return {};
  const t = agora();
  const st = carregar(sessao);
  st.destinos = st.destinos || {};
  st.destinos[process.env.GESTAO_MEMORIA_MUTACAO === "sem-uds" ? para : nomeDaJanela(para)] = t;
  let saida = {};
  if (orquestrando(st, t) && !desligada(st, t)) {
    const m = lerMemoria();
    const regra = !st.regraEm || t - st.regraEm > REGRA_MS;
    if (regra) st.regraEm = t;
    saida = { hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: regra ? REGRA(m) : LINHA(m) } };
  }
  salvar(sessao, st);
  return saida;
}

export function aoPedir(e) {
  const sessao = e.session_id;
  const texto = String(e.prompt || "");
  if (!sessao || MARCA_SISTEMA.test(texto)) return {};
  const primeira = semAcento((texto.split("\n").find((l) => l.trim()) || "").trim());
  const t = agora();
  let msg = null;
  const st = carregar(sessao);
  if (/^(parar|pare|desligar|desligue)( a)? gestao de memoria\b/.test(primeira)) {
    st.desligado = { ate: null, motivo: "parar" }; msg = "Gestão de memória DESLIGADA nesta janela até \"voltar gestão de memória\".";
  } else if (/\btenho pressa\b/.test(primeira)) {
    st.desligado = { ate: t + PRESSA_MS, motivo: "pressa" }; msg = "Gestão de memória DESLIGADA por 6 h nesta janela (tenho pressa).";
  } else if (/^(voltar|volte|ligar|ligue)( a)? gestao de memoria\b/.test(primeira)) {
    delete st.desligado; delete st.regraEm; msg = "Gestão de memória RELIGADA nesta janela.";
  }
  if (!msg) return {};
  salvar(sessao, st);
  return { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: `[GESTÃO DE MEMÓRIA] ${msg}` } };
}

async function main() {
  let bruto = "";
  for await (const c of process.stdin) bruto += c;
  let e = {};
  try { e = JSON.parse(bruto || "{}"); } catch { process.stdout.write("{}"); return; }
  let out = {};
  try {
    if (e.hook_event_name === "UserPromptSubmit") out = aoPedir(e);
    else if (e.tool_name === "SendMessage") out = aoEnviar(e);
  } catch { out = {}; }
  process.stdout.write(JSON.stringify(out));
}

if (import.meta.url === `file://${process.argv[1]}`) main();
