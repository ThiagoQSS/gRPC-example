import test from 'node:test';
import assert from 'node:assert/strict';
import { lanAddresses } from '../src/client/network.js';

const v4 = (address, internal = false) => [{ family: 'IPv4', internal, address }];

test('convite mostra só endereços que outra máquina alcança', () => {
  assert.deepEqual(lanAddresses({
    lo: v4('127.0.0.1', true), 'vEthernet (WSL)': v4('172.22.128.1'), Bluetooth: v4('169.254.3.3'),
    Ethernet: v4('10.0.0.4'), 'Wi-Fi': v4('192.168.0.9'),
  }), ['192.168.0.9', '10.0.0.4']);
});

test('se só houver adaptador virtual, ele aparece', () => {
  assert.deepEqual(lanAddresses({ 'vEthernet (WSL)': v4('172.22.128.1') }), ['172.22.128.1']);
});
