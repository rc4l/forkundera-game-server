// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 rc4l

import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { choose, md5 } from '../publish/experience.mjs';
import { MAX_PAGE_FILE, checkServer, download, getBuiltIn, getLists, getPage, imageOf } from '../publish/release.mjs';
import { zip } from './helpers.mjs';

// [rc4l] The internet as { the end of an address: what it answers }, where a number is a status and anything not here is a 404.
let web, asked, dir;
beforeEach((t) => {
  web = {}; asked = [];
  dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fua-release-')), 'page');
  t.mock.method(globalThis, 'fetch', async (url) => {
    asked.push(url);
    const [, found = 404] = Object.entries(web).find(([end]) => url.endsWith(end)) ?? [];
    if (found instanceof Error) throw found;
    return typeof found === 'number' ? new Response(null, { status: found }) : new Response(found);
  });
});
afterEach(() => fs.rmSync(path.dirname(dir), { recursive: true, force: true }));

const PAGE = '/v1/ForkUnderA-v1-web.zip', IMAGE = '/manifests/engine-v1', TOKEN = 'game-server:pull';
const ready = (files) => { web = { [PAGE]: zip({ 'index.html': Buffer.from('<html>'), 'experience.js': Buffer.from('js'), ...files }), [TOKEN]: '{"token":"t"}', [IMAGE]: 200 }; };

test('a release’s page is unpacked once, with what is too big for Cloudflare gzipped', async () => {
  const big = Buffer.alloc(MAX_PAGE_FILE + 1);
  ready({ 'data/big.wad': big });
  await getPage('v1', dir);
  assert.equal(fs.readFileSync(path.join(dir, 'index.html'), 'utf8'), '<html>');
  assert.ok(zlib.gunzipSync(fs.readFileSync(path.join(dir, 'data/big.wad.gz'))).equals(big));
  assert.ok(!fs.existsSync(path.join(dir, 'data/big.wad')) && !fs.existsSync(`${dir}.part`));
  asked = [];
  await getPage('v1', dir);
  assert.deepEqual(asked, []);
  assert.equal(imageOf('v1'), 'ghcr.io/rc4l/forkundera-game-server:engine-v1');
});

test('a release links can’t use is refused with why', async () => {
  const refuses = async (want) => { await assert.rejects(getPage('v1', dir), want); assert.ok(!fs.existsSync(dir)); };
  await refuses(/There's no release called v1\. Pick one from/);
  web = { '/tag/v1': 200 };
  await refuses(/v1 can't open links, because it has no web page/);
  web = { [PAGE]: 500 };
  await refuses(/GitHub answered 500 for v1's web page/);
  web = { [PAGE]: zip({ 'index.html': Buffer.from('<html>') }) };
  await refuses(/v1 is too old to open links/);
  ready(); web[IMAGE] = 404;
  await refuses(/v1 has no server to run/);
  ready({ '../../out.txt': Buffer.from('x') });
  await refuses(/has a file outside its folder/);
  web = { [PAGE]: new Error('fetch failed', { cause: new Error('no route') }) };
  await refuses(/Couldn't reach github\.com: no route/);
  web = { [PAGE]: new Error('fetch failed') };
  await refuses(/Couldn't reach github\.com: fetch failed/);
});

test('a release only has to have a server where there is no web build', async () => {
  web = { [TOKEN]: '{"token":"t"}', [IMAGE]: 200 };
  await checkServer('v1');
  web[IMAGE] = 404;
  await assert.rejects(checkServer('v1'), /v1 has no server to run\. Pick one from/);
});

test('a release’s lists are read, and one without them is too old', async () => {
  web = { 'iwadallowlist.txt': 'freedoom2.wad | - | a', 'iwadversions.txt': 'doom2.wad | - | b', 'waddownloadsites.txt': '# mirrors\nhttps://a/ first\r\n\nhttps://b\n' };
  assert.deepEqual(await getLists('v1'), { free: [['freedoom2.wad', '-', 'a']], paid: [['doom2.wad', '-', 'b']], mirrors: ['https://a/', 'https://b'] });
  delete web['iwadversions.txt'];
  await assert.rejects(getLists('v1'), /v1 is too old to open links/);
  web['iwadversions.txt'] = 503;
  await assert.rejects(getLists('v1'), /GitHub answered 503 for config\/iwadversions\.txt/);
});

test('a built-in experience comes with how it plays', async () => {
  web = { 'catalogue/ctf/addon.json': '{"name":"CTF","iwad":"doom2.wad"}', 'catalogue/ctf/server.cfg': 'addmap map01' };
  assert.deepEqual(await getBuiltIn('v1', 'ctf', choose), { name: 'CTF', iwad: 'doom2.wad', map: '', cfg: 'server.cfg', files: [], config: 'addmap map01' });
  delete web['catalogue/ctf/server.cfg'];
  assert.equal((await getBuiltIn('v1', 'ctf', choose)).config, '');
  assert.equal(await getBuiltIn('v1', 'nope', choose), null);
});

test('a WAD comes from the first mirror that has the right one', async (t) => {
  const right = Buffer.from('right');
  web = { 'a/Mine.wad': 'wrong', 'b/Mine.wad': new Error('down'), 'c/mine.wad': right };
  assert.ok((await download({ name: 'Mine.wad', sum: md5(right) }, ['https://a/', 'https://b', 'https://c'], 100)).equals(right));
  assert.deepEqual(asked.slice(0, 3), ['https://a/Mine.wad', 'https://a/mine.wad', 'https://a/MINE.WAD']);
  t.mock.method(globalThis, 'fetch', async () => new Response(right, { headers: { 'content-length': '101' } }));
  assert.equal(await download({ name: 'mine.wad', sum: md5(right) }, ['https://a'], 100), null);
});
