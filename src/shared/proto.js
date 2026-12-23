import grpc from '@grpc/grpc-js';
import protoLoader from '@grpc/proto-loader';
import protobuf from 'protobufjs';
import { readAsset } from './assets.js';

// O .proto é interpretado em tempo de execução: não há passo de geração de
// código nem necessidade de instalar o protoc.
const { root } = protobuf.parse(readAsset('proto/tank_duel.proto').toString('utf8'));
const definition = protoLoader.fromJSON(root.toJSON(), {
  longs: Number,
  enums: String,
  defaults: true,
  oneofs: true,
});

/** Construtor do cliente gRPC; `TankDuel.service` é a definição do serviço. */
export const { TankDuel } = grpc.loadPackageDefinition(definition).tankduel.v1;

export const TOKEN_HEADER = 'session-token';

/** Detecta em segundos um cabo puxado ou Wi-Fi que caiu. */
export const KEEPALIVE = {
  'grpc.keepalive_time_ms': 8000,
  'grpc.keepalive_timeout_ms': 4000,
  'grpc.keepalive_permit_without_calls': 1,
};
