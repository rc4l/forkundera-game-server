// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 rc4l

// [rc4l] What an experience loads and plays: its addon.json, the way of playing asked for, and what its files hold.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Mistake } from './config.mjs';
import { readZip } from './zip.mjs';

// [rc4l] Cloudflare's tool sends no file over 300 MiB.
export const MAX_WAD = 300 * 1024 * 1024;

const EXAMPLE = `{
  "name": "My Game",
  "iwad": "doom2.wad",
  "files": [
    { "name": "mygame.wad" }
  ]
}`;

// [rc4l] An experience's folder: what it loads, how it plays, and where its own WADs are.
export function readExperience(root, entry) {
  const dir = path.join(root, 'experiences', entry), file = path.join(dir, 'addon.json');
  if (!fs.existsSync(dir)) throw new Mistake(`There's no experiences/${entry} folder.`);
  if (!fs.existsSync(file)) throw new Mistake(`experiences/${entry} needs an addon.json that says what to load, like this:\n\n${EXAMPLE}`);
  let addon;
  try { addon = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { throw new Mistake(`experiences/${entry}/addon.json has a mistake in it: ${e.message}`); }
  const configs = {};
  for (const f of fs.readdirSync(dir)) if (/\.cfg$/i.test(f)) configs[f] = fs.readFileSync(path.join(dir, f), 'utf8');
  return { addon, configs, wads: path.join(dir, 'wads') };
}

// [rc4l] The settings a link starts new players on, as its page takes them (web/ini.js in ForkUnderA): links with the same id share what a player changes. The page is public, so a password in one stops here, though not the "password" every ini starts with. The engine unbinds every key a list leaves out.
export function startingIni(root, entry, name) {
  const at = `experiences/${entry}`, file = path.join(root, at, name);
  if (!fs.existsSync(file)) throw new Mistake(`${at} needs the ${name} that its addon.json asks for.`);
  const text = fs.readFileSync(file, 'latin1').replace(/^\xEF\xBB\xBF/, '');
  const secret = /^[ \t]*(\w*password)[ \t]*=[ \t]*(?!(?:password|true|false)?[ \t\r]*$)./im.exec(text);
  if (secret) throw new Mistake(`${at}/${name} has a password in ${secret[1]}, which anyone could read from your link. Take it out.`);
  if (text.split(/^(?=\[)/m).some((s) => /^\[\w+\.Bindings\]/.test(s) && !/\+forward/i.test(s))) throw new Mistake(`${at}/${name} sets keys, but none to move forward, so new players couldn't walk. Add the rest of your keys, or take its keys out.`);
  return { id: `${entry}/${name}`, text };
}

// [rc4l] The copy of the game an addon.json asks for in the iwads folder, under the name its server looks for. It only ever goes to the person's own host, unless the release says it's free.
export function ownGame(root, iwad) {
  const dir = path.join(root, 'iwads');
  const file = fs.existsSync(dir) && fs.readdirSync(dir).find((f) => f.toLowerCase() === iwad.toLowerCase());
  return file ? { name: iwad, data: fs.readFileSync(path.join(dir, file)) } : null;
}

// [rc4l] The shared files then the variant's own, in the order the server's container loads them (scripts/game-server-entrypoint.sh in ForkUnderA).
export function choose(id, addon) {
  const [entry, wanted] = id.split('/');
  const variants = addon.variants ?? [];
  const variant = wanted ? variants.find((v) => v.id === wanted) : variants.find((v) => v.default) ?? variants[0];
  if (wanted && !variant) throw new Mistake(variants.length ? `${entry} has no "${wanted}". It has ${variants.map((v) => v.id).join(', ')}.` : `${entry} only has one way to play, so write it as ${entry}:`);
  const files = [...(addon.files ?? []), ...(variant?.files ?? [])];
  for (const f of files) {
    if (!/^[A-Za-z0-9_][A-Za-z0-9_.+()-]*$/.test(f.name ?? '') || f.name.includes('..')) throw new Mistake(`${entry}: Rename "${f.name}" to use only letters, numbers, dots, dashes and underscores.`);
  }
  const ini = variant?.ini || addon.ini;
  return { ...(ini ? { ini } : {}), name: variant?.name || addon.name || entry, iwad: (addon.iwad || '').toLowerCase(), map: variant?.map || addon.map || '', cfg: variant?.cfg || 'server.cfg', files };
}

// [rc4l] What the server list calls it: the name its server.cfg gives, or the experience's own, with the prefix and suffix around it. It's '' when server.cfg already says it all, and leaves out colors and anything else a server's settings can't hold.
export function listName(name, config, prefix = '', suffix = '') {
  const own = [...config.matchAll(/^\s*(?:set\s+)?sv_hostname\b[ \t]*(?:"([^"\r\n]*)"|([^\s"]*))/gim)].at(-1);
  if (own && !prefix && !suffix) return '';
  return [prefix, own?.[1] || own?.[2] || name, suffix].filter(Boolean).join(' ').replace(/\\c(\[[^\]]*\]|.)/gi, '').replace(/["\\$\x00-\x1f]/g, '').replace(/^[\s+-]+/, '');
}

export const md5 = (data) => crypto.createHash('md5').update(data).digest('hex');
const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');

// [rc4l] The levels a WAD or pk3 holds, or null for one that can't be read.
export function levelsIn(data) {
  const magic = data.toString('latin1', 0, 4);
  if (magic === 'IWAD' || magic === 'PWAD') {
    const count = data.readInt32LE(4), start = data.readInt32LE(8), levels = [];
    const nameAt = (i) => data.toString('latin1', start + i * 16 + 8, start + i * 16 + 16).replace(/\0.*$/s, '').toUpperCase();
    for (let i = 1; i < count && start + (i + 1) * 16 <= data.length; i++) if (['THINGS', 'TEXTMAP'].includes(nameAt(i))) levels.push(nameAt(i - 1));
    return levels;
  }
  if (magic !== 'PK\x03\x04') return null;
  return readZip(data).flatMap(({ name, read }) => {
    if (/^maps\/[^/]+\.wad$/i.test(name)) return [path.posix.basename(name).slice(0, -4).toUpperCase()];
    return /^[^/]+\.wad$/i.test(name) ? levelsIn(read()) ?? [] : [];
  });
}

// [rc4l] Whether it plays the game's own levels, which only match for players on the same game file as the server.
export function playsOwnLevels({ map, config, files }) {
  const held = files.map(levelsIn);
  if (held.includes(null)) return false;
  const levels = new Set(held.flat());
  const asked = [map, ...[...(config || '').matchAll(/^\s*(?:addmap|insertmap|map)\s+"?([A-Za-z0-9_]+)/gim)].map((m) => m[1])].filter(Boolean);
  return asked.length ? asked.some((m) => !levels.has(m.toUpperCase())) : !levels.size;
}

// [rc4l] ForkUnderA's lists, each line's fields split at its bars.
export const readList = (text) => text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#')).map((l) => l.split('|').map((f) => f.trim().toLowerCase()));

// [rc4l] Whether a game is one of the free ones ForkUnderA's list knows, down to its contents.
export const isFreeGame = (name, data, free) => free.some(([n, s]) => n === name && s === sha256(data));

// [rc4l] Whether a file is a game people have to buy, which must never go online: a known copy under any name, or any whole game the free list doesn't have.
export function isPaidGame(name, data, { free, paid }) {
  const low = name.toLowerCase(), sum = sha256(data);
  if (paid.some(([n, s]) => n === low || s === sum)) return true;
  return data.toString('latin1', 0, 4) === 'IWAD' && !free.some(([n, s]) => n === low && (s === '-' || s === sum));
}
