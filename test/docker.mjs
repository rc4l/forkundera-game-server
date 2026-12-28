// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 rc4l

// [rc4l] The host's half with real docker and the real server image, as root on a machine to spare (.github/workflows/test.yml): an experience of one's own starts with its WAD fetched, is left alone, goes back when an update can't start, and is stopped. One's own IWAD is what it runs on once it's sent.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { imageOf } from '../publish/release.mjs';
import { listName, md5 } from '../publish/experience.mjs';
import { Here, publishTo, wad, want } from './helpers.mjs';

const RELEASE = 'v0.3.2.CROSSPLAY.2', DIR = '/opt/fua-docker-test', BOX = 'fua-mine-10666';
const WAD = wad(['TESTLUMP']);
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
const mine = (files) => want('mine', { release: RELEASE, mark: JSON.stringify(files), sends: { 'addon.json': JSON.stringify({ name: 'Mine', iwad: 'doom2.wad', files }), 'server.cfg': 'sv_hostname "Docker test"\naddmap map01\n' } });

fs.mkdirSync(DIR, { recursive: true });
const site = http.createServer((req, res) => { if (req.url === '/wads/mine.wad') res.end(WAD); else { res.statusCode = 404; res.end(); } });
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const files = `http://127.0.0.1:${site.address().port}/wads`;
const publish = (wanted) => publishTo(new Here(DIR, false), wanted, files, imageOf);
const good = mine([{ name: 'mine.wad', md5: md5(WAD) }]);
try {
  const first = await publish([good]);
  assert.deepEqual(first.happened, ['running mine freedoom2.wad'], first.notes);
  const log = execFileSync('sh', ['-c', `docker logs ${BOX} 2>&1`], { encoding: 'utf8' });
  assert.match(log, /-file \S+\/mine\.wad/);
  assert.match(log, new RegExp(`\\+sv_website ${files}`));
  assert.equal(fs.statSync(`${DIR}/root/instances/mine-10666/experience`).mode & 0o777, 0o700);
  const started = docker('inspect', '-f', '{{.State.StartedAt}}', BOX);

  assert.deepEqual((await publish([good])).plan, { mine: '' });
  assert.equal(docker('inspect', '-f', '{{.State.StartedAt}}', BOX), started);

  const bad = await publish([mine([{ name: 'nowhere.wad', md5: '0'.repeat(32) }])]);
  assert.deepEqual(bad.happened, ['kept mine']);
  assert.match(bad.notes, /no mirror had 'nowhere\.wad'/);
  assert.equal(docker('inspect', '-f', '{{.State.Running}}', BOX), 'true');
  assert.deepEqual((await publish([good])).plan, { mine: '' });

  // [rc4l] The image's own Freedoom stands in for a doom2.wad somebody owns.
  const data = execFileSync('docker', ['run', '--rm', '--entrypoint', 'sh', imageOf(RELEASE), '-c', 'cat /opt/forkundera/iwads/freedoom2.wad 2>/dev/null || cat /opt/forkundera/freedoom2.wad'], { maxBuffer: 2 ** 27 });
  const owned = await publish([{ ...good, mark: 'owned', name: listName('Mine', good.sends['server.cfg'], '[My Clan]', '(US East)'), registry: 'registry.example.com', game: { name: 'doom2.wad', data } }]);
  assert.deepEqual(owned.happened, ['running mine doom2.wad'], owned.notes);
  assert.match(execFileSync('sh', ['-c', `docker logs ${BOX} 2>&1`], { encoding: 'utf8' }), /\+sv_hostname \[My Clan\] Docker test \(US East\).* \+fua_serverregistry_host registry\.example\.com/);
  assert.match(docker('run', '--rm', '-v', 'forkundera-wads:/data', '--entrypoint', 'stat', imageOf(RELEASE), '-c', '%U %s', '/data/wads', '/data/wads/doom2.wad'), new RegExp(`^fua \\d+\nfua ${data.length}$`));

  const host = new Here(DIR, false), change = async (work) => { const said = []; await host.change({ starts: [], stops: [], rconPassword: '', ...work }, { onStep: (what) => said.push(what), onNote: () => {} }); return said; };
  const [record] = (await host.look()).records;
  assert.deepEqual(await change({ pauses: [record] }), ['stopped']);
  assert.equal(docker('inspect', '-f', '{{.State.Running}}', BOX), 'false');
  assert.equal((await host.look()).records[0].running, false);
  assert.deepEqual(await change({ restarts: [record] }), ['restarted']);
  assert.equal(docker('inspect', '-f', '{{.State.Running}}', BOX), 'true');
  // [rc4l] Somebody who signs in without being root can still see what's here.
  assert.match(execFileSync('sudo', ['-u', 'nobody', 'cat', `${DIR}/root/published/mine-10666`], { encoding: 'utf8' }), /"id":"mine"/);

  assert.deepEqual((await publish([])).happened, ['stopped mine']);
  assert.equal(docker('ps', '-aq', '--filter', `name=${BOX}`), '');
  console.log('PASS the host’s half with real docker');
} finally { site.close(); }
