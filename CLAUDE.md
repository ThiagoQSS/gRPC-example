# Duelo de Tanks

Jogo de tanks por turnos, dois jogadores, feito para demonstrar gRPC. Node.js puro (ESM, sem
TypeScript e sem etapa de build) e interface em Canvas 2D no navegador.

Leia antes de mudar algo grande:

- [docs/ARQUITETURA.md](docs/ARQUITETURA.md): processos, protocolo, fluxo de um tiro, módulos.
- [docs/DESENVOLVIMENTO.md](docs/DESENVOLVIMENTO.md): receitas, testes, armadilhas, decisões, estado atual.
- [README.md](README.md): como jogar (voltado a quem joga).

## Comandos

```
npm install            primeira vez em cada PC (node_modules e dist não vão para o git)
npm start              abre o jogo (interface em 127.0.0.1:4170)
npm test               testes automáticos (segundos)
npm run test:e2e       servidor e dois clientes em processos separados (menos de 45 s)
npm run build:exe      gera dist/duelo-de-tanks[.exe] para o sistema atual
```

Exige Node 20.12 ou mais novo.

## Regras que não podem ser quebradas

1. **O servidor é a única verdade.** Física, colisão, dano, terreno e vez são decididos em
   `src/server/`. O cliente envia intenções e anima resultados; nunca calcula um resultado.
2. **`match.js` não conhece gRPC.** Ele recebe chamadas de método e publica por `onEvent`.
   Tradução para gRPC fica só em `server.js`.
3. **As duas formas de entrar continuam existindo:** link no navegador (sem instalar) e programa
   próprio com cliente gRPC. O usuário pediu explicitamente para manter ambas.
4. **A porta do convidado é restrita.** Quem chega pelo link só joga naquela partida: não cria
   partidas e o endereço que enviar é ignorado. A porta do dono só escuta em 127.0.0.1.
5. **Nada de dependência nativa nem de `protoc`.** O jogo tem de rodar com `npm install` em
   qualquer sistema. O `.proto` é lido em tempo de execução.
6. **Visual de formas geométricas simples**, sem imagens nem arquivos de áudio.

## Convenções

- Interface, comentários, documentação e mensagens de erro em português; identificadores em inglês.
- Mudança em regra do jogo ou protocolo começa por um teste que falha.
- Constantes de jogo só em `src/server/config.js`; o cliente as recebe em `MatchState.world`.
- Coordenadas do mundo têm y para **cima**. No Canvas, desenhe com `-y`.
