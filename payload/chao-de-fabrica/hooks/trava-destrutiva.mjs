#!/usr/bin/env node
// Trava MECÂNICA contra limpeza em massa de contêineres (gancho PreToolUse do shell).
// Incidente que a criou: um agente, limpando o próprio teste, rodou `podman volume prune -f`, que apaga todo volume
// sem contêiner da CONTA, de todas as janelas. Regra: apagar contêiner, volume, imagem ou rede só pelo NOME do que
// você criou. Saída 2 cancela a chamada e devolve o motivo ao agente. Escape consciente: DONO-AUTORIZA-LIMPEZA no comando.
// Prove esta trava com o teste (binário falso), nunca rodando o comando de verdade "para ver se pega".
import { readFileSync, appendFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// Só a posição de SUBCOMANDO conta: `podman run img echo prune` passa.
const MOTOR = String.raw`(?:^|[\s|;&(\x60])(?:sudo\s+)?(?:podman|docker)\s+(?:-{1,2}[\w-]+(?:[ =][^\s-][^\s]*)?\s+)*`;
export const REGRAS = [
  [new RegExp(MOTOR + String.raw`(?:(?:volume|system|container|image|network|pod|builder)\s+)?prune\b`, "i"),
    "`prune` apaga o que está parado de TODAS as janelas, não só o seu"],
  [new RegExp(MOTOR + String.raw`system\s+reset\b`, "i"), "`system reset` apaga tudo da conta"],
  [new RegExp(MOTOR + String.raw`(?:(?:container|image|volume)\s+)?(?:rm|rmi)\b[^|;&]*\s(?:-a|--all)\b`, "i"),
    "`rm` com -a/--all apaga o de todas as janelas"],
];

export function avaliar(entrada) {
  const cmd = entrada?.tool_input?.command;
  if (typeof cmd !== "string" || !cmd.trim()) return null;
  if (cmd.includes("DONO-AUTORIZA-LIMPEZA")) return { escape: true };
  for (const [re, motivo] of REGRAS) if (re.test(cmd)) return { motivo };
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
  process.stderr.write(`BLOQUEADO PELA TRAVA DE LIMPEZA EM MASSA.

Motivo: ${r.motivo}.

Apague só pelo NOME do que você criou: podman rm <nome>, podman volume rm <nome>
(contêiner de teste com --rm, ou rm -v para levar o volume anônimo junto).
`);
  return 2;
}

if (process.argv[1] && /trava-destrutiva\.mjs$/.test(process.argv[1])) process.exitCode = main();
