// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 rc4l

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseServers, readSecrets, setUp, settle } from '../publish/config.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('a whole servers.yaml is read, each experience taking the top of the file where it says nothing itself', () => {
  const file = parseServers(`# servers.yaml
server: fua
site: https://Fua.example.com/   # mine
release: v0.3.4

experiences:
  rocketjump:
  rocketjump/sloth:
    name: "Sloth: slow # jumps"
  classicctf:
    players: 16
    port: 10700
  alloutwar:
    server: you@203.0.113.5
    release: v0.3.5.TEST.0
`);
  assert.equal(file.site, 'fua.example.com');
  assert.deepEqual(settle(file), [
    { id: 'rocketjump', entry: 'rocketjump', variant: '', server: 'fua', release: 'v0.3.4', name: '', players: '', port: 0 },
    { id: 'rocketjump/sloth', entry: 'rocketjump', variant: 'sloth', server: 'fua', release: 'v0.3.4', name: 'Sloth: slow # jumps', players: '', port: 0 },
    { id: 'classicctf', entry: 'classicctf', variant: '', server: 'fua', release: 'v0.3.4', name: '', players: '16', port: 10700 },
    { id: 'alloutwar', entry: 'alloutwar', variant: '', server: 'you@203.0.113.5', release: 'v0.3.5.TEST.0', name: '', players: '', port: 0 },
  ]);
});

test('a mistake names its line and what to do about it', () => {
  const says = (text, want) => assert.throws(() => settle(parseServers(text)), (e) => { assert.match(e.message, want); return true; });
  says('server fua', /line 1: This should look like "key: value"/);
  says('servr: fua', /line 1: "servr" isn't a setting for the whole file\. You can use server, site, release\./);
  says('server: -oProxyCommand=x', /line 1: "server" should be what you type after "ssh"/);
  says('server: a\nserver: b', /line 2: "server" is here twice/);
  says('experiences: classicctf', /line 1: Put each experience on a line of its own/);
  says('experiences:\n  - classicctf', /line 2: Leave out the dash: classicctf:/);
  says('experiences:\n  classicctf', /line 2: Put a colon after it: classicctf:/);
  says('experiences:\n\tclassicctf:', /line 2: Use spaces/);
  says('experiences:\n  My Game:', /line 2: This should look like/);
  says('experiences:\n  MyGame:', /line 2: "MyGame" isn't a name links can use/);
  says('experiences:\n  a:\n  a:', /line 3: a is here twice/);
  says('experiences:\n  a: 16', /line 2: Put settings for a on the lines under it/);
  says('experiences:\n  a:\n    playrs: 16', /line 3: "playrs" isn't a setting for a/);
  says('experiences:\n  a:\n    players: 99', /line 3: "players" should be a number from 1 to 64/);
  says('experiences:\n  a:\n    port: 60000', /line 3: "port" should be a number from 1024 to 55535/);
  says('experiences:\n    a:\n  b:', /line 3: This line doesn’t start at the same place/);
  says('server: a\n  site: b', /line 2: This line starts with spaces/);
  says('server: fua\nrelease: v1\nexperiences:', /nothing under "experiences:"/);
  says('release: v1\nexperiences:\n  a:', /Fill in "server"/);
  says('server: fua\nexperiences:\n  a:', /Fill in "release"/);
  says('server: fua\nrelease: v1\nexperiences:\n  a:\n    port: 10700\n  b:\n    port: 10700', /line 6: b and a can't share port 10700/);
});

test('.env can be left blank, and what is in it is checked', () => {
  const blank = readSecrets(fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8'));
  assert.deepEqual(blank, { cloudflareToken: '', sshKeyFile: '', adminPassword: '' });
  assert.deepEqual(readSecrets('CLOUDFLARE_API_TOKEN=abc\nSSH_KEY_FILE=~/.ssh/id\nADMIN_PASSWORD=hunter2'), { cloudflareToken: 'abc', sshKeyFile: `${os.homedir()}/.ssh/id`, adminPassword: 'hunter2' });
  assert.throws(() => readSecrets('ADMIN_PASSWORD="a b"'), /only have letters and numbers/);
  assert.throws(() => readSecrets('SSH_KEY_FILE="-----BEGIN OPENSSH PRIVATE KEY-----"'), /not the key itself/);
});

test('the first run makes both files from the templates and never writes over them', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fua-setup-'));
  for (const f of ['servers.example.yaml', '.env.example']) fs.copyFileSync(path.join(ROOT, f), path.join(dir, f));
  assert.deepEqual(setUp(dir), ['servers.yaml', '.env']);
  fs.writeFileSync(path.join(dir, 'servers.yaml'), 'mine');
  assert.deepEqual(setUp(dir), []);
  assert.equal(fs.readFileSync(path.join(dir, 'servers.yaml'), 'utf8'), 'mine');
  assert.ok(fs.statSync(path.join(dir, 'experiences')).isDirectory());
  fs.rmSync(dir, { recursive: true });
});

test('the template needs only a server filled in', () => {
  const text = fs.readFileSync(path.join(ROOT, 'servers.example.yaml'), 'utf8');
  assert.throws(() => settle(parseServers(text)), /Fill in "server"/);
  assert.deepEqual(settle(parseServers(text.replace('server:\n', 'server: fua\n'))).map((e) => [e.id, e.server]), [['classicctf', 'fua']]);
});
