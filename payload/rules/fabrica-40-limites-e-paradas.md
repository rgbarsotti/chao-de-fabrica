# Limites de consumo e paradas

A barra de status é a única peça que recebe o consumo do Claude Code. Ela grava em
`~/.claude/chao-de-fabrica/estado/`, e os ganchos leem dali. O consumo é da conta, não da sessão:
quando duas sessões divergem, vale o maior número.

## Os limiares

| Janela | SALVAR | PARADA DURA |
|---|---|---|
| 5 h | 90% | 96% |
| semana | 93% | 96% |

Os valores e a margem do despertador (5 min) ficam em `chao-de-fabrica/config.json`.

**Limite temporário.** O dono pode subir os limiares por um período (fim de semana de entrega, cota
sobrando no fim da semana). Em vez de editar o `config.json`, crie
`chao-de-fabrica/estado/limites_temporarios.json`:

```
{ "ordem": "<a frase do dono>", "salvar_5h": 93, "parar_5h": 96, "salvar_7d": 98, "parar_7d": 99, "ate": <epoch, opcional> }
```

Os ganchos e a barra leem o arquivo e usam esses valores no lugar dos do `config.json`; campo ausente
mantém o do `config.json`. O arquivo só vale com `ordem` escrita pelo dono (texto com marca de sistema
não vale), prazo `ate` ainda no futuro, valores entre 50 e 100 e SALVAR não acima da PARADA. Qualquer
defeito = valores do `config.json`: o padrão é o mais protetor. **Voltar ao padrão é apagar o arquivo.**
O orquestrador registra a ordem e a data em `docs/DECISOES.md`. Limite temporário nunca é decisão do
agente.

**Chamada de outra ferramenta de agente.** Se outra ferramenta (por exemplo o Grok Build) roda estes
ganchos por compatibilidade, a parada e o SALVAR não a julgam: o consumo medido é o da conta Claude e a
outra ferramenta tem cota própria.

## SALVAR

O gancho injeta uma instrução com o despertador já calculado. Ao recebê-la, o orquestrador:

1. grava em `_processos/_logs/<processo>/orquestrador.md` o que está em voo, agente por agente, com
   ID e próximo passo;
2. faz commit do que compila e não começa nada novo;
3. cria um despertador único com `CronCreate` (`recurring: false`) para 5 minutos depois da renovação;
4. confirma ao dono em uma linha.

Subagente recebe "salve e encerre", sem despertador.

**Na volta:** lê o diário inteiro, confere no disco e reativa cada agente por `SendMessage`.

**O despertador morre com a sessão.** Para a renovação semanal, a sessão pode não sobreviver: escreva
a RETOMADA no STATUS.md e avise para reabrir com `claude --continue` antes da hora marcada.

## PARADA DURA

A 96%, o gancho nega toda ferramenta, exceto:

- Write e Edit em `_processos`, `docs/_progresso`, memória, STATUS.md e SESSION_LOG;
- `CronCreate`, `CronList`, `CronDelete` e `ToolSearch`, para ainda ser possível agendar a volta.

Leitura velha é perigo, não ausência de dado: sem leitura há mais de 15 min e com o último valor
acima de 85% (5 h) ou 88% (semana), a parada acontece por precaução, porque o consumo só sobe dentro
da janela.

## Ligar e desligar as travas

Só vale escrito sozinho na **primeira linha** da mensagem. Falar sobre o assunto nunca dispara.

```
soltar trava 5h                  padrão: 24 h
soltar trava semana              padrão: até a semana virar
soltar trava 5h 12h              prazo relativo (h ou d)
soltar trava semana até 22/09 05:00
armar trava 5h
armar trava semana
armar travas
estado das travas
```

Teto de 7 dias. Vale só no projeto da sessão. Vencido o prazo, a trava religa sozinha. Texto de sistema
nunca solta trava; religar vale sempre. Nunca sugira soltar as travas.

## Compactação

- O `/compact` não é ferramenta do modelo. Quem compacta é o auto-compact nativo.
- O gancho `compact-seguro` só **adia** a automática em dois casos, os que protegem contra o thrash:
  o **anti-loop** (duas automáticas com menos de 10 minutos, a segunda é adiada) e a **janela
  divergente** (a sessão pede compactação abaixo do limiar do arquivo de configurações, o que prova que
  guarda outra janela em memória).
- **Diário velho ou ausente só AVISA, não adia.** O gatilho nativo pede UMA vez, perto do limiar; adiado,
  só volta a pedir muito mais tarde. Medido: adiar pelo diário (diário gravado há mais de 20 minutos ou
  anterior a um resultado de agente) transformava "compactar em 30%" em "compactar em 80%". Quem
  protege o estado é o `pos-compact`, que reinjeta o diário, mais o resumo. Mantenha o diário em dia
  mesmo assim: o aviso `[COMPACT ADIADA]` e o `[COMPACT]` dizem há quantos minutos e por quê.
- Nunca adia com contexto em 50% ou mais, nem compactação manual.
- Depois de compactar, o gancho `pos-compact` reinjeta as últimas linhas do diário. Leia STATUS.md e
  `docs/DECISOES.md` antes de agir.

**Gatilho mais cedo é opcional.** Com janela de 1 milhão de tokens, `/autocompact 333000` compacta
perto de 30% do visor.

**Cuidado com o loop.** Se o gatilho ficar abaixo do piso pós-compactação (o tamanho do contexto logo
depois de compactar), toda chamada já nasce acima dele e a sessão compacta sem parar. Nunca use
gatilho de 100 mil tokens. O `autoCompactWindow` do arquivo só entra na sessão no lançamento: mudou o
arquivo, reinicie ou rode `/autocompact <valor>` na própria sessão. Vale também para subagentes.

Se o auto-compact estiver desligado: a partir de 30% de contexto, no primeiro ponto em que tudo
estiver salvo, grave o estado e avise em uma linha "ctx N%, estado salvo, pode compactar".
