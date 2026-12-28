// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 rc4l

import { test } from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { once } from 'node:events';
import { askServer } from '../publish/reach.mjs';

test('a server that answers is heard, even when the first packet is lost', async () => {
  const server = dgram.createSocket('udp4'), heard = [];
  server.on('message', (m, from) => { heard.push(m.toString('hex')); if (heard.length === 2) server.send('hello', from.port, from.address); });
  server.bind(0, '127.0.0.1');
  await once(server, 'listening');
  assert.equal(String(await askServer(`127.0.0.1:${server.address().port}`, { wait: 50 })), 'hello');
  assert.deepEqual(heard, Array(2).fill('ffc70000000900000000000000'));
  server.close();
});

test('one that never answers, isn’t there, or can’t be sent to is null', async () => {
  const quiet = dgram.createSocket('udp4').bind(0, '127.0.0.1');
  await once(quiet, 'listening');
  assert.equal(await askServer(`127.0.0.1:${quiet.address().port}`, { tries: 2, wait: 20 }), null);
  const at = `127.0.0.1:${quiet.address().port}`;
  quiet.close();
  assert.equal(await askServer(at, { tries: 3, wait: 20 }), null);
  assert.equal(await askServer('255.255.255.255:9', { tries: 2, wait: 20 }), null);
});
