// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 rc4l

// [rc4l] Everything on Cloudflare, through its own tool (wrangler): signing in, the storage bucket, the WADs in it, and the site.
import { spawn } from 'node:child_process';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Mistake } from './config.mjs';

const WRANGLER = '4.119.0';
const NAME = 'forkundera-links';
const BUCKET = 'forkundera-wads';
const WORKER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'worker.mjs');

// [rc4l] The page's threads need these on everything it loads, and a static site sends them from a _headers file.
const HEADERS = '/*\n  Cross-Origin-Opener-Policy: same-origin\n  Cross-Origin-Embedder-Policy: require-corp\n  Cross-Origin-Resource-Policy: same-origin\n';

// [rc4l] Runs a program, its output kept and returned with { quiet } and shown as it comes without.
export function run(command, args, { cwd, env, quiet = false, shell = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, shell, stdio: quiet ? ['inherit', 'pipe', 'pipe'] : 'inherit' });
    let out = '';
    child.stdout?.on('data', (d) => { out += d; });
    child.stderr?.on('data', (d) => { out += d; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, out }));
  });
}

// [rc4l] The Worker's settings: its own free address, or the site's play, page and wads paths, which leave whatever else is on that site alone.
export function workerConfig({ site, ownDomain }) {
  const routes = !site ? undefined : ownDomain ? [{ pattern: site, custom_domain: true }] : ['play', 'page', 'wads'].map((p) => `${site}/${p}/*`);
  return {
    name: NAME,
    main: WORKER,
    compatibility_date: '2026-01-01',
    assets: { directory: 'site', binding: 'ASSETS' },
    r2_buckets: [{ binding: 'WADS', bucket_name: BUCKET }],
    ...(routes && { routes }),
    workers_dev: !site,
    preview_urls: false,
  };
}

export class Cloudflare {
  constructor({ dir, token, say }) {
    Object.assign(this, { dir, say, tools: path.join(dir, 'tools') });
    this.env = { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_CACHE_DIR: path.join(dir, 'cache'), ...(token && { CLOUDFLARE_API_TOKEN: token }) };
    this.token = token;
  }

  wrangler(args, options) {
    return run(process.execPath, [path.join(this.tools, 'node_modules/wrangler/bin/wrangler.js'), ...args], { cwd: this.dir, env: this.env, ...options });
  }

  // [rc4l] Gets the tool once, signs in when there's no token and no earlier sign-in, and makes the bucket the first time.
  async begin() {
    fs.mkdirSync(this.tools, { recursive: true });
    let have = '';
    try { have = JSON.parse(fs.readFileSync(path.join(this.tools, 'node_modules/wrangler/package.json'), 'utf8')).version; } catch { /* not there yet */ }
    if (have !== WRANGLER) {
      this.say('Getting Cloudflare’s tool');
      fs.writeFileSync(path.join(this.tools, 'package.json'), '{ "private": true }');
      const { code, out } = await run('npm', ['install', '--no-audit', '--no-fund', `wrangler@${WRANGLER}`], { cwd: this.tools, quiet: true, shell: process.platform === 'win32' });
      if (code) throw new Error(`Couldn't get Cloudflare's tool.\n${out}`);
    }
    if (/not authenticated/i.test((await this.wrangler(['whoami'], { quiet: true })).out)) {
      if (this.token) throw new Mistake('.env: Cloudflare didn’t accept CLOUDFLARE_API_TOKEN.');
      this.say('Sign in to Cloudflare in your browser');
      if ((await this.wrangler(['login', '--use-keyring'])).code) throw new Error('The Cloudflare sign-in didn’t finish.');
    }
    // [rc4l] Someone with several accounts is asked for one by the tool itself, which it can only do where they can see it, and it remembers the answer.
    const look = await this.wrangler(['r2', 'bucket', 'info', BUCKET], { quiet: true });
    if (/More than one account/i.test(look.out)) await this.wrangler(['r2', 'bucket', 'list']);
    if (look.code) {
      const { code, out } = await this.wrangler(['r2', 'bucket', 'create', BUCKET], { quiet: true });
      if (/10042|enable R2/i.test(out)) throw new Mistake('Turn on R2 storage in your Cloudflare dashboard (https://dash.cloudflare.com/?to=/:account/r2), then run this again.');
      if (code && !/already (exists|own)/i.test(out)) throw new Error(`Couldn't make a place for WADs on Cloudflare.\n${out}`);
    }
  }

  // [rc4l] Puts the site online and returns its address; a name nobody uses yet gets a record of its own, and one already in use only has our paths added.
  async deploy({ site, ownDomain, first }) {
    const config = path.join(this.dir, 'wrangler.json'), report = path.join(this.dir, 'deploy.ndjson');
    fs.writeFileSync(path.join(this.dir, 'site', '_headers'), HEADERS);
    fs.writeFileSync(config, JSON.stringify(workerConfig({ site, ownDomain }), null, 2));
    fs.rmSync(report, { force: true });
    const { code, out } = await this.wrangler(['deploy', '--config', config], { quiet: !first, env: { ...this.env, WRANGLER_OUTPUT_FILE_PATH: report } });
    if (code) throw new Error(`Cloudflare didn't take the site.\n${out}`);
    if (site) return `https://${site}`;
    const { targets = [] } = fs.readFileSync(report, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).findLast((l) => l.type === 'deploy') ?? {};
    const address = targets.find((t) => t.includes('.workers.dev'));
    if (!address) throw new Error('Cloudflare didn’t say what the site’s address is.');
    return address.startsWith('http') ? address : `https://${address}`;
  }

  // [rc4l] Sends one WAD from a file of ours, whose path and name have nothing in them a tool could trip on.
  async upload(name, file) {
    const { code, out } = await this.wrangler(['r2', 'object', 'put', `${BUCKET}/${name.toLowerCase()}`, '--file', file, '--remote'], { quiet: true });
    if (code) throw new Error(`Couldn't upload ${name}.\n${out}`);
  }
}

// [rc4l] Whether nobody uses this name yet, so the site can have it to itself.
export async function isFree(site) {
  try { await dns.lookup(site); return false; } catch (e) { return ['ENOTFOUND', 'ENODATA'].includes(e.code); }
}

// [rc4l] The md5 of a WAD that's online, '' for one that isn't, or null when our Worker doesn't answer there.
export async function onlineMd5(address, name) {
  try {
    const res = await fetch(`${address}/wads/${encodeURIComponent(name.toLowerCase())}`, { method: 'HEAD' });
    return res.headers.get('x-forkundera') === 'wads' ? res.headers.get('x-md5') ?? '' : null;
  } catch { return null; }
}

// [rc4l] Waits for a new address to start answering, which can take Cloudflare a minute.
export async function untilOnline(address, seconds = 120) {
  for (const end = Date.now() + seconds * 1000; ;) {
    if (await onlineMd5(address, '-') !== null) return;
    if (Date.now() > end) throw new Error(`${address} isn't answering yet. Try again in a few minutes.`);
    await new Promise((r) => setTimeout(r, 3000));
  }
}
