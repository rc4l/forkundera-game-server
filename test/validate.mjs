// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 rc4l

// [rc4l] The real publish.mjs, over ssh, on a machine that has never hosted anything. Only for the runner that server-publish-validation.yml sets up: it installs Docker, opens ports and starts servers.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { askServer } from '../publish/reach.mjs';

const SELF = fileURLToPath(import.meta.url), ROOT = path.join(path.dirname(SELF), '..');
const RELEASE = 'v0.3.2.LINKS.0', HOST = '10.66.6.1', REGISTRY = 'ghcr.io/rc4l/forkundera-server-registry:latest';

// [rc4l] What a player's computer sees of one port, run on the far side of the firewall.
if (process.argv[2] === 'look') {
  const at = process.argv[3], [host, port] = at.split(':');
  const answer = await askServer(at, { tries: 3 });
  const downloads = await new Promise((resolve) => { const s = net.connect({ host, port, timeout: 3000 }); for (const [on, open] of [['connect', true], ['error', false], ['timeout', false]]) s.once(on, () => { s.destroy(); resolve(open); }); });
  console.log(JSON.stringify({ answer: answer && answer.toString('hex'), downloads }));
  process.exit();
}

assert.equal(process.env.GITHUB_ACTIONS, 'true', 'this is only for the runner');
for (const name of ['registry', 'registrylist', 'crash']) assert.equal((await dns.lookup(`${name}.cantstopscrolling.net`)).address, '192.0.2.1', `${name} is the real one`);
for (const f of ['servers.yaml', '.env']) assert.ok(!fs.existsSync(path.join(ROOT, f)), `${f} is somebody's own`);

const sh = (...args) => execFileSync('sudo', args, { encoding: 'utf8', maxBuffer: 2 ** 26 });
const write = (name, text) => { const to = path.join(ROOT, name); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, text); };
const step = (text) => console.log(`\n=== ${text}`);
function publish(...args) {
  const { status, stdout, stderr } = spawnSync(process.execPath, ['publish.mjs', ...args], { cwd: ROOT, input: 'y\n', encoding: 'utf8', timeout: 6 * 60 * 1000 });
  console.log(`$ node publish.mjs ${args.join(' ')}\n${stdout}${stderr}`);
  assert.equal(status, 0);
  return stdout;
}

// [rc4l] Answers come packed; the table to unpack them is read from the engine's own source.
const source = await (await fetch(`https://raw.githubusercontent.com/rc4l/ForkUnderA/${RELEASE}/src/zandronum/src/huffman/huffman.cpp`)).text();
const table = /compatible_huffman_tree\[\] = \{([^}]+)\}/.exec(source)[1].match(/\d+/g).map(Number);
const branch = () => { const leaves = table.shift(); return [1, 2].map((side) => (leaves & side ? table.shift() : branch())); };
const tree = branch();
function unpack(data) {
  if (data[0] === 0xff) return data.subarray(1);
  const out = [], bits = (data.length - 1) * 8 - data[0];
  for (let i = 0, node = tree; i < bits; i++) {
    node = node[(data[1 + (i >> 3)] >> (i & 7)) & 1];
    if (typeof node === 'number') { out.push(node); node = tree; }
  }
  return Buffer.from(out);
}

// [rc4l] A server's name and level as a player sees them, '' when it doesn't answer, or null when it answers with something else (it only tells one address so much at a time).
function look(port) {
  const { answer, downloads } = JSON.parse(sh('ip', 'netns', 'exec', 'player', process.execPath, SELF, 'look', `${HOST}:${port}`));
  if (!answer) return { seen: '', downloads };
  const data = unpack(Buffer.from(answer, 'hex'));
  if (data.readUInt32LE(0) !== 5660023) return { seen: null, downloads };
  const [, name, level] = /^[^\0]*\0[^]{4}([^\0]*)\0([^\0]*)\0/.exec(data.toString('latin1', 8));
  return { seen: `${name} on ${level}`, downloads };
}
async function until(what, is) {
  const end = Date.now() + 90 * 1000;
  let last;
  do { last = is(); if (last === true) { console.log(`ok: ${what}`); return; } await pause(3000); } while (Date.now() < end);
  assert.fail(`${what}: ${JSON.stringify(last)}`);
}
const shows = (port, want) => until(`a player sees ${want} at ${port}`, () => { const l = look(port); return (l.seen === want && l.downloads) || l; });
const gone = (port) => { const l = look(port); assert.equal(l.seen, '', `${port} still answers`); console.log(`ok: nothing answers at ${port}`); };

