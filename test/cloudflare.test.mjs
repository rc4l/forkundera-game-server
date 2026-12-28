// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 rc4l

import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Cloudflare, isFree, onlineMd5, untilOnline } from '../publish/cloudflare.mjs';

const { PATH } = process.env;
const VERSION = '4.119.0';
let dir, said;

// [rc4l] Cloudflare's tool with its answers from answers.json: the first whose key its arguments start with, as [exit code, what it prints, what it reports of a deploy]; each run is noted in ran.txt.
const TOOL = `const fs = require('fs'), args = process.argv.slice(2).join(' ');
fs.appendFileSync('ran.txt', args + '\\n');
const [code, out, report] = Object.entries(JSON.parse(fs.readFileSync('answers.json'))).find(([k]) => args.startsWith(k))?.[1] ?? [0, ''];
if (report) fs.writeFileSync(process.env.WRANGLER_OUTPUT_FILE_PATH, report.map((r) => JSON.stringify(r)).join('\\n') + '\\n');
fs.writeSync(code ? 2 : 1, out);
process.exitCode = code;
`;

function install(tools) {
  fs.mkdirSync(path.join(tools, 'node_modules/wrangler/bin'), { recursive: true });
  fs.writeFileSync(path.join(tools, 'node_modules/wrangler/package.json'), JSON.stringify({ version: VERSION }));
  fs.writeFileSync(path.join(tools, 'node_modules/wrangler/bin/wrangler.js'), TOOL);
}

const answer = (answers) => fs.writeFileSync(path.join(dir, 'answers.json'), JSON.stringify(answers));
const ran = () => fs.readFileSync(path.join(dir, 'ran.txt'), 'utf8').trim().split('\n');
const cloudflare = (token = '') => new Cloudflare({ dir, token, say: (text) => said.push(text) });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fua-cloudflare-'));
  said = [];
  fs.mkdirSync(path.join(dir, 'site'));
  answer({});
});
afterEach(() => { process.env.PATH = PATH; fs.rmSync(dir, { recursive: true, force: true }); });

// [rc4l] An npm that only runs this script, in the folder it was asked to install in.
function npm(script) {
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'npm.js'), script);
  fs.writeFileSync(path.join(bin, 'npm.cmd'), `@"${process.execPath}" "${path.join(bin, 'npm.js')}" %*\r\n`);
  fs.writeFileSync(path.join(bin, 'npm'), `#!/bin/sh\nexec "${process.execPath}" "${path.join(bin, 'npm.js')}" "$@"\n`, { mode: 0o755 });
  process.env.PATH = `${bin}${path.delimiter}${PATH}`;
}

test('the tool is fetched once, and its sign-in and bucket are left alone when they are there', async () => {
  npm(`require('fs').writeFileSync('asked.txt', process.argv.slice(2).join(' '));`);
  answer({});
  fs.mkdirSync(path.join(dir, 'tools/node_modules/wrangler/bin'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'tools/node_modules/wrangler/bin/wrangler.js'), TOOL);
  await cloudflare().begin();
  assert.deepEqual(said, ['Getting Cloudflare’s tool']);
  assert.match(fs.readFileSync(path.join(dir, 'tools/asked.txt'), 'utf8'), new RegExp(`^install .*wrangler@${VERSION}$`));
  assert.deepEqual(ran(), ['whoami', 'r2 bucket info forkundera-wads']);

  install(path.join(dir, 'tools'));
  said = [];
  await cloudflare().begin();
  assert.deepEqual(said, []);
});

test('a tool that can’t be fetched says why', async () => {
  npm(`console.log('no network'); process.exitCode = 1;`);
  await assert.rejects(cloudflare().begin(), /Couldn't get Cloudflare's tool\.\nno network/);
});

test('signing in is in the browser without a token, and a token that fails says where it came from', async () => {
  install(path.join(dir, 'tools'));
  answer({ whoami: [0, 'You are not authenticated.'] });
  await cloudflare().begin();
  assert.deepEqual([said, ran()[1]], [['Sign in to Cloudflare in your browser'], 'login --use-keyring']);
  await assert.rejects(cloudflare('abc').begin(), /\.env: Cloudflare didn’t accept CLOUDFLARE_API_TOKEN/);
  answer({ whoami: [0, 'You are not authenticated.'], login: [1, ''] });
  await assert.rejects(cloudflare().begin(), /sign-in didn’t finish/);
});

