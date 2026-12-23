import grpc from '@grpc/grpc-js';
import { KEEPALIVE, TankDuel, TOKEN_HEADER } from '../shared/proto.js';
import { RULES, VERSION } from './config.js';
import { GameError, Match } from './match.js';

/**
 * Sobe o servidor autoritativo. Esta camada só traduz gRPC ⇄ Match:
 * autenticação por metadata, streams e códigos de status.
 */
export async function startServer({ port, host = '0.0.0.0', random, log = () => {} }) {
  /** @type {Map<string, {call: object, seq: number}>} assinante atual de cada token */
  const subscribers = new Map();

  const send = (token, event) => {
    const sub = subscribers.get(token);
    if (sub) sub.call.write({ seq: ++sub.seq, ...event });
  };

  const match = new Match({
    random,
    onEvent(event) {
      for (const player of match.players) {
        if (!player) continue;
        send(player.token, event.state ? { state: match.snapshot(player.playerIndex) } : event);
      }
      report(event, match, log);
    },
  });

  const server = new grpc.Server({
    ...KEEPALIVE,
    'grpc.max_receive_message_length': 16 * 1024, // ninguém precisa mandar mais que isso
  });

  server.addService(TankDuel.service, {
    getServerInfo: unary(() => ({
      version: VERSION,
      players: match.players.filter(Boolean).length,
      maxPlayers: RULES.maxPlayers,
      phase: match.phase,
    })),

    join: unary((call) => {
      const session = match.join(call.request.playerName);
      log(`${match.players[session.playerIndex].name} entrou (${call.getPeer()})`);
      return session;
    }),

    subscribe(call) {
      const token = tokenOf(call);
      let player;
      try {
        player = match.authenticate(token);
      } catch (error) {
        call.emit('error', toStatus(error));
        return;
      }
      // Só uma assinatura por sessão: a mais nova vence.
      const previous = subscribers.get(token);
      const current = { call, seq: 0 };
      subscribers.set(token, current);
      previous?.call.emit('error', {
        code: grpc.status.ABORTED,
        details: 'Esta sessão foi aberta em outra janela.',
      });

      call.on('cancelled', () => {
        if (subscribers.get(token) !== current) return;
        subscribers.delete(token);
        match.disconnect(token);
      });
      call.on('error', () => {});

      send(token, { state: match.snapshot(player.playerIndex) });
      match.connect(token);
    },

    streamAim(call, callback) {
      const token = tokenOf(call);
      let accepted = 0;
      let done = false;
      const finish = (error, value) => {
        if (done) return;
        done = true;
        callback(error, value);
      };
      call.on('data', (input) => {
        if (done) return;
        try {
          if (match.aim(token, input)) accepted++;
        } catch (error) {
          finish(toStatus(error));
        }
      });
      call.on('end', () => finish(null, { accepted }));
      call.on('error', () => { done = true; });
    },

    fire: unary((call) => match.fire(tokenOf(call), call.request)),

    pulse(call) {
      try {
        match.authenticate(tokenOf(call));
      } catch (error) {
        call.emit('error', toStatus(error));
        return;
      }
      call.on('data', (beat) => call.write(beat));
      call.on('end', () => call.end());
      call.on('error', () => {});
    },

    requestRematch: unary((call) => {
      match.requestRematch(tokenOf(call));
      return {};
    }),

    leave: unary((call) => {
      const token = tokenOf(call);
      match.leave(token);
      const sub = subscribers.get(token);
      subscribers.delete(token);
      sub?.call.end();
      return {};
    }),
  });

  const boundPort = await new Promise((resolve, reject) => {
    server.bindAsync(`${host}:${port}`, grpc.ServerCredentials.createInsecure(),
      (error, actual) => (error ? reject(error) : resolve(actual)));
  });

  return {
    port: boundPort,
    match,
    async close() {
      match.dispose();
      subscribers.clear();
      server.forceShutdown();
    },
  };
}

const tokenOf = (call) => call.metadata.get(TOKEN_HEADER)[0];

/** Adapta uma função síncrona a um handler unary, convertendo erros em status. */
const unary = (handler) => (call, callback) => {
  try {
    callback(null, handler(call));
  } catch (error) {
    callback(toStatus(error));
  }
};

function toStatus(error) {
  if (error instanceof GameError) return { code: grpc.status[error.code], details: error.message };
  console.error(error);
  return { code: grpc.status.INTERNAL, details: 'Erro interno do servidor.' };
}

function report(event, match, log) {
  const name = (i) => match.players[i]?.name ?? `Jogador ${i + 1}`;
  if (event.shot) {
    const hits = event.shot.damaged.map((i) => `${name(i)} (${match.players[i].hp} de vida)`);
    log(`${name(event.shot.playerIndex)} atirou: ${hits.length ? `acertou ${hits.join(' e ')}` : 'errou'}`);
  } else if (event.over) {
    log(event.over.draw ? 'Empate' : `Vitória de ${name(event.over.winnerIndex)}`);
  } else if (event.presence) {
    log(`${name(event.presence.playerIndex)} ${event.presence.connected ? 'conectou' : 'perdeu a conexão'}`);
  }
}
