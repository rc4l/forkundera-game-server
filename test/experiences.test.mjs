// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 rc4l

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseServers, settle } from '../publish/config.mjs';
import { choose, readExperience } from '../publish/experience.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = execFileSync('git', ['ls-files', 'experiences'], { cwd: ROOT, encoding: 'utf8' }).trim().split('\n');

test('every experience that comes with this can be hosted, in each of its ways to play, with no WADs of its own', () => {
  const entries = [...new Set(files.map((f) => f.split('/')[1]))];
  assert.ok(entries.includes('classicctf'));
  assert.deepEqual(files.filter((f) => !/^experiences\/[a-z0-9]+\/(addon\.json|[a-z0-9]+\.cfg)$/.test(f)), []);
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
