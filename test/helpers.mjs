// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 rc4l

// [rc4l] What more than one test needs.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { Host } from '../publish/host.mjs';
import { compare } from '../publish.mjs';

// [rc4l] A WAD holding these empty lumps.
export function wad(lumps, magic = 'PWAD') {
  const head = Buffer.alloc(12), dir = Buffer.alloc(lumps.length * 16);
  head.write(magic, 0, 'latin1'); head.writeInt32LE(lumps.length, 4); head.writeInt32LE(12, 8);
  lumps.forEach((n, i) => dir.write(n, i * 16 + 8, 'latin1'));
  return Buffer.concat([head, dir]);
}

// [rc4l] A zip of { name: data }, each packed, or put in as it is and labelled with another method.
export function zip(files, method = 8) {
  const parts = [], central = [];
  let at = 0;
  for (const [name, data] of Object.entries(files)) {
    const packed = method === 8 ? zlib.deflateRawSync(data) : data, n = Buffer.from(name);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(method, 8); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(method, 10); c.writeUInt32LE(packed.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(local, n, packed); central.push(c, n); at += 30 + n.length + packed.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]);
}

const FAKES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fakes');
export const FILES = 'https://games.example.com/wads';

// [rc4l] A server host that is a folder on this computer, with stand-ins for docker, root and the firewall unless told otherwise; host.sh and on-host.sh are the real ones.
export class Here extends Host {
  constructor(dir, fakes = true) { super('here'); this.dir = dir; this.fakes = fakes; }
  start(command) {
    const posix = (p) => (process.platform === 'win32' ? p.replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`).replaceAll('\\', '/') : p);
    const home = posix(this.dir);
    return spawn(process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash', ['-c', `export ${this.fakes ? `PATH=${posix(FAKES)}:$PATH FAKE=${home}/fake` : 'FAKE='} HOME=${home} FUA_ROOT=${home}/root; ${command}`], { stdio: ['pipe', 'pipe', 'inherit'] });
  }
}

export const want = (id, more = {}) => { const [entry, variant = ''] = id.split('/'); return { id, entry, variant, server: 'here', release: 'v1', name: '', port: 0, sends: { 'addon.json': '{}', 'server.cfg': '' }, mark: 'm1', page: { name: id }, ...more }; };

// [rc4l] One run of the command against the host: what it planned, and what happened to each.
export async function publishTo(host, wanted, files, imageOf = (release) => `img:${release}`) {
  const now = await host.look();
  const { plan, stops } = compare(wanted, new Map([['here', now]]), files);
  const happened = [], notes = [];
  const starts = plan.filter((p) => p.change).map((p) => ({ ...p, image: imageOf(p.release), files, record: { id: p.id, release: p.release, port: p.port, mark: p.mark, files, page: p.page } }));
  if (starts.length || stops.length) await host.change({ starts, stops, rconPassword: 'hunter2' }, { onStep: (what, id, detail) => what !== 'starting' && happened.push([what, id, detail].filter(Boolean).join(' ')), onNote: (l) => notes.push(l) });
  return { plan: Object.fromEntries(plan.map((p) => [p.id, p.change])), ports: Object.fromEntries(plan.map((p) => [p.id, p.port])), happened, notes: notes.join('\n') };
}

// [rc4l] Keeps what is written on the terminal from now on, except the test runner's own reports, which go the same way as bytes.
export function onScreen(t) {
  const shown = [], write = process.stdout.write.bind(process.stdout);
  t.mock.method(process.stdout, 'write', (text, ...rest) => (typeof text === 'string' ? !!shown.push(text) : write(text, ...rest)));
  return shown;
}
