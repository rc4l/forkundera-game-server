// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 rc4l

import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { choose, isPaidGame, levelsIn, playsOwnLevels, readList } from '../publish/experience.mjs';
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
});

test('levels are found in WADs and in pk3s', () => {
  assert.deepEqual(levelsIn(wad(['MAP01', 'THINGS', 'LINEDEFS', 'MAP02', 'TEXTMAP', 'ENDMAP'])), ['MAP01', 'MAP02']);
  assert.deepEqual(levelsIn(zip({ 'maps/dm1.wad': wad([]), 'inner.wad': wad(['E1M1', 'THINGS']), 'readme.txt': Buffer.from('hi') })), ['DM1', 'E1M1']);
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
  assert.throws(() => readZip(Buffer.from('nope')), /not a zip file/);
});
