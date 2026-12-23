# Arquitetura

## Processos

Um único programa (`src/main.js`) faz três papéis, conforme o argumento: jogo completo (sem
argumento), `server` (só o servidor) e `bot` (só um robô).

```
PC de quem cria                                          Outro PC
┌──────────────────────────────────────────────┐
│ navegador ──WS──► ponte :4170 (só 127.0.0.1)  │
│                     │ gRPC                    │   A) com o programa
│                     ▼                         │      navegador ─WS─► ponte local
│               servidor gRPC :50051 ◄──────────┼───────────────gRPC──────┘
│                     ▲                         │
│                     │ gRPC                    │   B) só com o link
│               ponte de convidado :4180 ◄──────┼──────WS────── navegador
└──────────────────────────────────────────────┘
```

O navegador não fala gRPC nativo, por isso existe a **ponte** (`src/client/bridge.js`): um
processo Node que fala WebSocket com a tela e gRPC com o servidor. Cada aba é uma sessão gRPC
independente, com canal próprio. No caso B, a ponte é a de quem criou a partida.

| Porta | Quem escuta | Alcance | Opção |
|---|---|---|---|
| 4170 | interface do dono | só 127.0.0.1 | `--port` |
| 4180 | link de convite, uma por partida criada | rede local | sem opção na linha de comando |
| 50051 | servidor gRPC | rede local | `--game-port` |

Se a porta estiver ocupada, o programa tenta as seguintes (`firstFreePort`). O comando `server` é
a exceção: falha com uma mensagem clara. A porta 4180 só abre ao clicar em **Criar partida**;
o treino contra robô não a abre. O comando `server` também não oferece link.

## Módulos

```
proto/tank_duel.proto   contrato gRPC, comentado
src/main.js             linha de comando
src/shared/proto.js     lê o .proto e monta o serviço; keepalive; nome do metadata
src/shared/assets.js    lê arquivos do disco ou de dentro do executável único
src/server/config.js    todas as constantes do jogo
src/server/terrain.js   mapa de alturas, crateras e os três mapas
src/server/physics.js   apoio do tank, voo da bala, colisão, alcance da explosão (funções puras)
src/server/match.js     máquina de estados, sessões, turnos, revanche (sem gRPC)
src/server/server.js    gRPC ⇄ Match: autenticação, streams, códigos de status
src/client/session.js   TankSession: cliente gRPC de um jogador, com reconexão
src/client/bridge.js    HTTP + WebSocket para o navegador; dono e convidado
src/client/bot.js       robô; é um cliente gRPC comum
src/client/network.js   endereços da rede, abrir navegador, achar porta livre
public/js/main.js       telas, HUD e WebSocket do navegador
public/js/game.js       laço, fila de eventos, entrada do jogador, animação do tiro
public/js/ground.js     terreno low-poly
public/js/sky.js        céu, montanhas, nuvens, aurora e clima
public/js/tank.js       desenho do tank
public/js/effects.js    partículas e tremor
public/js/audio.js      sons sintetizados
public/js/themes.js     paleta e clima de cada mapa
```

## Máquina de estados

```
WAITING ──dois conectados──► AIMING ──Fire──► RESOLVING ──► AIMING (outro jogador)
                               │  ▲               │
                               └──┘ tempo         └─ alguém sem vida ─► FINISHED
                                    esgotado
FINISHED ──dois votos──► AIMING, no mapa seguinte e com o outro começando
Sair, ou não reconectar em 30 s, durante o jogo ──► FINISHED com forfeit
```

- `Join` ocupa a vaga; a partida só começa quando os dois tiverem chamado `Subscribe`.
- Quem entra depois de um abandono inicia uma partida nova sem precisar de votos (`newcomer`).
- O vento é sorteado a cada rodada (dois turnos), para ser igual para os dois.

## Protocolo

Toda chamada, menos `GetServerInfo` e `Join`, leva o token no metadata `session-token`.

| RPC | Tipo | Detalhe |
|---|---|---|
| `GetServerInfo` | unary | público |
| `Join` | unary | devolve token e índice (0 = esquerda, 1 = direita) |
| `Subscribe` | server streaming | o primeiro evento é sempre `MatchState` completo |
| `StreamAim` | client streaming | mira ao vivo; amostras inválidas são ignoradas sem erro |
| `Fire` | unary | valida sessão, vez, ângulo e força |
| `Pulse` | bidirecional | eco para medir a latência |
| `RequestRematch`, `Leave` | unary | |

| Status | Quando |
|---|---|
| `UNAUTHENTICATED` | token inválido ou vaga já liberada |
| `RESOURCE_EXHAUSTED` | já há dois jogadores |
| `FAILED_PRECONDITION` | fora da vez, ou ação que não cabe na fase atual |
| `INVALID_ARGUMENT` | ângulo ou força fora da faixa, ou NaN |
| `ABORTED` | a mesma sessão foi assinada em outro lugar; a assinatura nova vence |

**Reconexão** é chamar `Subscribe` de novo com o mesmo token. `TankSession` faz isso sozinha;
`UNAUTHENTICATED` e `ABORTED` são definitivos. No navegador, o token fica no `sessionStorage`,
então recarregar a aba retoma a partida, e abas diferentes são jogadores diferentes.

### Um tiro

1. A aba manda `fire` pela ponte, que chama `Fire(angle_deg, power)`.
2. `Match.fire` valida, simula o voo inteiro de uma vez, abre a cratera, desconta vida e
   reposiciona os tanks. O estado do servidor já é o final nesse instante.
3. `ShotResolved` leva a trajetória amostrada, o trecho de terreno alterado e os tanks resultantes.
4. O servidor espera `flight_ms + settleMs` antes de mandar `TurnStarted` ou `MatchOver`.
5. O navegador anima e só então aplica terreno e dano. Eventos que chegam durante a animação
   aguardam numa fila (`Game.drain`); se envelhecerem, como numa aba em segundo plano, a animação é pulada.

## Mensagens entre navegador e ponte (JSON por WebSocket, `/ws`)

- **Para a ponte:** `host` {name, bot}, `join` {name, address}, `resume` {address, token, playerIndex},
  `aim` {angleDeg, charge, charging}, `fire` {angleDeg, power}, `rematch`, `leave`.
- **Para o navegador:** `hello` {role: `owner`|`guest`}, `session`, `event` {event: ServerEvent},
  `ping`, `status`, `closed`, `left`, `error` {action, message}.

Convidados não têm `host`, e o `address` que enviarem é ignorado.

**Segurança.** As duas portas conferem `Host` e `Origin`, contra DNS rebinding e páginas de outros
sites. O caminho dos arquivos segue uma lista restrita de caracteres. Não há criptografia: é para
rede local.

## Física, em resumo

- Mundo de 1600 × 900; terreno com uma altura a cada 2 unidades, portanto sem cavernas nem saliências.
- A cratera remove, em cada coluna, a parte do círculo que a atravessa; terra acima desaba.
- Voo com passo fixo de 1/240 s. A bala explode ao tocar terreno ou tank; além de 300 unidades
  da borda lateral, some sem explodir.
- Dano: 1 de vida se a explosão chegar a 24 unidades do casco, inclusive o do atirador.
