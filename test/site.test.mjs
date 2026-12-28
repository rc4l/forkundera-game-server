// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 rc4l

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { workerConfig } from '../publish/cloudflare.mjs';
import { playPage } from '../publish/page.mjs';
import worker from '../publish/worker.mjs';

test('a link’s page starts its experience on its own release’s files, whatever its name holds', () => {
  const index = '<html><head>\n<title>ForkUnderA</title></head>\n<body>\n<main></main></body></html>';
  const html = playPage(index, 'v1.2', { name: 'A </script> & "B" $&', files: [] });
  assert.match(html, /<head>\n<base href="\/page\/v1\.2\/">/);
  assert.match(html, /<title>A &lt;\/script&gt; &amp; &quot;B&quot; \$&amp;<\/title>/);
  assert.equal(JSON.parse(/id="experience">(.*?)<\/script>/.exec(html)[1]).name, 'A </script> & "B" $&');
  assert.throws(() => playPage('<html></html>', 'v1', { name: 'x' }), /isn't one links can use/);
});

test('the site has its own address, a name to itself, or only our paths on a site in use', () => {
  assert.deepEqual([workerConfig({ site: '' }).workers_dev, workerConfig({ site: '' }).routes], [true, undefined]);
  assert.deepEqual(workerConfig({ site: 'a.com', ownDomain: true }).routes, [{ pattern: 'a.com', custom_domain: true }]);
  assert.deepEqual(workerConfig({ site: 'a.com', ownDomain: false }).routes, ['a.com/play/*', 'a.com/page/*', 'a.com/wads/*']);
});

test('the Worker sends WADs by any case of their name and page files kept gzipped, and nothing else', async () => {
  const stored = { size: 3, checksums: { md5: Uint8Array.of(0, 255).buffer } };
  const env = {
    WADS: { head: async (n) => (n === 'my+map.wad' ? stored : null), get: async (n) => (n === 'my+map.wad' ? { ...stored, body: Readable.toWeb(Readable.from([Buffer.from('wad')])) } : null) },
    ASSETS: { fetch: async (r) => { const has = ['/page/v1/data/big.wad.gz', '/page/v1/engine.wasm.gz'].includes(new URL(r.url).pathname); return new Response(has ? 'packed' : null, { status: has ? 200 : 404 }); } },
  };
  const ask = (path, method = 'GET') => worker.fetch(new Request(`https://x${path}`, { method }), env);
  const head = await ask('/wads/My%2BMap.WAD', 'HEAD');
  assert.deepEqual([head.status, head.headers.get('x-md5'), head.headers.get('content-length')], [200, '00ff', '3']);
  assert.equal(await (await ask('/wads/my+map.wad')).text(), 'wad');
  const none = await ask('/wads/none.wad');
  assert.deepEqual([none.status, none.headers.get('x-forkundera')], [404, 'wads']);
  const big = await ask('/page/v1/data/big.wad');
  assert.deepEqual([big.status, big.headers.get('content-encoding'), big.headers.get('content-type')], [200, 'gzip', 'application/octet-stream']);
  assert.equal((await ask('/page/v1/engine.wasm')).headers.get('content-type'), 'application/wasm');
  assert.equal((await ask('/page/v1/none.js')).status, 404);
  assert.equal((await ask('/play/none')).status, 404);
});

test('the Worker passes on “not changed”, and sends a WAD that was stored without its md5', async () => {
  const env = { WADS: { head: async () => ({ size: 3, checksums: {} }) }, ASSETS: { fetch: async () => new Response(null, { status: 304 }) } };
  assert.equal((await worker.fetch(new Request('https://x/page/v1/engine.wasm'), env)).status, 304);
  assert.equal((await worker.fetch(new Request('https://x/wads/a.wad', { method: 'HEAD' }), env)).headers.get('x-md5'), '');
});
