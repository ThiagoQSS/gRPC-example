import { EventEmitter } from 'node:events';
import grpc from '@grpc/grpc-js';
import { KEEPALIVE, TankDuel, TOKEN_HEADER } from '../shared/proto.js';

const DEFAULT_PORT = 50051;
const CALL_TIMEOUT_MS = 5000;
const RETRY_MS = 1000;
const GIVE_UP_MS = 40000;
const PULSE_MS = 2000;

/**
 * Sessão de um jogador num servidor remoto. Esconde os detalhes do gRPC
 * (streams, metadata, reconexão) atrás de métodos e eventos:
 *   'event' (ServerEvent) · 'ping' (ms) · 'status' ('online'|'reconnecting') · 'closed' (motivo)
 */
export class TankSession extends EventEmitter {
  constructor({ address, token, playerIndex }) {
    super();
    this.address = normalizeAddress(address);
    this.token = token;
    this.playerIndex = playerIndex;
    this.closed = false;
    this.client = connect(this.address);
    this.metadata = new grpc.Metadata();
    this.metadata.set(TOKEN_HEADER, token);
    this.lostAt = 0;
  }

  /** Ocupa uma vaga no servidor e devolve a sessão pronta para assinar. */
  static async join({ address, name }) {
    const target = normalizeAddress(address);
    const client = connect(target);
    try {
      const reply = await unary(client, 'join', { playerName: name });
      return new TankSession({ address: target, token: reply.sessionToken, playerIndex: reply.playerIndex });
    } finally {
      client.close();
    }
  }

  /** Abre o stream de eventos e o mantém aberto, reconectando se cair. */
  subscribe() {
    if (this.closed) return;
    const stream = this.client.subscribe({}, this.metadata);
    this.events = stream;
    let alive = false;
    stream.on('data', (event) => {
      if (!alive) {
        alive = true;
        this.lostAt = 0;
        this.emit('status', 'online');
        this.startPulse();
      }
      this.emit('event', event);
    });
    stream.on('error', (error) => this.handleLoss(error));
    stream.on('end', () => this.shutdown('A sessão foi encerrada.'));
  }

  handleLoss(error) {
    if (this.closed) return;
    this.stopStreams();
    const final = [grpc.status.UNAUTHENTICATED, grpc.status.ABORTED].includes(error.code);
    this.lostAt ||= Date.now();
    if (final) return this.shutdown(describe(error));
    if (Date.now() - this.lostAt > GIVE_UP_MS) return this.shutdown('O servidor não respondeu mais.');
    this.emit('status', 'reconnecting');
    this.retryTimer = setTimeout(() => this.subscribe(), RETRY_MS);
  }

  /** Envia a mira pelo client stream. Perder uma amostra não tem importância. */
  aim(input) {
    if (this.closed) return;
    if (!this.aimStream) {
      const stream = this.client.streamAim(this.metadata, () => {
        if (this.aimStream === stream) this.aimStream = null;
      });
      stream.on('error', () => {});
      this.aimStream = stream;
    }
    this.aimStream.write(input);
  }

  fire({ angleDeg, power }) {
    return unary(this.client, 'fire', { angleDeg, power }, this.metadata);
  }

  requestRematch() {
    return unary(this.client, 'requestRematch', {}, this.metadata);
  }

  /** Sai de propósito: o servidor libera a vaga sem esperar reconexão. */
  async leave() {
    try {
      await unary(this.client, 'leave', {}, this.metadata);
    } catch {
      // Se o servidor já sumiu, não há de onde sair.
    } finally {
      this.close();
    }
  }

  startPulse() {
    clearInterval(this.pulseTimer);
    const stream = this.client.pulse(this.metadata);
    this.pulse = stream;
    let rtt = 0;
    stream.on('data', (beat) => {
      rtt = performance.now() - beat.clientTimeMs;
      this.emit('ping', rtt);
    });
    stream.on('error', () => {});
    const beat = () => stream.write({ clientTimeMs: performance.now(), lastRttMs: rtt });
    beat();
    this.pulseTimer = setInterval(beat, PULSE_MS);
  }

  stopStreams() {
    clearInterval(this.pulseTimer);
    clearTimeout(this.retryTimer);
    this.pulse?.cancel();
    this.aimStream?.cancel();
    this.pulse = this.aimStream = null;
  }

  shutdown(reason) {
    if (this.closed) return;
    this.close();
    this.emit('closed', reason);
  }

  close() {
    this.closed = true;
    this.stopStreams();
    this.events?.cancel();
    this.client.close();
  }
}

function connect(address) {
  return new TankDuel(address, grpc.credentials.createInsecure(), {
    ...KEEPALIVE,
    'grpc.initial_reconnect_backoff_ms': 300,
    'grpc.max_reconnect_backoff_ms': 2000,
    // Não herda proxy do sistema: a partida é na rede local.
    'grpc.enable_http_proxy': 0,
    // Cada sessão tem a sua conexão, como teriam dois computadores.
    'grpc.use_local_subchannel_pool': 1,
  });
}

function unary(client, method, request, metadata = new grpc.Metadata()) {
  return new Promise((resolve, reject) => {
    client[method](request, metadata, { deadline: Date.now() + CALL_TIMEOUT_MS }, (error, reply) => {
      if (error) reject(Object.assign(new Error(describe(error)), { code: error.code }));
      else resolve(reply);
    });
  });
}

function describe(error) {
  switch (error.code) {
    case grpc.status.UNAVAILABLE:
    case grpc.status.DEADLINE_EXCEEDED:
      return 'Não foi possível falar com o servidor. Confira o endereço e o firewall.';
    case grpc.status.UNIMPLEMENTED:
      return 'O servidor usa uma versão diferente do jogo.';
    default:
      return error.details || 'Erro de comunicação com o servidor.';
  }
}

/** "192.168.0.5" → "192.168.0.5:50051"; aceita nomes, porta e IPv6. */
export function normalizeAddress(input) {
  const text = String(input ?? '').trim().replace(/^\w+:\/\//, '').replace(/\/+$/, '');
  const bareIpv6 = (text.match(/:/g)?.length ?? 0) > 1 && !text.startsWith('[');
  const [, host, port = DEFAULT_PORT] = (bareIpv6 ? [null, `[${text}]`] : text.match(/^(\[[^\]]+\]|[^:\s/]+)(?::(\d+))?$/)) ?? [];
  if (!host || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('Endereço inválido. Exemplo: 192.168.0.10:50051');
  }
  return `${host}:${port}`;
}