const MINE = '[CI] Mine on MAP02', DUEL = '[CI] Duel 40 on ';
const top = `ssh_login: hoster@127.0.0.1\nrelease: ${RELEASE}\nrcon_password: madeup42\nbroadcast_name_prefix: [CI]\nserver_registry: 127.0.0.1\nexperiences:\n`;
write('.env', `SSH_KEY_FILE=${os.homedir()}/.ssh/hoster\n`);
write('servers.yaml', `${top}  mine:\n  duel40:\n`);
write('experiences/mine/addon.json', JSON.stringify({ name: 'Mine', iwad: 'freedoom2.wad', map: 'MAP02', files: [] }));
write('experiences/mine/server.cfg', 'addmap MAP02\n');

try {
  step('The first run installs Docker and starts one of our own and one that comes with this');
  const first = publish();
  assert.match(first, /mine +running\n/);
  assert.match(first, /duel40 +running on freedoom2\.wad, because there’s no doom2\.wad/);
  const address = /mine +connect ([\d.]+):10666/.exec(first)[1];
  assert.match(first, /No answer from:\n +mine +[\d.]+:10666\n +duel40 +[\d.]+:10667\n/, 'nobody can reach a runner from the internet');

  step('A player on the other side of the firewall sees both');
  await shows(10666, MINE);
  await until('a player sees Duel 40 at 10667', () => { const l = look(10667); return (l.seen?.startsWith(DUEL) && l.downloads) || l; });

  step('It’s the firewall that lets them in');
  sh('ufw', 'delete', 'allow', '10666/udp');
  gone(10666);
  sh('ufw', 'allow', '10666/udp');
  await shows(10666, MINE);

  step('A second run changes nothing, and is happy once its address answers');
  sh('ip', 'addr', 'add', `${address}/32`, 'dev', 'lo');
  const second = publish();
  assert.match(second, /mine +no change\n +duel40 +no change\n/);
  assert.doesNotMatch(second, /No answer/);

  step('The registry in servers.yaml lists both');
  sh('docker', 'run', '-d', '--name', 'registry', '--network', 'host', REGISTRY);
  await until('both are listed', () => { const log = spawnSync('sudo', ['docker', 'logs', 'registry'], { encoding: 'utf8' }).stdout; return [10666, 10667].every((p) => new RegExp(`Adding \\S+:${p} .*to the server list`).test(log)) || log.slice(-600); });

  step('Both come back when Docker does');
  sh('systemctl', 'restart', 'docker');
  await shows(10666, MINE);
  await until('a player sees Duel 40 at 10667', () => look(10667).seen?.startsWith(DUEL));

  step('One that’s stopped stays stopped, until the next run');
  assert.match(publish('stop', 'mine'), /mine +stopped\n/);
  gone(10666);
  sh('systemctl', 'restart', 'docker');
  await until('a player sees Duel 40 at 10667', () => look(10667).seen?.startsWith(DUEL));
  gone(10666);
  assert.match(publish(), /mine +stopped, will start again\n +duel40 +no change\n/);
  await shows(10666, MINE);

  step('Restarting one brings it back, and one taken out of the file is gone');
  assert.match(publish('restart', 'mine'), /mine +restarted\n/);
  await shows(10666, MINE);
  write('servers.yaml', `${top}  mine:\n`);
  assert.match(publish(), /duel40 +will be stopped\n[^]*duel40 +stopped\n/);
  gone(10667);
  console.log('\nPASS');
} catch (e) {
  spawnSync('sh', ['-c', 'sudo docker ps -a; for c in $(sudo docker ps -aq); do echo "--- $c"; sudo docker logs --tail 40 $c 2>&1; done; sudo ufw status'], { stdio: 'inherit' });
  throw e;
}
