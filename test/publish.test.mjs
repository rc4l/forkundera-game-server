// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 rc4l

import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { main, pageData } from '../publish.mjs';
import { Mistake } from '../publish/config.mjs';
import { md5, readList } from '../publish/experience.mjs';
import { wad } from './helpers.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const INDEX = '<!doctype html><html><head><title>ForkUnderA</title></head><body><script src="fua.js"></script></body></html>';
const LEVEL = wad(['MAP01', 'THINGS']);

let root, world;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'fua-publish-'));
  for (const f of ['servers.example.yaml', '.env.example']) fs.copyFileSync(path.join(REPO, f), path.join(root, f));
  // [rc4l] The outside: WADs online by name, each deploy's pages, and each host's servers.
  world = { online: {}, deploys: [], hosts: {}, breaks: '', loads: 'freedoom2.wad', said: '', answer: 'y', asked: 0 };
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const write = (name, text) => { const to = path.join(root, name); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, text); };
const servers = (text) => write('servers.yaml', text);
const pages = (deploy) => Object.fromEntries(Object.entries(deploy).map(([id, html]) => [id, { release: /base href="\/page\/([^/]+)\//.exec(html)[1], ...JSON.parse(/id="experience">(.*?)<\/script>/.exec(html)[1]) }]));

function outside() {
  return {
    say: (text = '') => { world.said += `${text}\n`; },
    ask: async () => { world.asked++; return world.answer; },
    releases: {
      imageOf: (r) => `img:${r}`,
      getPage: async (release, dir) => { if (release === 'v0') throw new Mistake('v0 is too old'); fs.mkdirSync(path.join(dir, 'data'), { recursive: true }); fs.writeFileSync(path.join(dir, 'index.html'), INDEX); fs.writeFileSync(path.join(dir, 'data/freedoom2.wad.gz'), ''); },
      getLists: async () => ({ free: readList('freedoom2.wad | - | a\nmegagame.wad | - | b'), paid: readList('doom2.wad | - | c'), mirrors: ['https://mirror'] }),
      getBuiltIn: async (release, id) => (/^(mine|nope)$/.test(id) ? null : { name: 'Classic CTF', iwad: id === 'mega' ? 'megagame.wad' : 'doom2.wad', map: '', cfg: 'server.cfg', files: id === 'stock' ? [] : [{ name: 'CTF.wad', md5: md5(LEVEL) }], config: '' }),
      download: async () => (world.lost ? null : LEVEL),
    },
    cloudflare: {
      Cloudflare: class {
        async begin() { world.begun = true; }
        async deploy({ site }) {
          const dir = path.join(root, '.publish/site/play'), out = {};
          for (const f of fs.readdirSync(dir, { recursive: true })) if (f.endsWith('.html')) out[f.replaceAll('\\', '/').slice(0, -5)] = fs.readFileSync(path.join(dir, f), 'utf8');
          world.deploys.push(out);
          return site ? `https://${site}` : 'https://links.me.workers.dev';
        }
        async upload(name, file) { world.online[name.toLowerCase()] = md5(fs.readFileSync(path.join(root, '.publish', file))); }
      },
      isFree: async () => false,
      onlineMd5: async (address, name) => world.online[name.toLowerCase()] ?? '',
      untilOnline: async () => {},
    },
    ServerHost: class {
      constructor(name) { this.name = name; world.hosts[name] ??= { machine: name, records: [] }; }
      async look() { const h = world.hosts[this.name]; if (h.down) throw new Error('no answer'); return { machine: h.machine, ip: h.ip ?? '203.0.113.5', ports: new Set(h.records.map((r) => r.port)), records: h.records.map((r) => ({ ...r, running: true })) }; }
      async change({ starts, stops }, { onStep, onNote }) {
        const h = world.hosts[this.name];
        for (const s of starts) {
          if (world.breaks === s.id) { onNote('it broke'); onStep(s.old ? 'kept' : 'failed', s.id, ''); return; }
          h.records = [...h.records.filter((r) => r.id !== s.id), { instance: s.instance, ...JSON.parse(JSON.stringify(s.record)), loaded: world.loads }];
          onStep('running', s.id, world.loads);
        }
        for (const s of stops) { h.records = h.records.filter((r) => r.id !== s.id); onStep('stopped', s.id, ''); }
      }
    },
  };
}
const publish = async () => { world.said = ''; world.deploys = []; world.asked = 0; return main(root, outside()); };

test('the first run makes the files and stops', async () => {
  assert.ok(await publish());
  assert.equal(world.said, 'Made servers.yaml and .env. Fill in servers.yaml, then run this again.\n');
  assert.ok(!world.begun);
});

test('experiences go online, a second run changes nothing, and a new release moves them all', async () => {
  servers('server: fua\nrelease: v1\nexperiences:\n  ctf:\n  mine:\n    name: My Own\n');
  write('experiences/mine/addon.json', JSON.stringify({ name: 'x', iwad: 'doom2.wad', files: [{ name: 'Mine.wad' }] }));
  write('experiences/mine/server.cfg', 'sv_rconpassword secret\n');
  write('experiences/mine/wads/Mine.wad', wad(['MAP01', 'THINGS', 'LINEDEFS']));
  write('experiences/mine/wads/other.wad', LEVEL);
  assert.ok(await publish());
  assert.match(world.said, /mine: other\.wad isn't in addon\.json, so it won't load/);
  assert.match(world.said, /ctf {4}new\n {2}mine {3}new\n/);
  assert.match(world.said, /https:\/\/links\.me\.workers\.dev\/play\/ctf\nhttps:\/\/links\.me\.workers\.dev\/play\/mine\n$/);
  assert.deepEqual(Object.keys(world.online), ['ctf.wad', 'mine.wad']);
  assert.equal(world.deploys.length, 1);
  assert.deepEqual(pages(world.deploys[0]).mine, { release: 'v1', name: 'My Own', connect: '203.0.113.5:10667', iwad: 'doom2.wad', freedoom: true, files: [{ name: 'Mine.wad', url: '/wads/mine.wad', size: 60 }] });
  assert.ok(!JSON.stringify(world.deploys).includes('secret'), 'server.cfg stays off the site');

  assert.ok(await publish());
  assert.match(world.said, /ctf {4}no change\n {2}mine {3}no change/);
  assert.equal(world.asked, 0);

  servers('server: fua\nrelease: v2\nexperiences:\n  ctf:\n  mine:\n    name: My Own\n');
  assert.ok(await publish());
  assert.match(world.said, /ctf {4}v1 → v2\n {2}mine {3}v1 → v2\n\nUpdating disconnects anyone playing/);
  assert.deepEqual(Object.values(pages(world.deploys.at(-1))).map((p) => p.release), ['v2', 'v2']);
});

test('saying no changes nothing', async () => {
  servers('server: fua\nrelease: v1\nexperiences:\n  ctf:\n');
  world.answer = 'n';
  assert.ok(await publish());
  assert.match(world.said, /Nothing was changed/);
  assert.ok(!world.begun);
});

test('one that does not start keeps its old page, and so does every one after it, on any host', async () => {
  const at = (release) => servers(`server: a\nrelease: ${release}\nexperiences:\n  one:\n  two:\n  three:\n    server: b\n`);
  at('v1');
  await publish();
  at('v2');
  world.breaks = 'two';
  assert.equal(await publish(), false);
  assert.match(world.said, /one {5}running\n {2}two {5}didn’t start, so it’s back as it was\n\nit broke/);
  const shown = pages(world.deploys.at(-1));
  assert.deepEqual([shown.one.release, shown.two.release, shown.three.release], ['v2', 'v1', 'v1']);
  world.breaks = '';
  assert.ok(await publish());
  assert.match(world.said, /one {5}no change\n {2}two {5}v1 → v2\n {2}three {3}v1 → v2/);
});

test('a new one that does not start gets no link', async () => {
  servers('server: a\nrelease: v1\nexperiences:\n  one:\n  two:\n');
  world.breaks = 'two';
  assert.equal(await publish(), false);
  assert.deepEqual(Object.keys(pages(world.deploys.at(-1))), ['one']);
  assert.doesNotMatch(world.said, /play\/two/);
});

test('one on the game’s own levels uses the game its server really started on', async () => {
  servers('server: a\nrelease: v1\nexperiences:\n  stock:\n');
  await publish();
  assert.deepEqual([world.deploys.length, pages(world.deploys[1]).stock.iwad, pages(world.deploys[1]).stock.freedoom], [2, 'freedoom2.wad', true]);
  const record = { page: { name: 'a', files: [], iwad: 'doom2.wad', ownLevels: true, connect: 'x' } };
  assert.deepEqual(pageData(record, 'doom2.wad'), { name: 'a', connect: 'x', iwad: 'doom2.wad', freedoom: false, files: [] });
});

test('one taken out of the file is stopped, on a host that is gone from the file too', async () => {
  servers('server: a\nrelease: v1\nexperiences:\n  one:\n  two:\n    server: b\n');
  await publish();
  servers('server: a\nrelease: v1\nexperiences:\n  one:\n');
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
  servers('server: a\nrelease: v1\nexperiences:\n  one:\n');
  await publish();
  world.hosts['me@203.0.113.5'] = world.hosts.a;
  servers('server: me@203.0.113.5\nrelease: v1\nexperiences:\n  one:\n');
  await publish();
  assert.match(world.said, /one {3}no change/);
  assert.equal(world.hosts.a.records.length, 1);
});

test('what can’t go online is refused before anything is touched', async () => {
  const refuses = async (want) => { await assert.rejects(publish(), want); assert.ok(!world.begun); };
  servers('server: a\nrelease: v0\nexperiences:\n  ctf:\n');
  await refuses(/v0 is too old/);
  servers('server: a\nrelease: v1\nexperiences:\n  mega:\n');
  await refuses(/mega plays on megagame\.wad, which links can't load yet/);
  servers('server: a\nrelease: v1\nexperiences:\n  nope:\n');
  await refuses(/v1 has no built-in experience called nope, and there's no experiences\/nope folder/);
  servers('server: a\nrelease: v1\nexperiences:\n  mine:\n');
  fs.mkdirSync(path.join(root, 'experiences/mine'), { recursive: true });
  await refuses(/needs an addon\.json that says what to load, like this/);
  write('experiences/mine/addon.json', '{"iwad":"doom2.wad","files":[{"name":"mine.wad"}]}');
  await refuses(/Put mine\.wad in experiences\/mine\/wads/);
  write('experiences/mine/wads/mine.wad', wad(['X'], 'IWAD'));
  await refuses(/mine\.wad is a game people have to buy/);
  write('experiences/mine/wads/mine.wad', LEVEL);
  await refuses(/needs a server\.cfg/);
});

test('a changed WAD needs a new name once the old one is online', async () => {
  servers('server: a\nsite: games.example.com\nrelease: v1\nexperiences:\n  mine:\n');
  write('experiences/mine/addon.json', '{"iwad":"doom2.wad","files":[{"name":"mine.wad"}]}');
  write('experiences/mine/server.cfg', '');
  write('experiences/mine/wads/mine.wad', LEVEL);
  await publish();
  write('experiences/mine/wads/mine.wad', wad(['MAP01', 'THINGS', 'NEW']));
  await assert.rejects(publish(), /mine\.wad has changed, but servers may still need the one that's online/);
});

test('a built-in one whose WAD no mirror has takes it from the person’s folder', async () => {
  servers('server: a\nrelease: v1\nexperiences:\n  ctf:\n');
  world.lost = true;
  await assert.rejects(publish(), /ctf: No mirror has CTF\.wad\. If you have it, put it in experiences\/ctf\/wads\./);
  write('experiences/ctf/wads/CTF.wad', LEVEL);
  assert.ok(await publish());
  assert.equal(pages(world.deploys[0]).ctf.name, 'Classic CTF');
});

test('a host whose address changed keeps its servers, and its links follow it', async () => {
  servers('server: a\nrelease: v1\nexperiences:\n  one:\n');
  await publish();
  world.hosts.a.ip = '198.51.100.9';
  await publish();
  assert.match(world.said, /one {3}no change/);
  assert.equal(pages(world.deploys[0]).one.connect, '198.51.100.9:10666');
});
