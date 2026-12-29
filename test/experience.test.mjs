// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 rc4l

import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { choose, isPaidGame, levelsIn, listName, playsOwnLevels, readExperience, readList, startingIni } from '../publish/experience.mjs';
import { readZip } from '../publish/zip.mjs';
import { wad, zip } from './helpers.mjs';

const ADDON = {
  name: 'Rocket Jumping', iwad: 'DOOM2.WAD', files: [{ name: 'shared.pk3' }],
  variants: [{ id: 'sloth', name: 'Sloth', cfg: 'sloth.cfg', map: 'MAP02', files: [{ name: 'sloth.wad' }] }, { id: 'extreme', name: 'Extreme', default: true, files: [{ name: 'extreme.wad' }] }],
};

test('an experience is its shared files then the way of playing asked for, or its default one', () => {
  assert.deepEqual(choose('rj/sloth', ADDON), { name: 'Sloth', iwad: 'doom2.wad', map: 'MAP02', cfg: 'sloth.cfg', files: [{ name: 'shared.pk3' }, { name: 'sloth.wad' }] });
  assert.equal(choose('rj', ADDON).name, 'Extreme');
  assert.deepEqual(choose('mine', { iwad: 'doom2.wad' }), { name: 'mine', iwad: 'doom2.wad', map: '', cfg: 'server.cfg', files: [] });
  assert.throws(() => choose('rj/fast', ADDON), /rj has no "fast"\. It has sloth, extreme\./);
  assert.throws(() => choose('mine/fast', { iwad: 'doom2.wad' }), /mine only has one way to play/);
  assert.throws(() => choose('mine', { files: [{ name: '../x.wad' }] }), /Rename/);
  assert.throws(() => choose('mine', { files: [{ name: 'my map.wad' }] }), /Rename "my map.wad"/);
  assert.throws(() => choose('mine', { files: [{}] }), /Rename/);
  assert.equal(choose('mine', {}).iwad, '');
});

test('the server list shows an experience’s own name, unless its server.cfg has one', () => {
  assert.equal(listName('Who Dun It?', 'sv_noexit true\n// sv_hostname is not set\n'), 'Who Dun It?');
  assert.equal(listName('Mine', 'sv_noexit true\n  SV_HostName "Fridays"\n'), '');
  assert.equal(listName('Mine', 'set sv_hostname Fridays'), '');
  assert.equal(listName('+My "$5" \\ game', ''), 'My 5  game');
});

test('a prefix and suffix go around whichever name the server has', () => {
  assert.equal(listName('Capture the Flag', '', '[My Clan]', '(US East)'), '[My Clan] Capture the Flag (US East)');
  assert.equal(listName('Mine', '', '', '- Fridays'), 'Mine - Fridays');
  assert.equal(listName('Mine', 'sv_hostname "First"\nsv_hostname "\\c[Red]Friday \\cGnights" // weekly\n', '[My Clan]'), '[My Clan] Friday nights');
  assert.equal(listName('Mine', 'set sv_hostname Fridays\r\n', '[My Clan]'), '[My Clan] Fridays');
  assert.equal(listName('Mine', 'sv_hostname ""\n', '[My Clan]'), '[My Clan] Mine');
});

test('levels are found in WADs and in pk3s', () => {
  assert.deepEqual(levelsIn(wad(['MAP01', 'THINGS', 'LINEDEFS', 'MAP02', 'TEXTMAP', 'ENDMAP'])), ['MAP01', 'MAP02']);
  assert.deepEqual(levelsIn(zip({ 'maps/dm1.wad': wad([]), 'inner.wad': wad(['E1M1', 'THINGS']), 'readme.txt': Buffer.from('hi') })), ['DM1', 'E1M1']);
  assert.deepEqual(levelsIn(zip({ 'broken.wad': Buffer.from('nope') })), []);
  assert.equal(levelsIn(Buffer.from('7z\xbc\xaf')), null);
});

