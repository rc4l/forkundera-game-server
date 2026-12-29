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
ssh_login: fua
site: https://Fua.example.com/   # mine
release: v0.3.4
rcon_password: hunter2

experiences:
  rocketjump:
  rocketjump/sloth:
    port:
  classicctf:
    port: "10700"   # quoted
  alloutwar:
    ssh_login: you@203.0.113.5
    release: v0.3.5.TEST.0
    rcon_password: rocket42
`);
  assert.deepEqual([file.site, file.rcon_password], ['fua.example.com', 'hunter2']);
  assert.deepEqual(settle(file), [
    { id: 'rocketjump', entry: 'rocketjump', variant: '', server: 'fua', release: 'v0.3.4', rconPassword: 'hunter2', port: 0 },
    { id: 'rocketjump/sloth', entry: 'rocketjump', variant: 'sloth', server: 'fua', release: 'v0.3.4', rconPassword: 'hunter2', port: 0 },
    { id: 'classicctf', entry: 'classicctf', variant: '', server: 'fua', release: 'v0.3.4', rconPassword: 'hunter2', port: 10700 },
    { id: 'alloutwar', entry: 'alloutwar', variant: '', server: 'you@203.0.113.5', release: 'v0.3.5.TEST.0', rconPassword: 'rocket42', port: 0 },
  ]);
});

test('a mistake names its line and what to do about it', () => {
  const says = (text, want) => assert.throws(() => settle(parseServers(text)), (e) => { assert.match(e.message, want); return true; });
  says('ssh_login fua', /line 1: This should look like "key: value"/);
  says('server: fua', /line 1: "server" isn't a setting for the whole file\. You can use ssh_login, site, release, rcon_password, broadcast_name_prefix, broadcast_name_suffix, server_registry\./);
  says('ssh_login: -oProxyCommand=x', /line 1: "ssh_login" should be what you type after "ssh"/);
  says('ssh_login: a\nssh_login: b', /line 2: "ssh_login" is here twice/);
  says('rcon_password: "a b"', /line 1: "rcon_password" should be only letters and numbers/);
  says('broadcast_name_prefix: -=FUA=-', /line 1: "broadcast_name_prefix" should be text like \[My Clan\], without ", \\ or \$, that doesn’t start with \+ or -/);
  says('broadcast_name_suffix: $5', /line 1: "broadcast_name_suffix" should be text like \(US East\), without/);
  says('server_registry: https://registry.example.com', /line 1: "server_registry" should be a server registry’s address, like registry\.example\.com/);
  says('experiences: classicctf', /line 1: Put each experience on a line of its own/);
  says('experiences:\n  - classicctf', /line 2: Leave out the dash: classicctf:/);
  says('experiences:\n  classicctf', /line 2: Put a colon after it: classicctf:/);
  says('experiences:\n\tclassicctf:', /line 2: Use spaces/);
  says('experiences:\n  My Game:', /line 2: This should look like/);
  says('experiences:\n  MyGame:', /line 2: "MyGame" isn't a name links can use/);
  says('experiences:\n  a:\n  a:', /line 3: a is here twice/);
  says('experiences:\n  a: 16', /line 2: Put settings for a on the lines under it/);
  says('experiences:\n  a:\n    players: 16', /line 3: "players" isn't a setting for a\. You can use ssh_login, release, rcon_password, port\./);
  says('experiences:\n  a:\n    port: 60000', /line 3: "port" should be a number from 1024 to 55535/);
  says('experiences:\n    a:\n  b:', /line 3: This line doesn’t start at the same place/);
  says('ssh_login: a\n  site: b', /line 2: This line starts with spaces/);
  says('ssh_login: fua\nrelease: v1\nexperiences:', /nothing under "experiences:"/);
  says('release: v1\nexperiences:\n  a:', /Fill in "ssh_login"/);
  says('ssh_login: fua\nexperiences:\n  a:', /Fill in "release"/);
  says('ssh_login: fua\nrelease: v1\nexperiences:\n  a:\n    port: 10700\n  b:\n    port: 10700', /line 6: b and a can't share port 10700/);
});

test('the text around every name is read as it’s written, quoted or not', () => {
  const { broadcast_name_prefix: before, broadcast_name_suffix: after } = parseServers('broadcast_name_prefix: [My Clan] # mine\nbroadcast_name_suffix: " - #1 "');
  assert.deepEqual([before, after], ['[My Clan]', '- #1']);
});

test('.env can be left blank, and what is in it is checked', () => {
  const blank = readSecrets(fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8'));
  assert.deepEqual(blank, { cloudflareToken: '', sshKeyFile: '' });
  assert.deepEqual(readSecrets('CLOUDFLARE_API_TOKEN=abc\nSSH_KEY_FILE=~/.ssh/id'), { cloudflareToken: 'abc', sshKeyFile: `${os.homedir()}/.ssh/id` });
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

test('the template needs only a hosting machine filled in', () => {
  const text = fs.readFileSync(path.join(ROOT, 'servers.example.yaml'), 'utf8');
  assert.throws(() => settle(parseServers(text)), /Fill in "ssh_login"/);
  assert.deepEqual(settle(parseServers(text.replace('ssh_login:\n', 'ssh_login: fua\n'))).map((e) => [e.id, e.server]), [['classicctf', 'fua']]);
});
