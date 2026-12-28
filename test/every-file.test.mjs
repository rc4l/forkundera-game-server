// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 rc4l

// [rc4l] Coverage only counts files a test loads, so this loads every one, and a new file nothing tests shows up as uncovered instead of not at all.
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '*.js', '*.mjs', '*.cjs', ':!test'], { cwd: ROOT, encoding: 'utf8' }).trim().split('\n');

for (const file of files) test(`${file} loads`, () => import(pathToFileURL(path.join(ROOT, file)).href));
