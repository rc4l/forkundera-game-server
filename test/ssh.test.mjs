// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 rc4l

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Host } from '../publish/host.mjs';
import { onScreen } from './helpers.mjs';

// [rc4l] A host whose every ssh is one of these in turn: the pieces it prints, then its exit code or what went wrong.
class Said extends Host {
  constructor(...turns) { super('fua'); this.turns = turns; this.asked = []; }
  start(command, tty) {
    this.asked.push([command, tty]);
    const { prints = [], code = 0, error } = this.turns.shift();
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stdin: Object.assign(new EventEmitter(), { end() { this.emit('error', new Error('it hung up')); } }) });
    setImmediate(() => { for (const p of prints) child.stdout.emit('data', p); if (error) child.emit('error', error); else child.emit('close', code); });
    return child;
  }
}
const WORK = { starts: [], stops: [{ id: 'a', instance: 'a-10666' }], adminPassword: '' };

test('a computer without ssh is told so', async () => {
  const { PATH } = process.env, empty = fs.mkdtempSync(path.join(os.tmpdir(), 'fua-ssh-'));
  process.env.PATH = empty;
  try {
    await assert.rejects(new Host('fua').ssh('true'), /This needs ssh, which this computer doesn’t have/);
    await assert.rejects(new Host('fua', 'my.key').ssh('true', { tty: true }), /This needs ssh/);
  } finally { process.env.PATH = PATH; fs.rmSync(empty, { recursive: true }); }
  assert.deepEqual(new Host('fua', 'my.key').options.slice(2), ['-i', 'my.key', '-o', 'IdentitiesOnly=yes']);
});

test('a host that can’t be signed in to, or is lost on the way, is named', async () => {
  await assert.rejects(new Said({ code: 255 }).look(), /Couldn't sign in to fua\. Does "ssh fua" work\?/);
  await assert.rejects(new Said({ error: new Error('no room') }).look(), /no room/);
  await assert.rejects(new Said({ code: 255 }).change(WORK, {}), /Lost the connection to fua/);
});

test('a host that needs a password for root asks for it on the terminal', async (t) => {
  const host = new Said({ prints: ['@@password /home/me/.forkundera-publish.abc\n'] }, { prints: ['[sudo] password: ', '\n@@stop', 'ped a\npulling\n', '@@running b freedoom2.wad'] });
  const steps = [], notes = [], shown = onScreen(t);
  await host.change(WORK, { onStep: (...step) => steps.push(step), onNote: (line) => notes.push(line) });
  t.mock.restoreAll();
  assert.deepEqual(host.asked.map(([command, tty]) => [command, tty]), [['bash -s', false], ['sudo bash /home/me/.forkundera-publish.abc/run.sh; rm -rf /home/me/.forkundera-publish.abc', true]]);
  assert.deepEqual([shown, steps, notes], [['[sudo] password: '], [['stopped', 'a', ''], ['running', 'b', 'freedoom2.wad']], ['', 'pulling']]);
});
