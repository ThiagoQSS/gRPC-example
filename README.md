# Duelo de Tanks

Jogo multiplayer por turnos para demonstrar gRPC. Dois tanks, terreno destrutível,
vento e gravidade. O servidor guarda toda a verdade do jogo; os clientes só enviam
intenções e animam os resultados. Teste.

## Jogar

| Sistema | Como abrir |
|---|---|
| Windows | dois cliques em `jogar.bat` |
| macOS / Linux | `./jogar.sh` |
| Qualquer um | `npm install` e depois `npm start` |

Precisa do [Node.js](https://nodejs.org) 20.12 ou mais novo. Não há dependências nativas nem
`protoc`. Para jogar em uma máquina **sem** Node, gere um executável único com
`npm install && npm run build:exe` e copie só o arquivo de `dist/`. Ele vale para o
sistema em que foi gerado.

O jogo abre no navegador. Então:

1. Uma pessoa clica em **Criar partida**. O servidor sobe na máquina dela e a tela mostra um link.
2. A outra abre o link em qualquer navegador, escreve o nome e joga. **Não precisa instalar nada.**

As duas máquinas precisam estar na mesma rede. Quem cria a partida deve permitir o jogo no
firewall (porta TCP 4180 para o link, 50051 para o gRPC).

Quem também tem o programa pode usar o próprio cliente gRPC: basta digitar o endereço de quem
criou e clicar em **Entrar**. Para testar sozinho, abra o link em outra aba ou use
**Treinar contra um robô**.

### Controles

- **Mouse:** aponte, segure para carregar e solte para atirar. Botão direito ou Esc cancela.
- **Teclado:** setas miram (Shift para ajuste fino) e espaço carrega.

### Regras

- Quatro acertos destroem um tank. Conta também a explosão que encosta no casco, inclusive no seu.
- Segurar por 1,8 s dá a força máxima.
- O vento muda a cada rodada e é igual para os dois. A flâmula do tank e as partículas mostram a direção.
- Cada turno dura 30 s. Quem cair tem 30 s para voltar; recarregar a página retoma a partida.
- O pontilhado e a marca branca no medidor mostram o seu último tiro.
- A revanche troca de mapa (são três) e de quem começa.

## Onde está o gRPC

```
 máquina A                                         máquina B
┌───────────┐ WebSocket ┌─────────┐      gRPC     ┌──────────┐    gRPC    ┌─────────┐ WebSocket ┌───────────┐
│ navegador │◄─────────►│ cliente │◄─────────────►│ servidor │◄──────────►│ cliente │◄─────────►│ navegador │
│  (tela)   │ 127.0.0.1 │  Node   │  (HTTP/2)     │ (verdade)│            │  Node   │ 127.0.0.1 │  (tela)   │
└───────────┘           └─────────┘               └──────────┘            └─────────┘           └───────────┘
```

O servidor roda na máquina de quem criou a partida, mas mesmo esse jogador passa pelo gRPC.
O navegador é apenas a tela: navegadores não falam gRPC nativo, então quem fala é o
processo cliente local.

Quem entra pelo link usa o programa de quem criou a partida como ponte: o navegador remoto
fala WebSocket com ele, que abre uma sessão gRPC separada para o convidado.

```
 navegador do convidado ──WebSocket──► programa de quem criou ──gRPC──► servidor
```

A porta do link (4180) só permite jogar naquela partida. A interface completa continua
acessível apenas na própria máquina.

O contrato está em [`proto/tank_duel.proto`](proto/tank_duel.proto) e usa os quatro tipos de chamada:

| Tipo | RPC | Para quê |
|---|---|---|
| Unary | `Join`, `Fire`, `RequestRematch`, `Leave`, `GetServerInfo` | ações com resposta ou erro |
| Server streaming | `Subscribe` | o servidor publica estado, turnos e tiros |
| Client streaming | `StreamAim` | a mira ao vivo, repassada ao adversário |
| Bidirectional | `Pulse` | medir a latência |

Outros recursos demonstrados: token de sessão em *metadata*, códigos de status com
significado (`FAILED_PRECONDITION` fora da vez, `RESOURCE_EXHAUSTED` sala cheia,
`INVALID_ARGUMENT`, `UNAUTHENTICATED`), *deadlines*, *keepalive*, `oneof` e reconexão.

### Um tiro, passo a passo

1. O cliente chama `Fire(angle_deg, power)`.
2. O servidor confere a sessão, a vez e os valores, simula o voo, calcula o impacto, abre a cratera e desconta a vida.
3. `ShotResolved` vai aos dois com trajetória, trecho de terreno alterado e novo estado.
4. Cada cliente anima. O servidor espera o tempo de voo e então manda `TurnStarted`.

## Código

```
proto/            contrato
src/server/       regras: config, terrain, physics, match (sem gRPC) e server (gRPC ⇄ match)
src/client/       session (cliente gRPC), bridge (WebSocket local e link de convite), bot
src/shared/       carga do .proto e dos arquivos embutidos
public/           interface: Canvas 2D e Web Audio, sem bibliotecas
```

Para continuar o desenvolvimento, veja [arquitetura](docs/ARQUITETURA.md) e
[guia de desenvolvimento](docs/DESENVOLVIMENTO.md).

## Linha de comando

```
npm run server                    só o servidor
npm run bot -- 192.168.0.10       um robô entra na partida desse endereço
npm start -- --game-port 6000     outra porta gRPC
npm test                          testes automáticos
npm run test:e2e                  servidor e dois clientes em processos separados
```

## Limites

A comunicação não é criptografada e qualquer pessoa na rede pode entrar numa vaga livre.
É adequado para rede local; para expor na internet, troque as credenciais por TLS.
Cada servidor hospeda uma partida.
