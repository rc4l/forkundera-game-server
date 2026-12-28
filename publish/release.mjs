// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 rc4l

// [rc4l] A ForkUnderA release: whether links can use it, its web page, its built-in experiences and its lists.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Mistake } from './config.mjs';
import { md5, readList } from './experience.mjs';
import { readZip } from './zip.mjs';

const REPO = 'rc4l/ForkUnderA';
const IMAGE = 'rc4l/forkundera-game-server';
// [rc4l] Cloudflare takes no page file over 25 MiB, so a bigger one is kept gzipped as <name>.gz, which the Worker sends as it is.
export const MAX_PAGE_FILE = 25 * 1024 * 1024;
const PICK = `Pick one from https://github.com/${REPO}/releases`;

export const imageOf = (release) => `ghcr.io/${IMAGE}:engine-${release}`;

async function ask(url, options) {
  try { return await fetch(url, options); } catch (e) { throw new Error(`Couldn't reach ${new URL(url).host}: ${e.cause?.message ?? e.message}`); }
}

// [rc4l] A file of the release's source, or null when it has none by that name.
async function source(release, file) {
  const res = await ask(`https://raw.githubusercontent.com/${REPO}/${release}/${file}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${file}.`);
  return res.text();
}

// [rc4l] Stops at a release with no server image to run.
export async function checkServer(release) {
  const token = (await (await ask(`https://ghcr.io/token?scope=repository:${IMAGE}:pull`)).json()).token;
  const res = await ask(`https://ghcr.io/v2/${IMAGE}/manifests/engine-${release}`, { method: 'HEAD', headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.v2+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json' } });
  if (!res.ok) throw new Mistake(`${release} has no server to run. ${PICK}`);
}

// [rc4l] Puts the release's web page in dir unless it is there, having checked the release has all that a link needs; the folder gets its name last, so a stopped download is never taken for a whole one.
export async function getPage(release, dir) {
  if (fs.existsSync(dir)) return;
  const res = await ask(`https://github.com/${REPO}/releases/download/${release}/ForkUnderA-${release}-web.zip`);
  if (res.status === 404) {
    const known = (await ask(`https://github.com/${REPO}/releases/tag/${release}`)).ok;
    throw new Mistake(known ? `${release} can't open links, because it has no web page. ${PICK}` : `There's no release called ${release}. ${PICK}`);
  }
  if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${release}'s web page.`);
  const files = readZip(Buffer.from(await res.arrayBuffer()));
  if (!files.some((f) => f.name === 'experience.js')) throw new Mistake(`${release} is too old to open links. ${PICK}`);
  await checkServer(release);
  const part = `${dir}.part`;
  fs.rmSync(part, { recursive: true, force: true });
  for (const f of files) {
    const to = path.join(part, f.name);
    if (!to.startsWith(part + path.sep)) throw new Error(`${release}'s web page has a file outside its folder.`);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    const data = f.read();
    if (data.length > MAX_PAGE_FILE) fs.writeFileSync(`${to}.gz`, zlib.gzipSync(data, { level: 9 }));
    else fs.writeFileSync(to, data);
  }
  fs.renameSync(part, dir);
}

// [rc4l] The release's lists: games that are free to share, copies of ones that aren't, and the mirrors servers download from.
export async function getLists(release) {
  const [free, paid, sites] = await Promise.all(['iwadallowlist', 'iwadversions', 'waddownloadsites'].map((n) => source(release, `config/${n}.txt`)));
  if (!free || !paid || !sites) throw new Mistake(`${release} is too old to open links. ${PICK}`);
  return { free: readList(free), paid: readList(paid), mirrors: sites.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#')).map((l) => l.trim().split(/\s+/)[0]) };
}

// [rc4l] A built-in experience as this release has it, or null.
export async function getBuiltIn(release, id, choose) {
  const [entry] = id.split('/');
  const text = await source(release, `catalogue/${entry}/addon.json`);
  if (!text) return null;
  const picked = choose(id, JSON.parse(text));
  return { ...picked, config: await source(release, `catalogue/${entry}/${picked.cfg}`) ?? '' };
}

// [rc4l] The file with this md5 from the first mirror that has it, asked by its name and both its cases, as the server's container does.
export async function download({ name, sum }, mirrors, max) {
  for (const mirror of mirrors) {
    for (const spelling of new Set([name, name.toLowerCase(), name.toUpperCase()])) {
      try {
        const res = await fetch(`${mirror.replace(/\/$/, '')}/${encodeURIComponent(spelling)}`, { signal: AbortSignal.timeout(20 * 60 * 1000) });
        if (!res.ok || Number(res.headers.get('content-length')) > max) { await res.body?.cancel(); continue; }
        const data = Buffer.from(await res.arrayBuffer());
        if (md5(data) === sum) return data;
      } catch { /* the next mirror may have it */ }
    }
  }
  return null;
}
