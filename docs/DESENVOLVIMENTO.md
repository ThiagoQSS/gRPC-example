# Desenvolvimento

## Preparar um PC novo

```
git clone https://github.com/ThiagoQSS/gRPC-example.git
cd gRPC-example
npm install
npm test
npm start
```

O executável não está no repositório. Gere com `npm run build:exe`; ele serve só para o sistema
em que foi gerado (cerca de 87 MB, porque embute o Node).

## Receitas

**Equilíbrio do jogo.** `src/server/config.js`. O teste "em todos os mapas é possível acertar dos
dois lados, mesmo com vento máximo" avisa se uma mudança deixar um mapa injogável.

**Novo mapa.** Acrescente um item a `MAPS` em `src/server/terrain.js` (nome, tema, posição dos dois
tanks e função de altura). As bases são niveladas automaticamente. Se usar tema novo, crie-o em
`public/js/themes.js`. Os testes de terreno, física e robô passam a cobri-lo sozinhos.

**Novo campo ou evento.** Mude o `.proto`, produza-o em `match.js` e consuma-o em `game.js` (os
eventos ficam em `HANDLERS`, no fim do arquivo). Não há geração de código. Nunca reutilize números
de campo.

**Nova ação do jogador.** RPC no `.proto` → método em `match.js` → handler em `server.js` → método em
`session.js` → item em `actions` de `bridge.js` → `send()` no navegador. Decida se convidados podem usá-la.

**Novo efeito.** Uma receita em `effects.js` mais, se preciso, um tipo em `DRAW`.

## Testes

| Arquivo | Cobre |
|---|---|
| `terrain`, `physics` | funções puras e os três mapas |
| `match` | regras e tempos, com relógio simulado |
| `grpc` | servidor e `TankSession` por gRPC real em 127.0.0.1 |
| `bridge` | HTTP, WebSocket, permissões de dono e convidado |
| `bot`, `network` | pontaria e saída do robô; endereços do convite |
| `scripts/e2e.js` | processos separados, quedas abruptas, porta ocupada; aceita um executável como argumento |

A interface não tem teste automático: confira no navegador. O console expõe `window.tanks` (a
instância de `Game`). Para examinar um instante, congele com `tanks.update = () => {}` e volte com
`delete tanks.update`. Alterações em `public/` só pedem recarregar a página; em `src/` ou `proto/`,
reinicie o programa.

## Armadilhas já encontradas

- **protobufjs só aceita `Array` em campos `repeated`.** `Float32Array` falha ao serializar; converta
  na saída de `match.js`.
- **Não meça tempo por quadros.** Carga e voo usam o relógio real; senão um PC lento atira com força
  errada ou fica atrás do servidor.
- **`requestAnimationFrame` pode rodar a poucos quadros por segundo** em navegadores embutidos ou
  automatizados. Lentidão ali não é necessariamente do jogo: o desenho levou cerca de 4 ms por quadro em 1600 × 900.
- **Emendas no terreno.** O redesenho parcial em `ground.js` alinha o corte aos pixels; mantenha isso.
- **Exceções na ponte derrubam o servidor junto**, porque rodam no mesmo processo. Trate toda entrada
  vinda da rede, inclusive URLs malformadas.
- **Executável único:** `import.meta.url` não existe nele. Leia arquivos sempre por `readAsset`.
- **`build:exe` avisa "The signature seems corrupted!"** no Windows. É esperado: o Node copiado perde a assinatura.

## Decisões e motivos

| Decisão | Motivo |
|---|---|
| Node + navegador | roda em qualquer sistema sem dependência nativa |
| Ponte local em vez de gRPC-Web | gRPC-Web exige proxy e não tem streaming bidirecional |
| Trajetória enviada pronta, não quadro a quadro | animação lisa mesmo com rede ruim, e resultado idêntico nos dois |
| Vento por rodada | sem ele, bastaria repetir o tiro que acertou |
| Tanks não se movem | não foi pedido; simplifica a demonstração |
| Um servidor por partida | simplicidade; o programa sobe outro servidor se precisar |
| Robô de treino com `skill: 0.3` | com 0.6 ele quase não errava |

## Estado atual (23 de dezembro de 2026)

Completo e jogável: os dois modos de entrada, três mapas, revanche, reconexão, robô e executável.

**Não verificado:**

- partida entre dois computadores físicos (só processos separados no mesmo PC, pelo IP da rede);
- macOS e Linux, inclusive `jogar.sh` e o executável;
- efeitos sonoros, que ninguém ouviu ainda durante os testes;
- toque em celular real; com o aparelho em pé, os tanks ficam muito pequenos.

**Limites conhecidos:**

- sem TLS e sem senha: quem estiver na rede pode ocupar a vaga livre;
- não funciona pela internet. Exigiria hospedagem, HTTPS/WSS e revisão das checagens de `Host` e
  `Origin` da ponte, que hoje só aceitam IP, `localhost` e o nome da máquina.

**Ideias, nenhuma pedida ainda:** terreno aleatório (o pedido original dizia "pré-definido por
enquanto"), movimento dos tanks, tipos de munição, link também no comando `server`, integração
contínua no GitHub.
