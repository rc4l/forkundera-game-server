// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 rc4l

// [rc4l] A server host over ssh: what it's running, and the script that changes it.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// [rc4l] What a host says about itself, without needing root: its address, the ports in use, and the servers this command made (on-host.sh keeps a record of each, which can hold a \n that some shells' echo would break the line at).
export const LOOK = `R=\${FUA_ROOT:-/opt/forkundera-game-server}
echo "@@machine $(cat /etc/machine-id 2>/dev/null)"
echo "@@ip $(curl -fsS --max-time 8 https://api.ipify.org 2>/dev/null)"
for d in "$R"/instances/*/; do [ -d "$d" ] && echo "@@port $(basename "$d" | sed 's/.*-//')"; done
ss -Htuln 2>/dev/null | awk '{print $5}' | sed 's/.*:/@@port /' | sort -u
if up=$(docker ps --format '{{.Names}}' 2>/dev/null || sudo -n docker ps --format '{{.Names}}' 2>/dev/null); then echo "@@docker"; for n in $up; do echo "@@up $n"; done; fi
for f in "$R"/published/*; do [ -f "$f" ] && printf '@@record %s %s\\n' "$(basename "$f")" "$(tr '\\n' ' ' < "$f")"; done
for f in "$R"/stopped/*; do [ -f "$f" ] && echo "@@stopped $(basename "$f")"; done
true
`;

// [rc4l] LOOK's answer read: each record is its JSON, then the game file the server started on.
export function readLook(out) {
  const host = { machine: '', ip: '', ports: new Set(), records: [] };
  const up = new Set(), stopped = new Set();
  let canTell = false;
  for (const line of out.split(/\r?\n/)) {
    const at = /^@@(\w+) ?(.*)$/.exec(line);
    if (!at) continue;
    const [, what, rest] = at;
    if (what === 'machine' || what === 'ip') host[what] = rest.trim();
    if (what === 'port' && /^\d+$/.test(rest)) host.ports.add(Number(rest));
    if (what === 'docker') canTell = true;
    if (what === 'up') up.add(rest.trim());
    if (what === 'stopped') stopped.add(rest.trim());
    if (what === 'record') {
      const cut = rest.indexOf(' '), end = rest.lastIndexOf('}') + 1;
      host.records.push({ instance: rest.slice(0, cut), ...JSON.parse(rest.slice(cut + 1, end)), loaded: rest.slice(end).trim() });
    }
  }
  for (const r of host.records) r.running = canTell ? up.has(`fua-${r.instance}`) : !stopped.has(r.instance);
  return host;
}

// [rc4l] Runs the script it's sent from a file, since bash reads one that is still arriving a byte at a time, which is slow with an IWAD in it.
export const RUN = `bash -c 'f=$(mktemp) && cat > "$f" && bash "$f"; r=$?; rm -f "$f"; exit $r'`;

const quote = (text) => `'${String(text).replaceAll("'", "'\\''")}'`;

// [rc4l] The first port from 10666 up that nothing on the host has, nor its browser players' port 10000 above.
export function freePort(taken) {
  let port = 10666;
  while (taken.has(port) || taken.has(port + 10000)) port++;
  return port;
}

// [rc4l] The commands on-host.sh runs, in order: each server to start, then the ones to stop.
export function steps({ starts, stops, pauses = [], restarts = [], rconPassword }) {
  const lines = ['cd "$(dirname "$0")" || exit 1', `export FUA_RCON=${quote(rconPassword)}`, '. ./on-host.sh'];
  for (const s of starts) {
    const args = [s.entry, '--port', s.port, '--image', s.image];
    if (s.files) args.push('--files', s.files);
    if (s.variant) args.push('--variant', s.variant);
    if (s.name) args.push('--name', s.name);
    if (s.registry) args.push('--registry', s.registry);
    if (s.game) args.push('--iwad', `iwads/${s.game.name}`);
    args.push('--experience', `experiences/${s.instance}`);
    lines.push(`start_server ${[s.id, s.instance, JSON.stringify(s.record), ...args].map(quote).join(' ')}`);
  }
  for (const [what, list] of Object.entries({ stop_server: stops, pause_server: pauses, restart_server: restarts })) for (const s of list) lines.push(`${what} ${quote(s.id)} ${quote(s.instance)}`);
  return `${lines.join('\n')}\n`;
}

