// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 rc4l

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fingerprint, freePort, readLook, steps } from '../publish/host.mjs';
import { compare } from '../publish.mjs';
import { FILES, Here, publishTo, want } from './helpers.mjs';

let dir, host;
const publish = (wanted) => publishTo(host, wanted, FILES);
before(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fua-host-')); fs.mkdirSync(path.join(dir, 'fake')); host = new Here(dir); });
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const compose = (instance) => fs.readFileSync(path.join(dir, 'root/instances', instance, 'docker-compose.yml'), 'utf8');
const startedAt = (instance) => fs.readFileSync(path.join(dir, 'fake', `fua-${instance}`, 'started'), 'utf8');

test('servers are started, left alone, updated, put back, moved and stopped', async (t) => {
  await t.test('new ones get the first free ports', async () => {
    const mine = { 'addon.json': '{"name":"It\'s mine"}', 'server.cfg': 'sv_hostname "$HOME `x`"\n' };
    const r = await publish([want('ctf'), want('rj/sloth', { sends: mine, name: "Sloth's", registry: 'registry.example.com:15300' })]);
    assert.deepEqual(r.ports, { ctf: 10666, 'rj/sloth': 10667 });
    assert.deepEqual(r.happened, ['running ctf freedoom2.wad', 'running rj/sloth freedoom2.wad']);
    const ctf = compose('ctf-10666'), sloth = compose('rj-sloth-10667');
    for (const line of ['image: img:v1', 'FUA_ENTRY: "ctf"', 'FUA_RCON: "hunter2"', `FUA_MIRRORS: "${FILES}"`, `"+sv_website", "${FILES}"`]) assert.ok(ctf.includes(line), line);
    assert.match(ctf, /experience:\/data\/catalogue\/ctf:ro/);
    assert.match(sloth, /experience:\/data\/catalogue\/rj:ro/);
    assert.match(sloth, /FUA_VARIANT: "sloth"/);
    assert.match(sloth, /FUA_NAME: "Sloth's"/);
    assert.match(sloth, /FUA_REGISTRY: "registry\.example\.com:15300"/);
    assert.equal(fs.readFileSync(path.join(dir, 'root/instances/rj-sloth-10667/experience/server.cfg'), 'utf8'), mine['server.cfg']);
  });

  await t.test('each has its own password, or none', async () => {
    const own = [want('ctf'), want('rj/sloth', { rconPassword: 'rocket42' }), want('duel', { rconPassword: '' })].map((w, i) => ({ ...w, port: 10670 + i, instance: `x-${i}`, image: 'img:v1', record: {} }));
    const passwords = [...steps({ starts: own, stops: [] }).matchAll(/^export FUA_RCON=(.*)\nstart_server (\S+)/gm)].map((m) => [m[2], m[1]].map((x) => x.replaceAll("'", '')));
    assert.deepEqual(passwords, [['ctf', 'hunter2'], ['rj/sloth', 'rocket42'], ['duel', '']]);
  });

  await t.test('nothing changed, so nothing restarts', async () => {
    const before = startedAt('ctf-10666');
    assert.deepEqual((await publish([want('ctf'), want('rj/sloth')])).plan, { ctf: '', 'rj/sloth': '' });
    assert.equal(startedAt('ctf-10666'), before);
  });

  await t.test('a new release updates on the same port, and only what changed', async () => {
    const before = startedAt('rj-sloth-10667');
    const r = await publish([want('ctf', { release: 'v2' }), want('rj/sloth')]);
    assert.deepEqual([r.plan, r.happened], [{ ctf: 'v1 → v2', 'rj/sloth': '' }, ['running ctf freedoom2.wad']]);
    assert.match(compose('ctf-10666'), /image: img:v2/);
    assert.equal(startedAt('rj-sloth-10667'), before);
  });

  await t.test('one that does not start goes back to how it was, and the next is left alone', async () => {
    const before = startedAt('rj-sloth-10667');
    const r = await publish([want('ctf', { release: 'broken' }), want('rj/sloth', { release: 'v2' })]);
    assert.deepEqual(r.happened, ['kept ctf']);
    assert.match(r.notes, /no good \+sv_rconpassword \*\*\*/);
    assert.match(compose('ctf-10666'), /image: img:v2/);
    assert.equal(startedAt('rj-sloth-10667'), before);
    assert.deepEqual((await publish([want('ctf', { release: 'v2' }), want('rj/sloth')])).plan, { ctf: '', 'rj/sloth': '' });
  });

  await t.test('a new one that does not start leaves nothing behind', async () => {
    const r = await publish([want('ctf', { release: 'v2' }), want('rj/sloth'), want('bad', { release: 'broken' })]);
    assert.deepEqual(r.happened, ['failed bad']);
    assert.ok(!fs.existsSync(path.join(dir, 'root/instances/bad-10668')));
  });

  await t.test('one given another port moves there', async () => {
    const r = await publish([want('ctf', { release: 'v2', port: 10700 }), want('rj/sloth')]);
    assert.deepEqual(r.plan, { ctf: 'settings changed', 'rj/sloth': '' });
    assert.deepEqual(fs.readdirSync(path.join(dir, 'fake')).sort(), ['fua-ctf-10700', 'fua-rj-sloth-10667']);
  });

  await t.test('one that stopped by itself is started again', async () => {
    fs.rmSync(path.join(dir, 'fake/fua-ctf-10700'), { recursive: true });
    assert.equal((await publish([want('ctf', { release: 'v2', port: 10700 }), want('rj/sloth')])).plan.ctf, 'stopped, will start again');
  });

  await t.test('one taken out of the file is stopped, and one started by hand is not', async () => {
    fs.mkdirSync(path.join(dir, 'root/instances/byhand-10666'), { recursive: true });
    const r = await publish([want('ctf', { release: 'v2', port: 10700 }), want('new')]);
    assert.deepEqual(r.happened, ['running new freedoom2.wad', 'stopped rj/sloth']);
    assert.equal(r.ports.new, 10668);
    assert.ok(fs.existsSync(path.join(dir, 'root/instances/byhand-10666')));
  });

  await t.test('nothing sent is left in the person’s home', () => {
    assert.deepEqual(fs.readdirSync(dir).sort(), ['fake', 'root']);
  });
});

test('a port something else has is refused, and one of its own is not', () => {
  const at = (ports, records = []) => new Map([['here', { ports: new Set(ports), records }]]);
  assert.throws(() => compare([want('a', { port: 10700 })], at([10700]), FILES), /a: Something else on here is using port 10700/);
  assert.equal(compare([want('a', { port: 10700 })], at([10700], [{ id: 'a', release: 'v1', mark: 'm1', port: 10700, files: FILES, running: true }]), FILES).plan[0].change, '');
  assert.equal(freePort(new Set([10666, 20667])), 10668);
});

test('without a site a server is started with no address for its files', async (t) => {
  const alone = fs.mkdtempSync(path.join(os.tmpdir(), 'fua-host-'));
  t.after(() => fs.rmSync(alone, { recursive: true, force: true }));
  fs.mkdirSync(path.join(alone, 'fake'));
  const r = await publishTo(new Here(alone), [want('ctf')], '');
  assert.deepEqual(r.happened, ['running ctf freedoom2.wad'], r.notes);
  const file = fs.readFileSync(path.join(alone, 'root/instances/ctf-10666/docker-compose.yml'), 'utf8');
  assert.ok(!file.includes('FUA_MIRRORS') && !file.includes('sv_website'), file);
});

test('a server that is stopped keeps its port, and one that is restarted has to come back', async (t) => {
  const alone = fs.mkdtempSync(path.join(os.tmpdir(), 'fua-host-'));
  t.after(() => fs.rmSync(alone, { recursive: true, force: true }));
  fs.mkdirSync(path.join(alone, 'fake'));
  const here = new Here(alone), said = [], notes = [];
  const change = async (work) => { said.length = 0; await here.change({ starts: [], stops: [], ...work }, { onStep: (what, id) => said.push(`${what} ${id}`), onNote: (l) => notes.push(l) }); return said; };
  await publishTo(here, [want('a'), want('b')], '');
  const [a, b] = (await here.look()).records;
  assert.deepEqual(await change({ pauses: [a, { id: 'gone', instance: 'gone-1' }] }), ['stopped a', 'failed gone']);
  assert.ok(fs.existsSync(path.join(alone, 'root/stopped/a-10666')));
  assert.deepEqual((await here.look()).records.map((r) => r.running), [false, true]);
  const back = await publishTo(here, [want('a'), want('b')], '');
  assert.deepEqual([back.plan, back.ports, back.happened], [{ a: 'stopped, will start again', b: '' }, { a: 10666, b: 10667 }, ['running a freedoom2.wad']]);
  assert.ok(!fs.existsSync(path.join(alone, 'root/stopped/a-10666')));
  assert.deepEqual(await change({ pauses: [a] }), ['stopped a']);
  assert.deepEqual(await change({ restarts: [a, b] }), ['restarted a', 'restarted b']);
  assert.ok(!fs.existsSync(path.join(alone, 'root/stopped/a-10666')));
  const file = path.join(alone, 'root/instances/b-10667/docker-compose.yml');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('img:v1', 'img:broken'));
  assert.deepEqual(await change({ restarts: [b] }), ['failed b']);
  assert.match(notes.join('\n'), /no good \+sv_rconpassword \*\*\*/);
});