test('an experience that plays levels it does not hold is on the game’s own', () => {
  const mod = wad(['DEHACKED']), maps = wad(['MAP01', 'THINGS']);
  assert.ok(playsOwnLevels({ files: [mod] }));
  assert.ok(!playsOwnLevels({ files: [mod, maps] }));
  assert.ok(!playsOwnLevels({ files: [maps], config: 'addmap "map01"\n' }));
  assert.ok(playsOwnLevels({ files: [maps], config: 'sv_hostname "map map07"\naddmap map01\naddmap map07\n' }));
  assert.ok(playsOwnLevels({ files: [maps], map: 'MAP02' }));
  assert.ok(!playsOwnLevels({ files: [Buffer.from('7z\xbc\xaf')] }), 'one that can’t be read is taken to bring its own');
});

test('a game people have to buy is caught by its name, by its contents under another name, and by not being on the free list', () => {
  const free = wad(['A'], 'IWAD'), paid = wad(['B'], 'IWAD'), unknown = wad(['C'], 'IWAD');
  const sum = (d) => crypto.createHash('sha256').update(d).digest('hex');
  const lists = { free: readList(`# a list\nfreedoom2.wad | ${sum(free)} | Freedoom\nchex2.wad | - | Chex`), paid: readList(`doom2.wad | ${sum(paid)} | Paid`) };
  assert.ok(isPaidGame('DOOM2.WAD', wad(['X']), lists));
  assert.ok(isPaidGame('mymod.wad', paid, lists));
  assert.ok(isPaidGame('whole.wad', unknown, lists));
  assert.ok(isPaidGame('freedoom2.wad', unknown, lists), 'the free game’s name on something else');
  assert.ok(!isPaidGame('freedoom2.wad', free, lists));
  assert.ok(!isPaidGame('chex2.wad', unknown, lists));
  assert.ok(!isPaidGame('mymod.wad', wad(['MAP01', 'THINGS']), lists));
});

test('a zip gives back its files', () => {
  assert.deepEqual(readZip(zip({ 'a.txt': Buffer.from('one'), 'b/c.txt': Buffer.from('two') })).map((f) => [f.name, f.read().toString()]), [['a.txt', 'one'], ['b/c.txt', 'two']]);
  assert.deepEqual(readZip(Buffer.concat([zip({ 'folder/': Buffer.alloc(0), 'a.txt': Buffer.from('one') }, 0), Buffer.from('a note')])).map((f) => [f.name, f.read().toString()]), [['a.txt', 'one']], 'one with a folder, a file put in as it is, and a note at its end');
  assert.throws(() => readZip(zip({ 'a.txt': Buffer.from('one') }, 14))[0].read(), /a\.txt is packed in a way this can't read/);
  assert.throws(() => readZip(Buffer.from('nope')), /not a zip file/);
});

test('an ini that holds a password or leaves players unable to walk is refused, and what every ini holds is not', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fua-ini-')), dir = path.join(root, 'experiences/mine');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(dir, { recursive: true });
  const take = (text) => { fs.writeFileSync(path.join(dir, 'a.ini'), text, 'latin1'); return startingIni(root, 'mine', 'a.ini'); };
  const fine = '[Doom.ServerInfo]\r\nsv_password=password\r\nsv_forcepassword=false\r\nsv_rconpassword=\r\n[Doom.Bindings]\r\nW=+Forward\r\n[Doom.AutomapBindings]\r\nf=am_togglefollow\r\n[Doom.jumpmaze.Bindings]\r\nr=jm_restart\r\n';
  assert.deepEqual(take(`\xef\xbb\xbf${fine}`), { id: 'mine/a.ini', text: fine });
  assert.throws(() => take('[Doom.ServerInfo]\nsv_rconpassword=hunter2\n'), (e) => /experiences\/mine\/a\.ini has a password in sv_rconpassword, which anyone could read from your link/.test(e.message) && !e.message.includes('hunter2'));
  assert.throws(() => take('[Doom.Player]\nname=a\n[Doom.Bindings]\ne=kick\n'), /a\.ini sets keys, but none to move forward, so new players couldn't walk/);
});

test('a mistake in a person’s own addon.json is said, whatever it was saved with', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fua-own-')), dir = path.join(root, 'experiences/mine');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'addon.json'), '\uFEFF{"name":"Mine"}');
  assert.equal(readExperience(root, 'mine').addon.name, 'Mine');
  fs.writeFileSync(path.join(dir, 'addon.json'), '{"name":');
  assert.throws(() => readExperience(root, 'mine'), /experiences\/mine\/addon\.json has a mistake in it/);
  fs.rmSync(root, { recursive: true });
});