test('the bucket is made the first time, and what stops it is said plainly', async () => {
  install(path.join(dir, 'tools'));
  const making = async (create, look = [1, 'no such bucket']) => { answer({ 'r2 bucket info': look, 'r2 bucket create': create }); await cloudflare().begin(); };
  await making([0, 'made']);
  assert.equal(ran().at(-1), 'r2 bucket create forkundera-wads');
  await making([1, 'it already exists']);
  await assert.rejects(making([1, 'Please enable R2 [code: 10042]']), /Turn on R2 storage/);
  await assert.rejects(making([1, 'out of luck']), /Couldn't make a place for WADs on Cloudflare\.\nout of luck/);
  await making([0, 'made'], [1, 'More than one account available']);
  assert.deepEqual(ran().slice(-2), ['r2 bucket list', 'r2 bucket create forkundera-wads']);
});

test('the site goes online at its own address, or at the one Cloudflare reports', async () => {
  install(path.join(dir, 'tools'));
  const reports = (...targets) => answer({ deploy: [0, '', [{ type: 'version' }, { type: 'deploy', targets }]] });
  answer({});
  assert.equal(await cloudflare().deploy({ site: 'a.com', ownDomain: true, first: true }), 'https://a.com');
  assert.match(fs.readFileSync(path.join(dir, 'site/_headers'), 'utf8'), /Cross-Origin-Embedder-Policy: require-corp/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'wrangler.json'), 'utf8')).workers_dev, false);
  reports('links.me.workers.dev');
  assert.equal(await cloudflare().deploy({ site: '' }), 'https://links.me.workers.dev');
  reports('https://links.me.workers.dev');
  assert.equal(await cloudflare().deploy({ site: '' }), 'https://links.me.workers.dev');
  answer({ deploy: [0, '', [{ type: 'version' }]] });
  await assert.rejects(cloudflare().deploy({ site: '' }), /didn’t say what the site’s address is/);
  answer({ deploy: [1, 'too big'] });
  await assert.rejects(cloudflare().deploy({ site: '' }), /Cloudflare didn't take the site\.\ntoo big/);
});

test('a WAD is sent under its lower-case name', async () => {
  install(path.join(dir, 'tools'));
  await cloudflare().upload('CTF.wad', 'wads/abc');
  assert.deepEqual(ran(), ['r2 object put forkundera-wads/ctf.wad --file wads/abc --remote']);
  answer({ 'r2 object put': [1, 'too slow'] });
  await assert.rejects(cloudflare().upload('CTF.wad', 'wads/abc'), /Couldn't upload CTF\.wad\.\ntoo slow/);
});

test('a site name is free only when nobody has it', async (t) => {
  let answers = async () => ({ address: '203.0.113.5' });
  t.mock.method(dns, 'lookup', () => answers());
  assert.equal(await isFree('a.com'), false);
  answers = async () => { throw Object.assign(new Error(), { code: 'ENOTFOUND' }); };
  assert.equal(await isFree('a.com'), true);
  answers = async () => { throw Object.assign(new Error(), { code: 'ETIMEOUT' }); };
  assert.equal(await isFree('a.com'), false);
});

test('a WAD online is known by its md5, and a new address is waited for', async (t) => {
  const asked = [], answers = [];
  t.mock.method(globalThis, 'fetch', async (url) => { asked.push(url); const next = answers.shift(); if (!next) throw new Error('no such host'); return new Response(null, { headers: next }); });
  answers.push({ 'x-forkundera': 'wads', 'x-md5': 'abc' }, { 'x-forkundera': 'wads' }, { server: 'someone else' });
  assert.deepEqual([await onlineMd5('https://a', 'My+Map.WAD'), await onlineMd5('https://a', 'b'), await onlineMd5('https://a', 'b'), await onlineMd5('https://a', 'b')], ['abc', '', null, null]);
  assert.equal(asked[0], 'https://a/wads/my%2Bmap.wad');

  const waits = [];
  t.mock.method(globalThis, 'setTimeout', (done, ms) => { waits.push(ms); done(); });
  answers.push({ server: 'someone else' }, { 'x-forkundera': 'wads' });
  await untilOnline('https://a');
  assert.deepEqual(waits, [3000]);
  await assert.rejects(untilOnline('https://a', -1), /https:\/\/a isn't answering yet/);
});
