// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 rc4l

// [rc4l] Reads servers.yaml and .env, and says what's wrong with a line in words someone new can act on.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseEnv } from 'node:util';

const ID = /^[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*)?$/;

// [rc4l] What each setting may hold, and how to say so.
const RULES = {
  ssh_login: [/^[A-Za-z0-9_][A-Za-z0-9_.@-]*$/, 'what you type after "ssh", like root@203.0.113.5'],
  site: [/^[a-z0-9-]+(\.[a-z0-9-]+)+$/, 'a website address, like games.example.com'],
  release: [/^v[0-9][A-Za-z0-9._-]*$/, 'the name of a release, like v0.3.4'],
  rcon_password: [/^[A-Za-z0-9]+$/, 'only letters and numbers'],
  broadcast_name_prefix: [/^[^"\\$\x00-\x1f+-][^"\\$\x00-\x1f]*$/, 'text like [My Clan], without ", \\ or $, that doesn’t start with + or -'],
  broadcast_name_suffix: [/^[^"\\$\x00-\x1f]+$/, 'text like (US East), without ", \\ or $'],
  server_registry: [/^[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z0-9-]+(:[0-9]{1,5})?$/, 'a server registry’s address, like registry.example.com'],
  port: [/^[1-9][0-9]{3,4}$/, 'a number from 1024 to 55535'],
};
const TOP = ['ssh_login', 'site', 'release', 'rcon_password', 'broadcast_name_prefix', 'broadcast_name_suffix', 'server_registry'];
const PER_EXPERIENCE = ['ssh_login', 'release', 'rcon_password', 'port'];

export class Mistake extends Error {}

// [rc4l] A line's value without its quotes or a comment after it.
function valueOf(text) {
  const quoted = /^(["'])(.*?)\1\s*(#.*)?$/.exec(text);
  return quoted ? quoted[2] : text.replace(/(^|\s)#.*$/, '').trim();
}

// [rc4l] Node has no YAML reader, so this takes the part of YAML the template uses: "key: value" lines, with experiences and their settings indented under them.
export function parseServers(text) {
  const out = { ssh_login: '', site: '', release: '', rcon_password: '', broadcast_name_prefix: '', broadcast_name_suffix: '', server_registry: '', experiences: [] };
  const seen = new Set();
  let inList = false, idIndent = 0, current = null;
  text.replace(/^\uFEFF/, '').split(/\r?\n/).forEach((raw, i) => {
    const wrong = (why) => { throw new Mistake(`servers.yaml, line ${i + 1}: ${why}`); };
    if (!raw.trim() || raw.trim().startsWith('#')) return;
    if (/^ *\t/.test(raw)) wrong('Use spaces at the start of the line, not a tab.');
    const indent = raw.search(/\S/), line = raw.trim();
    if (line.startsWith('- ')) wrong(`Leave out the dash: ${line.slice(2).replace(/:.*/, '')}:`);
    const at = /^([^\s:#]+)\s*:(?:\s+(.*))?$/.exec(line);
    if (!at) wrong(/^[^\s:]+$/.test(line) ? `Put a colon after it: ${line}:` : `This should look like "key: value", but it says "${line}".`);
    const key = at[1], value = valueOf(at[2] ?? '');

    const setting = (target, allowed, where) => {
      if (!allowed.includes(key)) wrong(`"${key}" isn't a setting ${where}. You can use ${allowed.join(', ')}.`);
      const clean = key === 'site' ? value.toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '') : value.trim();
      if (clean && !RULES[key][0].test(clean)) wrong(`"${key}" should be ${RULES[key][1]}.`);
      if (key === 'port' && clean && (clean < 1024 || clean > 55535)) wrong(`"port" should be ${RULES.port[1]}.`);
      target[key] = clean;
    };

    if (indent === 0) {
      if (seen.has(key)) wrong(`"${key}" is here twice.`);
      seen.add(key);
      inList = key === 'experiences';
      current = null;
      idIndent = 0;
      if (inList && value) wrong('Put each experience on a line of its own under "experiences:".');
      if (!inList) setting(out, TOP, 'for the whole file');
      return;
    }
    if (!inList) wrong('This line starts with spaces, but it isn’t under "experiences:".');
    idIndent ||= indent;
    if (indent === idIndent) {
      if (value) wrong(`Put settings for ${key} on the lines under it.`);
      if (!ID.test(key)) wrong(`"${key}" isn't a name links can use. Use small letters, numbers and dashes.`);
      if (out.experiences.some((e) => e.id === key)) wrong(`${key} is here twice.`);
      current = { id: key, line: i + 1 };
      out.experiences.push(current);
      return;
    }
    if (!current || indent < idIndent) wrong('This line doesn’t start at the same place as the ones around it.');
    setting(current, PER_EXPERIENCE, `for ${current.id}`);
  });
  return out;
}

// [rc4l] Every experience with the top of the file filled in, checked to be complete.
export function settle(file) {
  if (!file.experiences.length) throw new Mistake('servers.yaml: There’s nothing under "experiences:" yet. Add one, like classicctf:');
  const ports = new Map();
  return file.experiences.map((e) => {
    const server = e.ssh_login || file.ssh_login, release = e.release || file.release;
    if (!server) throw new Mistake(`servers.yaml: Fill in "ssh_login" with ${RULES.ssh_login[1]}.`);
    if (!release) throw new Mistake('servers.yaml: Fill in "release". Pick one from https://github.com/rc4l/ForkUnderA/releases');
    if (e.port) {
      const spot = `${server} ${e.port}`;
      if (ports.has(spot)) throw new Mistake(`servers.yaml, line ${e.line}: ${e.id} and ${ports.get(spot)} can't share port ${e.port}.`);
      ports.set(spot, e.id);
    }
    const [entry, variant = ''] = e.id.split('/');
    return { id: e.id, entry, variant, server, release, rconPassword: e.rcon_password || file.rcon_password, port: e.port ? Number(e.port) : 0 };
  });
}

export function readSecrets(text) {
  const env = parseEnv(text.replace(/^\uFEFF/, ''));
  const key = env.SSH_KEY_FILE || '';
  if (/PRIVATE KEY/.test(key)) throw new Mistake('.env: SSH_KEY_FILE is where your key file is, not the key itself.');
  return { cloudflareToken: env.CLOUDFLARE_API_TOKEN || '', sshKeyFile: key.replace(/^~(?=[\\/])/, os.homedir()) };
}

// [rc4l] Makes what's missing from the templates, and returns the names of what it made.
export function setUp(root) {
  const made = [];
  for (const [name, template] of [['servers.yaml', 'servers.example.yaml'], ['.env', '.env.example']]) {
    if (fs.existsSync(path.join(root, name))) continue;
    fs.copyFileSync(path.join(root, template), path.join(root, name));
    made.push(name);
  }
  fs.mkdirSync(path.join(root, 'experiences'), { recursive: true });
  return made;
}
