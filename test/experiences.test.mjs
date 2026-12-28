// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 rc4l

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseServers, settle } from '../publish/config.mjs';
import { choose, listName, ownGame, readExperience } from '../publish/experience.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = execFileSync('git', ['ls-files', 'experiences'], { cwd: ROOT, encoding: 'utf8' }).trim().split('\n');

test('every experience that comes with this can be hosted, in each of its ways to play, with no WADs of its own', () => {
  const entries = [...new Set(files.map((f) => f.split('/')[1]))];
  assert.ok(entries.includes('classicctf'));
  assert.deepEqual(files.filter((f) => !/^experiences\/[a-z0-9]+\/(addon\.json|[a-z0-9]+\.(cfg|ini))$/.test(f)), []);
  for (const entry of entries) {
    const { addon, configs } = readExperience(ROOT, entry);
    for (const id of [entry, ...(addon.variants ?? []).map((v) => `${entry}/${v.id}`)]) {
      assert.equal(settle(parseServers(`ssh_login: a\nrelease: v1\nexperiences:\n  ${id}:\n`))[0].id, id);
      const x = choose(id, addon);
      assert.ok(x.iwad && x.files.length && configs[x.cfg], id);
      for (const f of x.files) assert.match(f.md5, /^[0-9a-f]{32}$/, `${id}: ${f.name}`);
    }
  }
});

// [rc4l] Skulltag's own announcer is a file of its own, which its content pack doesn't have.
test('every experience on Skulltag has its announcer right after it', () => {
  for (const entry of new Set(files.map((f) => f.split('/')[1]))) {
    const { addon } = readExperience(ROOT, entry);
    for (const list of [addon.files ?? [], ...(addon.variants ?? []).map((v) => v.files ?? [])]) {
      const at = list.findIndex((f) => /^skulltag_content/i.test(f.name));
      if (at >= 0) assert.deepEqual(list[at + 1], { name: 'skulltag_98a_announcer_v2.pk3', md5: '71f9ff36f536bcb2f5a029aa9da4a3de' }, entry);
    }
  }
});

test('every example hosts only what comes with this, and the README lists them all', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8'), named = [...readme.matchAll(/\(examples\/([^)]+)\)/g)].map((m) => m[1]);
  assert.deepEqual(named.sort(), fs.readdirSync(path.join(ROOT, 'examples')).sort());
  for (const f of named) {
    const text = fs.readFileSync(path.join(ROOT, 'examples', f), 'utf8'), file = parseServers(text);
    for (const e of settle(file)) {
      const { addon, configs } = readExperience(ROOT, e.entry), x = choose(e.id, addon);
      if (f === 'names.yaml') assert.ok(text.includes(`#   ${listName(x.name, configs[x.cfg], file.broadcast_name_prefix, file.broadcast_name_suffix)}\n`), e.id);
    }
  }
});

test('the only IWADs that come with this are free ones', () => {
  const kept = execFileSync('git', ['ls-files', '-co', '--exclude-standard', 'iwads'], { cwd: ROOT, encoding: 'utf8' }).trim().split('\n').sort();
  assert.deepEqual(kept, ['iwads/.gitignore', 'iwads/FREEDOOM-LICENSE.txt', 'iwads/freedoom1.wad', 'iwads/freedoom2.wad']);
  for (const name of ['freedoom1.wad', 'freedoom2.wad']) assert.equal(String(ownGame(ROOT, name).data.subarray(0, 4)), 'IWAD', name);
});