test('a record comes back as it was, whatever its ini holds', async (t) => {
  const alone = fs.mkdtempSync(path.join(os.tmpdir(), 'fua-host-')), host = new Here(alone);
  t.after(() => fs.rmSync(alone, { recursive: true, force: true }));
  fs.mkdirSync(path.join(alone, 'fake'));
  const page = { name: 'a', ini: { id: 'a/a.ini', text: '[Doom.Player]\r\nname=O\'Zo\xeb "$HOME" `x` \\c[Red]\\t%s\n' } };
  await publishTo(host, [want('a', { page })], FILES);
  assert.deepEqual((await host.look()).records[0].page, page);
});

test('one’s own IWAD goes in the store every server on the host shares', async (t) => {
  const alone = fs.mkdtempSync(path.join(os.tmpdir(), 'fua-host-'));
  t.after(() => fs.rmSync(alone, { recursive: true, force: true }));
  fs.mkdirSync(path.join(alone, 'fake'));
  const data = Buffer.from([0, 255, 13, 10, 39, 0]);
  const r = await publishTo(new Here(alone), [want('ctf', { game: { name: 'doom2.wad', data } }), want('rj', { game: { name: 'doom2.wad', data } })], '');
  assert.deepEqual(r.happened, ['running ctf doom2.wad', 'running rj doom2.wad'], r.notes);
  assert.deepEqual(fs.readFileSync(path.join(alone, 'fake.iwads/doom2.wad')), data);
});

