#!/usr/bin/env node
// Trava MECÂNICA contra dois estragos que atingem as outras janelas (gancho PreToolUse do shell).
// 1. Limpeza em massa de contêineres. Incidente que a criou: um agente, limpando o próprio teste, rodou
//    `podman volume prune -f`, que apaga todo volume sem contêiner da CONTA, de todas as janelas. Regra: apagar
//    contêiner, volume, imagem ou rede só pelo NOME do que você criou.
// 2. Sinal em processo que segura a sessão. Incidente: um agente rodou `kill $PAI`, com PAI = pai de um processo
//    órfão; órfão é adotado pelo gerenciador de sessão do usuário, e a sessão inteira (terminais, agentes,
//    contêineres) caiu. Regra: mate o processo-alvo pelo PID dele, nunca o "pai".
// Saída 2 cancela a chamada e devolve o motivo ao agente. Escape consciente: DONO-AUTORIZA-LIMPEZA no comando.
// Limite declarado do item 2: o gancho vê o texto do comando, não o valor de uma variável. Pega PID literal,
// $PPID, substituição com ppid e nome de processo; `kill $PAI` com PAI definido em outro comando só é pego pela
// função de shell (trava-kill.sh, opcional, carregada por BASH_ENV).
// Prove estas travas com o teste (binário falso, PID falso), nunca rodando o comando de verdade "para ver se pega".
import { readFileSync, appendFileSync, mkdirSync } from "node:fs";
import { homedir, platform } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

// Só a posição de SUBCOMANDO conta: `podman run img echo prune` passa.
const MOTOR = String.raw`(?:^|[\s|;&(\x60])(?:sudo\s+)?(?:podman|docker)\s+(?:-{1,2}[\w-]+(?:[ =][^\s-][^\s]*)?\s+)*`;
export const REGRAS = [
  [new RegExp(MOTOR + String.raw`(?:(?:volume|system|container|image|network|pod|builder)\s+)?prune\b`, "i"),
    "`prune` apaga o que está parado de TODAS as janelas, não só o seu"],
  [new RegExp(MOTOR + String.raw`system\s+reset\b`, "i"), "`system reset` apaga tudo da conta"],
  [new RegExp(MOTOR + String.raw`(?:(?:container|image|volume)\s+)?(?:rm|rmi)\b[^|;&]*\s(?:-a|--all)\b`, "i"),
    "`rm` com -a/--all apaga o de todas as janelas"],
];

// Processos que seguram a sessão do usuário: sinal neles derruba tudo.
export const PROTEGIDOS = /^(systemd|init|launchd|dbus-broker\S*|dbus-daemon|sddm\S*|gdm\S*|lightdm|uwsm\S*|Hyprland|sway|Xorg|Xwayland|gnome-shell|kwin\S*|plasmashell)$/i;

function commDoPid(pid) {
  if (platform() === "win32") return "";
  const r = spawnSync("ps", ["-o", "comm=", "-p", String(pid)], { encoding: "utf8", timeout: 2000 });
  return r.status === 0 ? String(r.stdout).trim() : "";
}

/** Procura `kill`/`pkill`/`killall` no comando e devolve o motivo do bloqueio, ou null. `comm` resolve PID em nome. */
export function sinalProibido(cmd, comm = commDoPid) {
  for (const seg of cmd.split(/[;&|\n]+/)) {
    const t = seg.trim().split(/\s+/).filter(Boolean);
    while (t.length && /^(sudo|command|builtin|exec|-[\w-]+)$/.test(t[0]) && t[0] !== "kill") t.shift();
    const i = t.findIndex((x) => /^(kill|pkill|killall)$/.test(x));
    if (i !== 0) continue;
    const modo = t[0];
    let args = t.slice(1);
    if (modo === "kill" && args.length && /^-(\d+|[A-Za-z0-9]+|s|n)$/.test(args[0])) args = args.slice(args[0] === "-s" || args[0] === "-n" ? 2 : 1);
    for (const a of args) {
      if (modo !== "kill") {
        if (PROTEGIDOS.test(a)) return `\`${modo} ${a}\` derruba a sessão inteira (processo que segura os terminais e os agentes)`;
        continue;
      }
      if (/^\$\{?PPID\}?$/.test(a) || /ppid/i.test(a)) return "sinal no PAI de um processo: se o processo for órfão, o pai é o gerenciador da sessão e cai tudo. Mate o alvo pelo PID dele";
      if (/^(0|1|-1)$/.test(a)) return `\`kill ${a}\` atinge o init ou todos os processos do usuário`;
      if (/^\d+$/.test(a)) {
        const c = comm(a);
        if (c && PROTEGIDOS.test(c)) return `o PID ${a} é '${c}', que segura a sessão (cairia tudo). Mate o processo-alvo pelo PID dele`;
      }
    }
  }
  return null;
}

export function avaliar(entrada, comm = commDoPid) {
  const cmd = entrada?.tool_input?.command;
  if (typeof cmd !== "string" || !cmd.trim()) return null;
  if (cmd.includes("DONO-AUTORIZA-LIMPEZA")) return { escape: true };
  for (const [re, motivo] of REGRAS) if (re.test(cmd)) return { motivo };
  const m = sinalProibido(cmd, comm);
  if (m) return { motivo: m };
  return null;
}

function registrar(texto) {
  try {
    const dir = process.env.FABRICA_ESTADO || join(homedir(), ".claude", "chao-de-fabrica", "estado");
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, "trava-destrutiva.log"), `${new Date().toISOString()}\t${texto}\n`, "utf8");
  } catch { /* log nunca derruba a trava */ }
}

function main() {
  let entrada;
  try { entrada = JSON.parse(readFileSync(0, "utf8") || "{}"); } catch { return 0; }
  const r = avaliar(entrada);
  if (!r) return 0;
  if (r.escape) { registrar("ESCAPE-USADO"); return 0; }
  registrar(`BLOQUEADO\t${r.motivo}`);
  process.stderr.write(`BLOQUEADO PELA TRAVA DESTRUTIVA.

Motivo: ${r.motivo}.

Limpeza: apague só pelo NOME do que você criou: podman rm <nome>, podman volume rm <nome>
(contêiner de teste com --rm, ou rm -v para levar o volume anônimo junto).
Sinal: mate o processo-alvo pelo PID dele, nunca o pai nem o gerenciador da sessão.
`);
  return 2;
}

if (process.argv[1] && /trava-destrutiva\.mjs$/.test(process.argv[1])) process.exitCode = main();