// [rc4l] One script that unpacks everything in a folder only this user can read and runs the steps as root, or says it needs a password for that.
export function bundle(files) {
  const lines = ['umask 077', 'D=$(mktemp -d "$HOME/.forkundera-publish.XXXXXX") || exit 1', 'cd "$D" || exit 1'];
  for (const [name, data] of Object.entries(files)) {
    if (name.includes('/')) lines.push(`mkdir -p ${quote(path.posix.dirname(name))}`);
    lines.push(`base64 -d > ${quote(name)} <<'FUA'`, Buffer.from(data).toString('base64').replace(/.{1,76}/g, '$&\n').trimEnd(), 'FUA');
  }
  lines.push('if [ "$(id -u)" = 0 ]; then bash "$D/run.sh" </dev/null', 'elif sudo -n true 2>/dev/null; then sudo -n bash "$D/run.sh" </dev/null', 'else echo "@@password $D"; exit 0; fi', 'cd /; rm -rf "$D"', '');
  return lines.join('\n');
}

export class Host {
  constructor(target, sshKeyFile) {
    this.target = target;
    this.options = ['-o', 'ConnectTimeout=20', ...(sshKeyFile ? ['-i', sshKeyFile, '-o', 'IdentitiesOnly=yes'] : [])];
  }

  start(command, tty) {
    return spawn('ssh', [...this.options, ...(tty ? ['-t'] : []), this.target, command], { stdio: [tty ? 'inherit' : 'pipe', 'pipe', 'inherit'] });
  }

  // [rc4l] Runs a script there; ssh asks for its own passwords on the terminal, and onLine hears each line as it comes.
  ssh(command, { input, tty = false, onLine = () => {} } = {}) {
    return new Promise((resolve, reject) => {
      const child = this.start(command, tty);
      let out = '', rest = '';
      child.stdout.on('data', (d) => {
        out += d;
        const lines = (rest + d).split(/\r?\n/);
        rest = lines.pop();
        lines.forEach(onLine);
        if (tty && rest && !rest.startsWith('@@')) { process.stdout.write(rest); rest = ''; }
      });
      child.on('error', (e) => reject(e.code === 'ENOENT' ? new Error('This needs ssh, which this computer doesn’t have.') : e));
      child.on('close', (code) => { if (rest) onLine(rest); resolve({ code, out }); });
      if (!tty) { child.stdin.on('error', () => {}); child.stdin.end(input ?? ''); }
    });
  }

  async look() {
    const { code, out } = await this.ssh('sh -s', { input: LOOK });
    if (code) throw new Error(`Couldn't sign in to ${this.target}. Does "ssh ${this.target}" work?`);
    return readLook(out);
  }

  // [rc4l] Starts and stops what's asked, telling onStep of each ('starting', 'running', 'kept', 'failed', 'stopped'), and onNote of the rest.
  async change(work, { onStep, onNote }) {
    const files = { 'run.sh': steps(work), 'host.sh': fs.readFileSync(path.join(HERE, '..', 'host.sh'), 'utf8').replaceAll('\r', ''), 'on-host.sh': fs.readFileSync(path.join(HERE, 'on-host.sh'), 'utf8').replaceAll('\r', '') };
    for (const s of work.starts) for (const [name, data] of Object.entries(s.sends)) files[`experiences/${s.instance}/${name}`] = data;
    for (const { game } of work.starts) if (game) files[`iwads/${game.name}`] = game.data;
    let asks = '';
    const onLine = (line) => {
      const at = /^@@(\w+) ?(.*)$/.exec(line);
      if (!at) return onNote(line);
      if (at[1] === 'password') { asks = at[2]; return undefined; }
      const [id, detail = ''] = at[2].split(' ');
      return onStep(at[1], id, detail);
    };
    let { code } = await this.ssh(RUN, { input: bundle(files), onLine });
    if (!code && /^\/[\w./-]+$/.test(asks)) ({ code } = await this.ssh(`sudo bash ${asks}/run.sh; rm -rf ${asks}`, { tty: true, onLine }));
    if (code) throw new Error(`Lost the connection to ${this.target}.`);
  }
}

// [rc4l] Changes whenever anything a server starts with does; the password goes in slowly hashed, since the record it's kept in can be read by anyone on the host.
export function fingerprint(parts, rconPassword) {
  const slow = rconPassword ? crypto.scryptSync(rconPassword, 'forkundera-links', 32).toString('hex') : '';
  return crypto.createHash('sha256').update(JSON.stringify([parts, slow])).digest('hex');
}