test('a new address for the files restarts a server, and so does having none', () => {
  const old = (files) => new Map([['here', { ports: new Set([10666]), records: [{ id: 'a', release: 'v1', mark: 'm1', port: 10666, files, running: true }] }]]);
  assert.equal(compare([want('a')], old('https://old.example.com/wads'), FILES).plan[0].change, 'settings changed');
  assert.equal(compare([want('a')], old(FILES), '').plan[0].change, 'settings changed');
  assert.equal(compare([want('a')], old(''), '').plan[0].change, '');
});

test('a host that will not say what is running is taken to be running everything', () => {
  const said = '@@machine abc\r\n@@ip 203.0.113.5\n@@port 10666\n@@record a-10666 {"id":"a","page":{"name":"x } y"}} freedoom2.wad \n';
  const { ip, records } = readLook(said);
  assert.equal(ip, '203.0.113.5');
  assert.deepEqual(records, [{ instance: 'a-10666', id: 'a', page: { name: 'x } y' }, loaded: 'freedoom2.wad', running: true }]);
  assert.equal(readLook(`${said}@@docker\n`).records[0].running, false);
  assert.equal(readLook(`${said}@@stopped a-10666\n`).records[0].running, false);
});

test('a fingerprint changes with the password and never holds it', () => {
  assert.notEqual(fingerprint(['a'], 'one'), fingerprint(['a'], 'two'));
  assert.equal(fingerprint(['a'], ''), fingerprint(['a'], ''));
});
