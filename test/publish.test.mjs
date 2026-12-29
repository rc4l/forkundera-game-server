// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 rc4l

import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { main, pageData, start } from '../publish.mjs';
import { Mistake } from '../publish/config.mjs';
import { MAX_WAD, md5, readList } from '../publish/experience.mjs';
import { onScreen, wad } from './helpers.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const INDEX = '<!doctype html><html><head><title>ForkUnderA</title></head><body><script src="fua.js"></script></body></html>';
const LEVEL = wad(['MAP01', 'THINGS']);
const FREE = wad(['A']), FREE_SUM = crypto.createHash('sha256').update(FREE).digest('hex');
const INI = '[LastRun]\nVersion-fua=3\n[Doom.Player]\nname=Zo\xeb "\\"\n[Doom.Bindings]\nw=+forward\ne=kick\n';

let root, world;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'fua-publish-'));
  for (const f of ['servers.example.yaml', '.env.example']) fs.copyFileSync(path.join(REPO, f), path.join(root, f));
  for (const id of ['ctf', 'one', 'two', 'three', 'stock', 'mega']) {
    write(`experiences/${id}/addon.json`, JSON.stringify({ name: 'Classic CTF', iwad: id === 'mega' ? 'megagame.wad' : 'doom2.wad', files: id === 'stock' ? [] : [{ name: 'CTF.wad', md5: md5(LEVEL) }] }));
    write(`experiences/${id}/server.cfg`, '');
  }
  // [rc4l] The outside: WADs online by name, the sites that are up, each deploy's pages, each host's servers, and what each was started with.
  world = { online: {}, up: new Set(), deploys: [], hosts: {}, started: [], breaks: '', loads: 'freedoom2.wad', said: '', answer: 'y', asked: 0 };
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const write = (name, text) => { const to = path.join(root, name); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, text); };
const servers = (text) => write('servers.yaml', text);
const pages = (deploy) => Object.fromEntries(Object.entries(deploy).map(([id, html]) => [id, { release: /base href="\/page\/([^/]+)\//.exec(html)[1], ...JSON.parse(/id="experience">(.*?)<\/script>/.exec(html)[1]) }]));

function outside() {
  return {
    say: (text = '') => { world.said += `${text}\n`; },
    ask: async () => { world.asked++; return world.answer; },
    askServer: async (at) => (world.closed === at ? null : Buffer.from('hello')),
    releases: {
      checkServer: async (release) => { if (release === 'v0') throw new Mistake('v0 has no server'); },
      imageOf: (r) => `img:${r}`,
      getPage: async (release, dir) => { if (release === 'v0') throw new Mistake('v0 is too old'); fs.mkdirSync(path.join(dir, 'data'), { recursive: true }); fs.writeFileSync(path.join(dir, 'index.html'), INDEX); fs.writeFileSync(path.join(dir, 'data/freedoom2.wad.gz'), ''); if (release !== 'v1') fs.writeFileSync(path.join(dir, 'ini.js'), ''); },
      getLists: async () => ({ free: readList(`freedoom2.wad | - | a\nmegagame.wad | ${FREE_SUM} | b`), paid: readList('doom2.wad | - | c'), mirrors: ['https://mirror'] }),
      download: async (f, mirrors) => { world.mirrors = mirrors; return world.lost ? null : LEVEL; },
    },
    cloudflare: {
      Cloudflare: class {
        async begin() { world.begun = true; }
        async deploy({ site }) {
          const dir = path.join(root, '.publish/site/play'), out = {};
          for (const f of fs.readdirSync(dir, { recursive: true })) if (f.endsWith('.html')) out[f.replaceAll('\\', '/').slice(0, -5)] = fs.readFileSync(path.join(dir, f), 'utf8');
          world.deploys.push(out);
          world.up.add(`https://${site}`);
        }
        async upload(name, file) { world.online[name.toLowerCase()] = md5(fs.readFileSync(path.join(root, '.publish', file))); }
      },
      isFree: async () => false,
      onlineMd5: async (address, name) => (world.up.has(address) && world.online[name.toLowerCase()]) || '',
      untilOnline: async () => {},
    },
    ServerHost: class {
      constructor(name) { this.name = name; world.hosts[name] ??= { machine: name, records: [] }; }
      async look() { const h = world.hosts[this.name]; if (h.down) throw new Error('no answer'); return { machine: h.machine, ip: h.ip ?? '203.0.113.5', ports: new Set(h.records.map((r) => r.port)), records: h.records.map((r) => ({ running: true, ...r })) }; }
      async change({ starts, stops, pauses = [], restarts = [] }, { onStep, onNote }) {
        const h = world.hosts[this.name];
        for (const s of starts) {
          world.started.push([s.id, s.name, s.files, s.rconPassword, ...(s.registry ? [s.registry] : [])]);
          world.game = s.game;
          if (world.silent) { onNote('it went quiet'); return; }
          onStep('starting', s.id, '');
          if (world.breaks === s.id) { onNote('it broke'); onStep(s.old ? 'kept' : 'failed', s.id, ''); return; }
          h.records = [...h.records.filter((r) => r.id !== s.id), { instance: s.instance, ...JSON.parse(JSON.stringify(s.record)), loaded: world.loads }];
          onStep('running', s.id, world.loads);
        }
        for (const s of [...pauses, ...restarts]) {
          if (world.breaks === s.id) { onNote('it broke'); onStep('failed', s.id, ''); continue; }
          h.records.find((r) => r.id === s.id).running = restarts.includes(s);
          onStep(restarts.includes(s) ? 'restarted' : 'stopped', s.id, '');
        }
        for (const s of stops) { h.records = h.records.filter((r) => r.id !== s.id); onStep('stopped', s.id, ''); }
      }
    },
  };
}
const publish = async (more) => { world.said = ''; world.deploys = []; world.started = []; world.asked = 0; return main(root, { ...outside(), ...more }); };

test('the first run makes the files and stops', async () => {
  assert.ok(await publish());
  assert.equal(world.said, 'Made servers.yaml and .env. Fill in servers.yaml, then run this again.\n');
  assert.ok(!world.begun);
});

test('experiences go online, a second run changes nothing, and a new release moves them all', async () => {
  servers('ssh_login: fua\nsite: games.example.com\nrelease: v1\nexperiences:\n  ctf:\n  mine:\n');
  write('experiences/mine/addon.json', JSON.stringify({ name: 'My Own', iwad: 'doom2.wad', files: [{ name: 'Mine.wad' }] }));
  write('experiences/mine/server.cfg', 'sv_rconpassword secret\n');
  write('experiences/mine/wads/Mine.wad', wad(['MAP01', 'THINGS', 'LINEDEFS']));
  write('experiences/mine/wads/other.wad', LEVEL);
  assert.ok(await publish());
  assert.match(world.said, /mine: other\.wad isn't in addon\.json, so it won't load/);
  assert.match(world.said, /ctf {4}new\n {2}mine {3}new\n/);
  assert.match(world.said, /https:\/\/games\.example\.com\/play\/ctf\nhttps:\/\/games\.example\.com\/play\/mine\n$/);
  assert.deepEqual(Object.keys(world.online), ['ctf.wad', 'mine.wad']);
  assert.equal(world.deploys.length, 1);
  assert.deepEqual(pages(world.deploys[0]).mine, { release: 'v1', name: 'My Own', connect: '203.0.113.5:10667', iwad: 'doom2.wad', freedoom: true, files: [{ name: 'Mine.wad', url: '/wads/mine.wad', size: 60 }] });
  assert.ok(!JSON.stringify(world.deploys).includes('secret'), 'server.cfg stays off the site');

  assert.ok(await publish());
  assert.match(world.said, /ctf {4}no change\n {2}mine {3}no change/);
  assert.equal(world.asked, 0);

  servers('ssh_login: fua\nsite: games.example.com\nrelease: v2\nexperiences:\n  ctf:\n  mine:\n');
  assert.ok(await publish());
  assert.match(world.said, /ctf {4}v1 → v2\n {2}mine {3}v1 → v2\n\nUpdating disconnects anyone playing/);
  assert.deepEqual(Object.values(pages(world.deploys.at(-1))).map((p) => p.release), ['v2', 'v2']);
});

test('saying no changes nothing', async () => {
  servers('ssh_login: fua\nsite: games.example.com\nrelease: v1\nexperiences:\n  ctf:\n');
  world.answer = 'n';
  assert.ok(await publish());
  assert.match(world.said, /Nothing was changed/);
  assert.ok(!world.begun);
});

test('one that does not start keeps its old page, and so does every one after it, on any host', async () => {
  const at = (release) => servers(`ssh_login: a\nsite: games.example.com\nrelease: ${release}\nexperiences:\n  one:\n  two:\n  three:\n    ssh_login: b\n`);
  at('v1');
  await publish();
  at('v2');
  world.breaks = 'two';
  assert.equal(await publish(), false);
  assert.match(world.said, /one {5}running on .*\n {2}two {5}didn’t start, so it’s back as it was\n\nit broke/);
  const shown = pages(world.deploys.at(-1));
  assert.deepEqual([shown.one.release, shown.two.release, shown.three.release], ['v2', 'v1', 'v1']);
  world.breaks = '';
  assert.ok(await publish());
  assert.match(world.said, /one {5}no change\n {2}two {5}v1 → v2\n {2}three {3}v1 → v2/);
});

test('a new one that does not start gets no link', async () => {
  servers('ssh_login: a\nsite: games.example.com\nrelease: v1\nexperiences:\n  one:\n  two:\n');
  world.breaks = 'two';
  assert.equal(await publish(), false);
  assert.deepEqual(Object.keys(pages(world.deploys.at(-1))), ['one']);
  assert.doesNotMatch(world.said, /play\/two/);
});

test('one on the game’s own levels uses the game its server really started on', async () => {
  servers('ssh_login: a\nsite: games.example.com\nrelease: v1\nexperiences:\n  stock:\n');
  await publish();
  assert.deepEqual([world.deploys.length, pages(world.deploys[1]).stock.iwad, pages(world.deploys[1]).stock.freedoom], [2, 'freedoom2.wad', true]);
  const record = { page: { name: 'a', files: [], iwad: 'doom2.wad', ownLevels: true, connect: 'x' } };
  assert.deepEqual(pageData(record, 'doom2.wad'), { name: 'a', connect: 'x', iwad: 'doom2.wad', freedoom: false, files: [] });
});

test('one taken out of the file is stopped, on a host that is gone from the file too', async () => {
  servers('ssh_login: a\nsite: games.example.com\nrelease: v1\nexperiences:\n  one:\n  two:\n    ssh_login: b\n');
  await publish();
  servers('ssh_login: a\nsite: games.example.com\nrelease: v1\nexperiences:\n  one:\n');
  world.hosts.b.down = true;
  await publish();
  assert.match(world.said, /Couldn't look for old servers on b: no answer/);
  world.hosts.b.down = false;
  await publish();
  assert.match(world.said, /two {3}will be stopped/);
  assert.deepEqual(world.hosts.b.records, []);
  await publish();
  assert.doesNotMatch(world.said, /two/);
});

test('one host under two names is one host', async () => {
  servers('ssh_login: a\nsite: games.example.com\nrelease: v1\nexperiences:\n  one:\n');
  await publish();
  world.hosts['me@203.0.113.5'] = world.hosts.a;
  servers('ssh_login: me@203.0.113.5\nsite: games.example.com\nrelease: v1\nexperiences:\n  one:\n');
  await publish();
  assert.match(world.said, /one {3}no change/);
  assert.equal(world.hosts.a.records.length, 1);
});

test('what can’t go online is refused before anything is touched', async () => {
  const refuses = async (want) => { await assert.rejects(publish(), want); assert.ok(!world.begun); };
  servers('ssh_login: a\nsite: games.example.com\nrelease: v0\nexperiences:\n  ctf:\n');
  await refuses(/v0 is too old/);
  servers('ssh_login: a\nsite: games.example.com\nrelease: v1\nexperiences:\n  mega:\n');
  await refuses(/mega: Links to v1 can't load megagame\.wad\. Use a newer release\./);
  servers('ssh_login: a\nsite: games.example.com\nrelease: v2\nexperiences:\n  mega:\n');
  await refuses(/mega: Put megagame\.wad in the iwads folder\./);
  write('iwads/megagame.wad', LEVEL);
  await refuses(/mega: The megagame\.wad in the iwads folder isn't a version v2 knows is free\./);
  servers('ssh_login: a\nsite: games.example.com\nrelease: v1\nexperiences:\n  nope:\n');
  await refuses(/There's no experiences\/nope folder\./);
  servers('ssh_login: a\nsite: games.example.com\nrelease: v1\nexperiences:\n  mine:\n');
  fs.mkdirSync(path.join(root, 'experiences/mine'), { recursive: true });
  await refuses(/needs an addon\.json that says what to load, like this/);
  write('experiences/mine/addon.json', '{"iwad":"doom2.wad","files":[{"name":"mine.wad"}]}');
  await refuses(/Put mine\.wad in experiences\/mine\/wads/);
  write('experiences/mine/wads/mine.wad', wad(['X'], 'IWAD'));
  await refuses(/mine\.wad is a game people have to buy/);
  write('experiences/mine/wads/mine.wad', LEVEL);
  await refuses(/needs a server\.cfg/);
  write('experiences/mine/addon.json', '{"files":[]}');
  await refuses(/mine: addon\.json needs an "iwad", like "doom2\.wad"/);
  write('experiences/mine/addon.json', '{"iwad":"doom2.wad","files":[{"name":"mine.wad"}]}');
  fs.truncateSync(path.join(root, 'experiences/mine/wads/mine.wad'), MAX_WAD + 1);
  await refuses(/mine: mine\.wad is over 315 MB/);
  write('.env', 'SSH_KEY_FILE=nowhere.key');
  await refuses(/\.env: There's no key file at nowhere\.key/);
});

test('a free game the page doesn’t carry goes online with the WADs, and its link loads it', async () => {
  servers('ssh_login: a\nsite: games.example.com\nrelease: v2\nexperiences:\n  mega:\n');
  write('iwads/MEGAGAME.WAD', FREE);
  world.loads = 'megagame.wad';
  assert.ok(await publish());
  assert.equal(world.online['megagame.wad'], md5(FREE));
  assert.equal(world.game.name, 'megagame.wad');
  const { iwad, files } = pages(world.deploys.at(-1)).mega;
  assert.deepEqual([iwad, files[0], files.length], ['megagame.wad', { name: 'megagame.wad', url: '/wads/megagame.wad', size: FREE.length }, 2]);
  await publish();
  assert.match(world.said, /mega {3}no change\n/);
});

test('a link starts players on the ini its experience names, and a changed one updates its server', async () => {
  const addon = (more) => write('experiences/ctf/addon.json', JSON.stringify({ name: 'Classic CTF', iwad: 'doom2.wad', ini: 'player.ini', files: [], ...more })), at = (release) => servers(`ssh_login: a\nsite: games.example.com\nrelease: ${release}\nexperiences:\n  ctf:\n`);
  addon();
  at('v2');
  await assert.rejects(publish(), /experiences\/ctf needs the player\.ini that its addon\.json asks for\./);
  fs.writeFileSync(path.join(root, 'experiences/ctf/player.ini'), INI, 'latin1');
  at('v1');
  await assert.rejects(publish(), /ctf: Links to v1 can't start players on an ini\. Use a newer release\./);
  assert.ok(!world.begun);
  at('v2');
  await publish();
  assert.deepEqual(pages(world.deploys.at(-1)).ctf.ini, { id: 'ctf/player.ini', text: INI });
  await publish();
  assert.match(world.said, /ctf {3}no change\n/);
  assert.deepEqual(pages(world.deploys.at(-1)).ctf.ini.text, INI);
  fs.writeFileSync(path.join(root, 'experiences/ctf/player.ini'), INI.replace('kick', 'jump'), 'latin1');
  await publish();
  assert.match(world.said, /ctf {3}settings changed\n/);
  addon({ variants: [{ id: 'hard', ini: 'hard.ini' }] });
  write('experiences/ctf/hard.ini', '[Doom.Player]\nname=Hard\n');
  servers('ssh_login: a\nsite: games.example.com\nrelease: v2\nexperiences:\n  ctf/hard:\n');
  await publish();
  assert.equal(pages(world.deploys.at(-1))['ctf/hard'].ini.id, 'ctf/hard.ini');
});

test('two different WADs can’t have one name', async () => {
  servers('ssh_login: a\nsite: games.example.com\nrelease: v1\nexperiences:\n  mine:\n  yours:\n');
  for (const [id, data] of [['mine', LEVEL], ['yours', wad(['MAP02', 'THINGS'])]]) {
    write(`experiences/${id}/addon.json`, '{"iwad":"doom2.wad","files":[{"name":"map.wad"}]}');
    write(`experiences/${id}/server.cfg`, '');
    write(`experiences/${id}/wads/map.wad`, data);
  }
  await assert.rejects(publish(), /yours and mine each have a different map\.wad\. Rename one of them/);
});

test('one of the person’s own can have several ways to play, and no WADs', async () => {
  servers('ssh_login: a\nsite: games.example.com\nrelease: v1\nexperiences:\n  mine:\n');
  write('.env', `SSH_KEY_FILE=${path.join(root, '.env').replaceAll('\\', '/')}`);
  write('experiences/mine/addon.json', '{"iwad":"doom2.wad","variants":[{"id":"plain"},{"id":"big","files":[{"name":"big.wad"}]}]}');
  write('experiences/mine/server.cfg', '');
  assert.ok(await publish());
  assert.deepEqual(pages(world.deploys[0]).mine.files, []);
});

test('a host in the file has to answer and have an address', async () => {
  servers('ssh_login: a\nsite: games.example.com\nrelease: v1\nexperiences:\n  one:\n');
  world.hosts.a = { machine: 'a', records: [], down: true };
  await assert.rejects(publish(), /no answer/);
  world.hosts.a = { machine: 'a', records: [], ip: '' };
  await assert.rejects(publish(), /Couldn't find a's address on the internet/);
});

test('a host that stops talking is an error, with what it said last', async () => {
  servers('ssh_login: a\nsite: games.example.com\nrelease: v1\nexperiences:\n  one:\n');
  world.silent = true;
  await assert.rejects(publish(), /Couldn't change a\.\nit went quiet/);
});

test('a WAD already online is not sent again, and a different one there is not written over', async () => {
  servers('ssh_login: a\nsite: games.example.com\nrelease: v1\nexperiences:\n  ctf:\n');
  world.online['ctf.wad'] = 'something else';
  await assert.rejects(publish(), /CTF\.wad has changed/);
  world.online['ctf.wad'] = md5(LEVEL);
  fs.rmSync(path.join(root, '.publish/state.json'));
  assert.ok(await publish());
  assert.doesNotMatch(world.said, /Uploading/);
  fs.rmSync(path.join(root, '.publish/wads'), { recursive: true });
  assert.ok(await publish());
  assert.deepEqual(world.mirrors, ['https://games.example.com/wads', 'https://mirror'], 'our own copy is asked for first');
  servers('ssh_login: a\nsite: new.example.com\nrelease: v1\nexperiences:\n  ctf:\n');
  assert.ok(await publish());
  assert.match(world.said, /https:\/\/new\.example\.com\/play\/ctf\n$/);
  assert.doesNotMatch(world.said, /Uploading/);
});

test('a password of its own changes that server alone', async () => {
  const top = 'ssh_login: a\nrelease: v1\nrcon_password: hunter2\nexperiences:\n  one:\n  ctf:\n';
  servers(top);
  await publish();
  servers(`${top}    rcon_password: rocket42\n`);
  await publish();
  assert.match(world.said, /one {3}no change\n {2}ctf {3}settings changed/);
  assert.deepEqual(world.started.map(([id, , , password]) => [id, password]), [['ctf', 'rocket42']]);
  assert.ok(!JSON.stringify(world.hosts).includes('rocket42'));
});

test('new settings keep the release, and a release nothing uses is cleared away', async () => {
  servers('ssh_login: a\nsite: games.example.com\nrelease: v1\nexperiences:\n  one:\n');
  await publish();
  servers('ssh_login: a\nsite: games.example.com\nrelease: v1\nrcon_password: hunter2\nexperiences:\n  one:\n');
  await publish();
  assert.match(world.said, /one {3}settings changed/);
  assert.deepEqual(world.started, [['one', 'Classic CTF', 'https://games.example.com/wads', 'hunter2']]);
  servers('ssh_login: a\nsite: games.example.com\nrelease: v2\nexperiences:\n  one:\n');
  await publish();
  await publish();
  assert.deepEqual(fs.readdirSync(path.join(root, '.publish/site/page')), ['v2']);
});

test('without a stand-in it talks to the person at the terminal', async (t) => {
  const printed = [];
  t.mock.method(console, 'log', (text) => printed.push(text));
  assert.ok(await main(root));
  assert.match(printed[0], /^Made servers\.yaml and \.env/);
  servers('ssh_login: a\nsite: games.example.com\nrelease: v1\nexperiences:\n  one:\n');
  t.mock.getter(process, 'stdin', () => Readable.from(['n\n']));
  const shown = onScreen(t);
  await publish({ ask: undefined });
  t.mock.restoreAll();
  assert.deepEqual(shown, ['Go ahead? (y/n) ']);
  assert.match(world.said, /Nothing was changed/);
});

test('it runs when it is the script that was started, and says so when it fails', async (t) => {
  const script = path.join(REPO, 'publish.mjs'), ran = [], printed = [], before = process.exitCode;
  const starts = async (file, ends) => { process.exitCode = undefined; await start(file, async (dir) => { ran.push(dir); return ends(); }); const { exitCode } = process; process.exitCode = before; return exitCode; };
  t.mock.method(console, 'error', (text) => printed.push(text));
  assert.deepEqual([await starts(undefined, () => true), await starts('other.mjs', () => true), ran], [undefined, undefined, []]);
  assert.equal(await starts(script, () => true), undefined);
  assert.equal(await starts(script, () => false), 1);
  assert.equal(await starts(script, () => { throw new Mistake('Fill in "ssh_login"'); }), 1);
  assert.deepEqual([ran.length, path.relative(ran[0], REPO), printed], [3, '', ['\nFill in "ssh_login"']]);
  let told;
  await start(script, async (dir, what) => { told = what; return true; }, ['stop', 'ctf', 'one']);
  assert.deepEqual(told, { command: 'stop', names: ['ctf', 'one'] });

  for (const f of ['publish.mjs', 'publish']) fs.cpSync(path.join(REPO, f), path.join(root, f), { recursive: true });
  const { status, stdout } = spawnSync(process.execPath, ['publish.mjs'], { cwd: root, encoding: 'utf8' });
  assert.deepEqual([status, stdout], [0, 'Made servers.yaml and .env. Fill in servers.yaml, then run this again.\n']);
});

test('a prefix and suffix go on every server’s name, and changing one restarts them', async () => {
  const top = 'ssh_login: a\nrelease: v1\n', list = 'experiences:\n  ctf:\n  one:\n', names = () => world.started.splice(0).map(([id, name]) => [id, name]);
  write('experiences/one/server.cfg', 'sv_hostname "Fridays"\n');
  servers(top + list);
  await publish();
  assert.deepEqual(names(), [['ctf', 'Classic CTF'], ['one', '']]);
  servers(`${top}broadcast_name_prefix: [My Clan]\nbroadcast_name_suffix: (US East)\n${list}`);
  await publish();
  assert.deepEqual(names(), [['ctf', '[My Clan] Classic CTF (US East)'], ['one', '[My Clan] Fridays (US East)']]);
  await publish();
  assert.deepEqual(names(), []);
  servers(`${top}broadcast_name_prefix:\nbroadcast_name_suffix:\n${list}`);
  await publish();
  assert.deepEqual(names(), [['ctf', 'Classic CTF'], ['one', '']]);
});

test('a server registry in the file is used, and without one it’s left to the engine', async () => {
  const text = (registry) => servers(`ssh_login: a\nrelease: v1\nserver_registry: ${registry}\nexperiences:\n  ctf:\n`), asked = () => world.started.splice(0).map((s) => s[4]);
  for (const [registry, want] of [['', [undefined]], ['registry.example.com:15300', ['registry.example.com:15300']], ['registry.example.com:15300', []], ['', [undefined]]]) {
    text(registry);
    await publish();
    assert.deepEqual(asked(), want);
  }
});

test('a server that can’t be reached from here is named, even when nothing changed', async () => {
  servers('ssh_login: a\nrelease: v1\nexperiences:\n  ctf:\n  one:\n');
  assert.ok(await publish());
  assert.doesNotMatch(world.said, /No answer/);
  world.closed = '203.0.113.5:10667';
  assert.ok(await publish(), 'it only warns');
  assert.match(world.said, /one {3}no change\n[^]*\n\nNo answer from:\n {2}one {3}203\.0\.113\.5:10667\nPlayers may not be able to join, so check that the ports the README lists are open\./);
});

test('stop stops the servers until the next run, and restart restarts them', async () => {
  servers('ssh_login: a\nrelease: v1\nexperiences:\n  ctf:\n  one:\n    ssh_login: b\n  two:\n    port: 10700\n');
  assert.ok(await publish({ command: 'stop' }));
  assert.match(world.said, /^No game servers are running\.\n$/);
  await publish();
  assert.ok(await publish({ command: 'stop' }));
  assert.equal(world.said, '\n  ctf   will be stopped\n  two   will be stopped\n  one   will be stopped\n\nThis disconnects anyone playing on them.\n\n  ctf   stopped\n  two   stopped\n  one   stopped\n');
  assert.ok(await publish({ command: 'stop' }));
  assert.match(world.said, /No game servers are running/);
  await publish();
  assert.match(world.said, /ctf {3}stopped, will start again\n {2}one {3}stopped, will start again\n {2}two {3}stopped, will start again/);
  assert.match(world.said, /two {3}connect 203\.0\.113\.5:10700\n$/);
  assert.ok(await publish({ command: 'restart', names: ['one'] }));
  assert.equal(world.said, '\n  one   will be restarted\n\nThis disconnects anyone playing on them.\n\n  one   restarted\n');
  world.answer = 'n';
  assert.ok(await publish({ command: 'restart' }));
  assert.match(world.said, /ctf {3}will be restarted\n(.*\n){4}Nothing was changed\.\n$/);
});

test('stop works with nothing left in the file, and says what went wrong', async () => {
  servers('ssh_login: a\nrelease: v1\nexperiences:\n  ctf:\n  one:\n');
  await publish();
  await assert.rejects(publish({ command: 'halt' }), /There's no "halt" command\. You can use stop or restart\./);
  await assert.rejects(publish({ command: 'stop', names: ['three'] }), /three isn't one of your game servers\. You have ctf, one\./);
  world.breaks = 'ctf';
  assert.equal(await publish({ command: 'restart' }), false);
  assert.match(world.said, /ctf {3}didn’t restart\n {2}one {3}restarted\n\nit broke\n$/);
  world.breaks = '';
  servers('ssh_login: b\nrelease: v1\nexperiences:\n');
  world.hosts.b = { machine: 'a', records: world.hosts.a.records };
  assert.ok(await publish({ command: 'stop', names: ['ctf'] }));
  assert.equal(world.said.match(/ctf {3}stopped/g).length, 1, 'one host under two names is one host');
  world.hosts.a.down = true;
  world.hosts.b = { machine: '', records: [] };
  assert.equal(await publish({ command: 'stop' }), false);
  assert.match(world.said, /no answer\nNo game servers are running/);
  await assert.rejects(publish({ command: 'stop', names: ['ctf'] }), /ctf isn't one of your game servers\.$/);
});

test('a changed WAD needs a new name once the old one is online', async () => {
  servers('ssh_login: a\nsite: games.example.com\nrelease: v1\nexperiences:\n  mine:\n');
  write('experiences/mine/addon.json', '{"iwad":"doom2.wad","files":[{"name":"mine.wad"}]}');
  write('experiences/mine/server.cfg', '');
  write('experiences/mine/wads/mine.wad', LEVEL);
  await publish();
  write('experiences/mine/wads/mine.wad', wad(['MAP01', 'THINGS', 'NEW']));
  await assert.rejects(publish(), /mine\.wad has changed, but servers may still need the one that's online/);
});

test('one whose WAD no mirror has takes it from its folder', async () => {
  servers('ssh_login: a\nsite: games.example.com\nrelease: v1\nexperiences:\n  ctf:\n');
  world.lost = true;
  await assert.rejects(publish(), /ctf: No mirror has CTF\.wad\. If you have it, put it in experiences\/ctf\/wads\./);
  write('experiences/ctf/wads/CTF.wad', LEVEL);
  assert.ok(await publish());
  assert.equal(pages(world.deploys[0]).ctf.name, 'Classic CTF');
});

test('a WAD in the folder has to be the one addon.json asks for', async () => {
  const other = wad(['MAP01', 'THINGS', 'OLD']);
  write('experiences/ctf/wads/CTF.wad', other);
  for (const site of ['', 'games.example.com']) {
    servers(`ssh_login: a\nsite: ${site}\nrelease: v1\nexperiences:\n  ctf:\n`);
    await assert.rejects(publish(), (e) => e.message === `ctf: The CTF.wad in experiences/ctf/wads isn't the one addon.json asks for. Replace it, or change its md5 in addon.json to ${md5(other)}.`);
  }
  assert.deepEqual([world.asked, world.started, world.online], [0, [], {}]);
});

test('a host whose address changed keeps its servers, and its links follow it', async () => {
  servers('ssh_login: a\nsite: games.example.com\nrelease: v1\nexperiences:\n  one:\n');
  await publish();
  world.hosts.a.ip = '198.51.100.9';
  await publish();
  assert.match(world.said, /one {3}no change/);
  assert.equal(pages(world.deploys[0]).one.connect, '198.51.100.9:10666');
});

test('without a site only the servers go online, and players connect to them', async () => {
  const list = (release, rest) => servers(`ssh_login: a\nsite:\nrelease: ${release}\nexperiences:\n${rest}`);
  list('v0', '  ctf:\n');
  await assert.rejects(publish(), /v0 has no server/);
  list('v1', '  ctf:\n  mega:\n');
  assert.ok(await publish());
  assert.match(world.said, /ctf {4}connect 203\.0\.113\.5:10666\n {2}mega {3}connect 203\.0\.113\.5:10667\n$/);
  assert.deepEqual(world.started, [['ctf', 'Classic CTF', '', ''], ['mega', 'Classic CTF', '', '']]);
  assert.deepEqual([world.begun, world.deploys, world.online], [undefined, [], {}]);
  assert.ok(await publish());
  assert.match(world.said, /ctf {4}no change\n {2}mega {3}no change/);
  list('v2', '  ctf:\n  mega:\n');
  world.breaks = 'mega';
  assert.equal(await publish(), false);
  assert.match(world.said, /mega {3}connect 203\.0\.113\.5:10667\n/, 'it goes on running what it had');
});

test('without a site one’s own WADs have to be on a mirror', async () => {
  servers('ssh_login: a\nrelease: v1\nexperiences:\n  mine:\n');
  write('experiences/mine/addon.json', '{"iwad":"doom2.wad","files":[{"name":"mine.wad"}]}');
  write('experiences/mine/server.cfg', 'sv_hostname "Fridays"\n');
  write('experiences/mine/wads/mine.wad', LEVEL);
  world.lost = true;
  await assert.rejects(publish(), /mine: No mirror has mine\.wad, so players could only get it from a site\. Fill in "site" in servers\.yaml to host this one\./);
  world.lost = false;
  assert.ok(await publish());
  assert.deepEqual([world.started, world.mirrors], [[['mine', '', '', '']], ['https://mirror']], 'server.cfg has the name');
});

test('without a site a missing WAD stops the run before anything is touched, and one a mirror has is only got once', async () => {
  servers('ssh_login: a\nrelease: v1\nexperiences:\n  one:\n  ctf:\n');
  world.lost = true;
  await assert.rejects(publish(), /one: No mirror has CTF\.wad\. If you have it, put it in experiences\/one\/wads and fill in "site" in servers\.yaml\./);
  assert.deepEqual([world.asked, world.started], [0, []]);
  world.lost = false;
  assert.ok(await publish());
  assert.equal(world.said.match(/Getting CTF\.wad/g).length, 1);
  assert.deepEqual(world.mirrors, ['https://mirror']);
  world.lost = true;
  assert.ok(await publish());
  assert.doesNotMatch(world.said, /Getting/);
});

test('a server without its IWAD says what it runs on instead', async () => {
  servers('ssh_login: a\nrelease: v1\nexperiences:\n  ctf:\n');
  await publish();
  assert.match(world.said, /ctf {3}running on freedoom2\.wad, because there’s no doom2\.wad in the iwads folder\n/);
  servers('ssh_login: a\nrelease: v2\nexperiences:\n  ctf:\n');
  world.loads = 'doom2.wad';
  await publish();
  assert.match(world.said, /ctf {3}running\n/);
});

test('one’s own IWAD goes to the host and never online, and a server started without it is started again', async () => {
  servers('ssh_login: a\nsite: games.example.com\nrelease: v1\nexperiences:\n  ctf:\n');
  await publish();
  assert.equal(world.game, null);
  write('iwads/DOOM2.WAD', 'IWAD of mine');
  world.loads = 'doom2.wad';
  await publish();
  assert.match(world.said, /ctf {3}settings changed\n/);
  assert.match(world.said, /ctf {3}running\n/);
  assert.deepEqual([world.game.name, String(world.game.data)], ['doom2.wad', 'IWAD of mine']);
  assert.deepEqual(Object.keys(world.online), ['ctf.wad']);
  await publish();
  assert.match(world.said, /ctf {3}no change\n/);
  write('experiences/ctf/wads/Doom2.wad', 'IWAD of mine');
  await assert.rejects(publish(), /ctf: doom2\.wad is an IWAD, so move it from experiences\/ctf\/wads to the iwads folder\./);
});

test('a site can come later, and one that did not start with it has no link yet', async () => {
  const at = (site) => servers(`ssh_login: a\nsite: ${site}\nrelease: v1\nexperiences:\n  one:\n  two:\n`);
  at('');
  await publish();
  at('games.example.com');
  world.breaks = 'two';
  assert.equal(await publish(), false);
  assert.match(world.said, /one {3}settings changed\n {2}two {3}settings changed/);
  assert.deepEqual(Object.keys(pages(world.deploys.at(-1))), ['one']);
  assert.doesNotMatch(world.said, /play\/two/);
  world.breaks = '';
  assert.ok(await publish());
  assert.deepEqual(Object.keys(pages(world.deploys.at(-1))), ['one', 'two']);
  at('');
  assert.ok(await publish());
  assert.match(world.said, /one {3}settings changed/);
  assert.deepEqual(world.deploys, [], 'the site is left as it is');
});
