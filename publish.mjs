#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 rc4l

// [rc4l] Puts every experience in servers.yaml online: its WADs and page on Cloudflare, its server on a host you can ssh to, and a link to it.
//
//   node publish.mjs
//   node publish.mjs stop [name...]
//   node publish.mjs restart [name...]
//
// [rc4l] The first run makes servers.yaml and .env to fill in. After that, run it whenever you change them: only what changed is restarted.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import * as cloudflareParts from './publish/cloudflare.mjs';
import { Mistake, parseServers, readSecrets, setUp, settle } from './publish/config.mjs';
import { MAX_WAD, choose, isFreeGame, isPaidGame, listName, md5, ownGame, playsOwnLevels, readExperience, startingIni } from './publish/experience.mjs';
import { Host, fingerprint, freePort } from './publish/host.mjs';
import { playPage } from './publish/page.mjs';
import * as reachParts from './publish/reach.mjs';
import * as releaseParts from './publish/release.mjs';

const changedWad = (id, name) => `${id}: ${name} has changed, but servers may still need the one that's online. Give the new one a new name.`;
const oncePer = (make) => { const made = new Map(); return (key) => { if (!made.has(key)) made.set(key, make(key)); return made.get(key); }; };

// [rc4l] The page's experience block (ForkUnderA's web/experience.js). On its own levels, players need the very game the server started on, so a server without the paid one has everyone on its Freedoom.
export function pageData(record, loaded) {
  const { name, files, iwad, ownLevels, connect, ini } = record.page;
  const game = ownLevels && loaded ? loaded : iwad;
  return { name, connect, iwad: game, freedoom: !ownLevels || game !== iwad || /^free/.test(iwad), files, ...(ini ? { ini } : {}) };
}

// [rc4l] What to do with each experience, and which servers to stop: ones this command made that the file no longer has. `files` is where the WADs will be, or '' without a site.
export function compare(wanted, hosts, files) {
  for (const w of wanted.filter((x) => x.port)) {
    const host = hosts.get(w.server), old = host.records.find((r) => r.id === w.id);
    if (host.ports.has(w.port) && old?.port !== w.port) throw new Mistake(`${w.id}: Something else on ${w.server} is using port ${w.port}.`);
    host.ports.add(w.port);
  }
  const plan = wanted.map((w) => {
    const host = hosts.get(w.server), old = host.records.find((r) => r.id === w.id);
    const port = w.port || old?.port || freePort(host.ports);
    host.ports.add(port).add(port + 10000);
    let change = '';
    if (!old) change = 'new';
    else if (old.release !== w.release) change = `${old.release} → ${w.release}`;
    else if (old.mark !== w.mark || old.port !== port || old.files !== files) change = 'settings changed';
    else if (!old.running) change = 'stopped, will start again';
    return { ...w, port, instance: `${w.id.replace('/', '-')}-${port}`, old, change };
  });
  const stops = [];
  for (const host of new Set(hosts.values())) for (const r of host.records) if (!wanted.some((w) => hosts.get(w.server) === host && w.id === r.id)) stops.push({ host, id: r.id, instance: r.instance });
  return { plan, stops };
}

// [rc4l] Stops or restarts the servers this command made, all of them or the ones named, without looking at what the file says about them. Returns whether every one did.
async function control(command, names, { servers, link, say, agrees }) {
  const hosts = [];
  let ok = true;
  for (const server of servers) {
    const to = link(server);
    try {
      const host = await to.look();
      if (!host.machine || !hosts.some((h) => h.machine === host.machine)) hosts.push({ ...host, to });
    } catch (e) { ok = false; say(`  ${e.message}`); }
  }
  const all = hosts.flatMap((h) => h.records), unknown = names.find((n) => !all.some((r) => r.id === n));
  if (unknown) throw new Mistake(`${unknown} isn't one of your game servers.${all.length ? ` You have ${all.map((r) => r.id).join(', ')}.` : ''}`);
  const picked = (r) => (names.length ? names.includes(r.id) : command === 'restart' || r.running);
  const width = Math.max(0, ...all.map((r) => r.id.length)) + 3;
  const row = (id, text) => say(`  ${id.padEnd(width)}${text}`);
  if (!all.some(picked)) { say('No game servers are running.'); return ok; }
  say();
  for (const r of all.filter(picked)) row(r.id, command === 'stop' ? 'will be stopped' : 'will be restarted');
  say('\nThis disconnects anyone playing on them.');
  if (!await agrees()) return true;
  say();
  for (const { to, records } of hosts) {
    const work = { starts: [], stops: [], pauses: [], restarts: [], rconPassword: '' }, waiting = new Set(records.filter(picked).map((r) => r.id)), notes = [];
    work[command === 'stop' ? 'pauses' : 'restarts'] = records.filter(picked);
    if (!waiting.size) continue;
    await to.change(work, { onNote: (line) => notes.push(line), onStep: (what, id) => { if (what !== 'failed') waiting.delete(id); row(id, what === 'failed' ? `didn’t ${command}` : what); } });
    if (waiting.size) { ok = false; say(`\n${notes.join('\n')}`); }
  }
  return ok;
}

async function askPerson(question) {
  const ask = readline.createInterface({ input: process.stdin, output: process.stdout });
  try { return await ask.question(question); } finally { ask.close(); }
}

// [rc4l] The whole run, from the folder the files are in; the rest is what it talks to, which its test stands in for. Returns whether every server started.
export async function main(root, { command = '', names = [], say = (text = '') => console.log(text), ask = askPerson, askServer = reachParts.askServer, ServerHost = Host, cloudflare: { Cloudflare, isFree, onlineMd5, untilOnline } = cloudflareParts, releases: { checkServer, download, getLists, getPage, imageOf } = releaseParts } = {}) {
  if (command && !['stop', 'restart'].includes(command)) throw new Mistake(`There's no "${command}" command. You can use stop or restart.`);
  const made = setUp(root);
  if (made.includes('servers.yaml')) {
    say(`Made ${made.join(' and ')}. Fill in servers.yaml, then run this again.`);
    return true;
  }
  const file = parseServers(fs.readFileSync(path.join(root, 'servers.yaml'), 'utf8'));
  const secrets = readSecrets(fs.readFileSync(path.join(root, '.env'), 'utf8'));
  if (secrets.sshKeyFile && !fs.existsSync(secrets.sshKeyFile)) throw new Mistake(`.env: There's no key file at ${secrets.sshKeyFile}.`);

  const work = path.join(root, '.publish'), site = path.join(work, 'site'), stateFile = path.join(work, 'state.json');
  fs.mkdirSync(path.join(work, 'wads'), { recursive: true });
  fs.mkdirSync(path.join(site, 'page'), { recursive: true });
  const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : { site: '', servers: [] };
  const save = () => fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
  const link = (server) => new ServerHost(server, secrets.sshKeyFile);
  const agrees = async () => {
    const yes = /^y(es)?$/i.test((await ask('Go ahead? (y/n) ')).trim());
    if (!yes) say('Nothing was changed.');
    return yes;
  };
  if (command) return control(command, names, { servers: new Set([file.ssh_login, ...file.experiences.map((e) => e.ssh_login), ...state.servers].filter(Boolean)), link, say, agrees });
  const listed = settle(file);
  // [rc4l] Without a site there is no web build: servers and players get their WADs from the mirrors, and Cloudflare is left alone.
  const address = file.site && `https://${file.site}`, online = address && `${address}/wads`;

  // [rc4l] Everything that can be wrong is found before anything is changed.
  say('Checking everything first');
  const page = (release) => getPage(release, path.join(site, 'page', release));
  const server = oncePer(checkServer), lists = oncePer(getLists);
  const wads = new Map();
  // [rc4l] One file to have online, under a name no other has, kept here until it's sent.
  const share = async (id, name, sum) => {
    const low = name.toLowerCase(), twin = wads.get(low);
    if (twin && twin.sum !== sum) throw new Mistake(`${id} and ${twin.id} each have a different ${name}. Rename one of them.`);
    if (twin) return;
    const there = await onlineMd5(address, low);
    if (there && there !== sum) throw new Mistake(changedWad(id, name));
    wads.set(low, { id, sum, name, online: there === sum, file: `wads/${sum}` });
  };
  const keep = (sum, data) => {
    const kept = path.join(work, 'wads', sum);
    if (!fs.existsSync(kept)) { fs.writeFileSync(`${kept}.part`, data); fs.renameSync(`${kept}.part`, kept); }
  };
  const wad = async (f, folder, release, id) => {
    const mine = path.join(folder.wads, f.name);
    let data, sum = (f.md5 ?? '').toLowerCase();
    if (fs.existsSync(mine)) {
      if (address && fs.statSync(mine).size > MAX_WAD) throw new Mistake(`${id}: ${f.name} is over 315 MB, which is more than Cloudflare's tool can send.`);
      data = fs.readFileSync(mine);
      const own = md5(data);
      if (sum && sum !== own) throw new Mistake(`${id}: The ${f.name} in experiences/${id.split('/')[0]}/wads isn't the one addon.json asks for. Replace it, or change its md5 in addon.json to ${own}.`);
      sum = own;
    }
    if (!sum) throw new Mistake(`${id}: Put ${f.name} in experiences/${id.split('/')[0]}/wads.`);
    if (!address && data && !await download({ name: f.name, sum }, (await lists(release)).mirrors, Infinity)) throw new Mistake(`${id}: No mirror has ${f.name}, so players could only get it from a site. Fill in "site" in servers.yaml to host this one.`);
    const kept = path.join(work, 'wads', sum);
    if (!data && fs.existsSync(kept)) data = fs.readFileSync(kept);
    if (!data) {
      say(`  Getting ${f.name}`);
      data = await download({ name: f.name, sum }, [...(address ? [online] : []), ...(await lists(release)).mirrors], address ? MAX_WAD : Infinity);
      if (!data) throw new Mistake(`${id}: No mirror has ${f.name}. If you have it, put it in experiences/${id.split('/')[0]}/wads${address ? '' : ' and fill in "site" in servers.yaml'}.`);
    }
    if (address) {
      if (isPaidGame(f.name, data, await lists(release))) throw new Mistake(`${id}: ${f.name} is a game people have to buy, so it can't go online.`);
      await share(id, f.name, sum);
    }
    keep(sum, data);
    return { name: f.name, sum, data };
  };

  const wanted = [];
  for (const e of listed) {
    await (address ? page : server)(e.release);
    const folder = readExperience(root, e.entry), { addon, configs } = folder, x = choose(e.id, addon);
    if (!x.iwad) throw new Mistake(`${e.id}: addon.json needs an "iwad", like "doom2.wad".`);
    const has = (...names) => names.some((n) => fs.existsSync(path.join(site, 'page', e.release, n)));
    const game = ownGame(root, addon.iwad), files = [];
    // [rc4l] A free game the page doesn't carry goes online with the WADs, as nobody can be asked for it.
    const brings = address && (await lists(e.release)).free.some(([n]) => n === x.iwad) && !has(`data/${x.iwad}`, `data/${x.iwad}.gz`);
    const ini = x.ini && startingIni(root, e.entry, x.ini);
    if (address && (brings || ini) && !has('ini.js')) throw new Mistake(`${e.id}: Links to ${e.release} can't ${ini ? 'start players on an ini' : `load ${x.iwad}`}. Use a newer release.`);
    if (brings && !game) throw new Mistake(`${e.id}: Put ${x.iwad} in the iwads folder.`);
    if (brings && !isFreeGame(x.iwad, game.data, (await lists(e.release)).free)) throw new Mistake(`${e.id}: The ${x.iwad} in the iwads folder isn't a version ${e.release} knows is free.`);
    for (const f of x.files) files.push(await wad(f, folder, e.release, e.id));
    const inWads = fs.existsSync(folder.wads) ? fs.readdirSync(folder.wads) : [];
    if (inWads.some((f) => f.toLowerCase() === x.iwad)) throw new Mistake(`${e.id}: ${x.iwad} is an IWAD, so move it from experiences/${e.entry}/wads to the iwads folder.`);
    for (const f of inWads) if (!JSON.stringify(addon).toLowerCase().includes(`"${f.toLowerCase()}"`)) say(`  ${e.id}: ${f} isn't in addon.json, so it won't load.`);
    const config = configs[x.cfg];
    if (config === undefined) throw new Mistake(`experiences/${e.entry} needs a ${x.cfg} that says how it plays.`);
    const sums = new Map(files.map((f) => [f.name, f.sum]));
    const fill = (list) => list?.map((f) => (sums.has(f.name) ? { ...f, md5: sums.get(f.name) } : f));
    const sends = { 'addon.json': JSON.stringify({ ...addon, files: fill(addon.files), variants: addon.variants?.map((v) => ({ ...v, files: fill(v.files) })) }), ...configs };
    const linked = files.map((f) => ({ name: f.name, url: `/wads/${f.name.toLowerCase()}`, size: f.data.length }));
    if (brings) {
      const sum = md5(game.data);
      await share(e.id, x.iwad, sum);
      keep(sum, game.data);
      linked.unshift({ name: x.iwad, url: `/wads/${x.iwad}`, size: game.data.length });
    }
    const around = [file.broadcast_name_prefix, file.broadcast_name_suffix], name = listName(x.name, config, ...around);
    wanted.push({
      ...e, sends, name, registry: file.server_registry, iwad: x.iwad, game,
      page: address && { name: x.name, iwad: x.iwad, ownLevels: playsOwnLevels({ map: x.map, config, files: files.map((f) => f.data) }), files: linked, ...(ini ? { ini } : {}) },
      mark: fingerprint([x, sends, ...(address && ini ? [ini] : []), ...(game ? [md5(game.data)] : []), ...(around.some(Boolean) ? [name] : []), ...(file.server_registry ? [{ registry: file.server_registry }] : [])], file.rcon_password),
    });
  }

  // [rc4l] Every host in the file, and any this command has put servers on before, whose lines may be gone.
  const hosts = new Map(), links = new Map(), unreachable = new Set();
  for (const server of new Set([...listed.map((e) => e.server), ...state.servers])) {
    links.set(server, link(server));
    const inUse = listed.some((e) => e.server === server);
    try {
      const host = Object.assign(await links.get(server).look(), { server });
      const same = host.machine && [...hosts.values()].find((h) => h.machine === host.machine);
      if (inUse) hosts.set(server, same || host);
      else if (!same) hosts.set(server, host);
      if (inUse && !host.ip) throw new Error(`Couldn't find ${server}'s address on the internet.`);
    } catch (e) {
      if (inUse) throw e;
      unreachable.add(server);
      say(`  Couldn't look for old servers on ${server}: ${e.message}`);
    }
  }

  const { plan, stops } = compare(wanted, hosts, online);
  const width = Math.max(...[...plan, ...stops].map((p) => p.id.length)) + 3;
  const row = (id, text) => say(`  ${id.padEnd(width)}${text}`);
  const changed = plan.filter((p) => p.change);
  say();
  for (const p of plan) row(p.id, p.change || 'no change');
  for (const s of stops) row(s.id, 'will be stopped');
  say();
  if (changed.length || stops.length) {
    if (changed.some((p) => p.old) || stops.length) say('Updating disconnects anyone playing on those servers.');
    if (!await agrees()) return true;
    say();
  }

  // [rc4l] The site always shows what servers are running: a link's page is made from its server's own record, so one that stays on its old version keeps its old page, but always at the host's address of today.
  const at = (p, port) => `${hosts.get(p.server).ip}:${port}`;
  const asItWas = (p) => ({ record: { ...p.old, page: { ...p.old.page, connect: at(p, p.old.port) } }, loaded: p.old.loaded });
  const now = new Map(plan.map((p) => {
    if (!p.change) return [p.id, asItWas(p)];
    const record = { id: p.id, release: p.release, port: p.port, mark: p.mark, files: '', page: { ...p.page, connect: at(p, p.port) } };
    return [p.id, { record, loaded: p.old?.release === p.release ? p.old.loaded : '' }];
  }));
  let shown = '', first = false;
  const show = async () => {
    fs.rmSync(path.join(site, 'play'), { recursive: true, force: true });
    const pages = {};
    for (const [id, { record, loaded }] of now) {
      await page(record.release);
      pages[id] = playPage(fs.readFileSync(path.join(site, 'page', record.release, 'index.html'), 'utf8'), record.release, pageData(record, loaded));
      const to = path.join(site, 'play', `${id}.html`);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, pages[id]);
    }
    for (const release of fs.readdirSync(path.join(site, 'page'))) if (![...now.values()].some((n) => n.record.release === release) && !plan.some((p) => p.old?.release === release)) fs.rmSync(path.join(site, 'page', release), { recursive: true, force: true });
    if (JSON.stringify(pages) === shown) return;
    await cloudflare.deploy({ site: file.site, ownDomain: state.ownDomain, first });
    shown = JSON.stringify(pages);
    first = false;
  };

  const cloudflare = new Cloudflare({ dir: work, token: secrets.cloudflareToken, say });
  if (address) {
    await cloudflare.begin();
    if (state.site !== file.site) { Object.assign(state, { site: file.site, ownDomain: await isFree(file.site) }); first = true; }
    say('Updating the site');
    await show();
    save();
    await untilOnline(address);
    for (const w of wads.values()) {
      if (w.online) continue;
      const there = await onlineMd5(address, w.name);
      if (there === w.sum) continue;
      if (there) throw new Mistake(changedWad(w.id, w.name));
      say(`Uploading ${w.name}`);
      await cloudflare.upload(w.name, w.file);
    }
  }

  let failed = '';
  for (const host of new Set(hosts.values())) {
    const starts = changed.filter((p) => hosts.get(p.server) === host);
    const ends = stops.filter((s) => s.host === host);
    const waiting = new Set(starts.map((s) => s.id)), notes = [];
    if (!failed && (starts.length || ends.length)) {
      if (!state.servers.includes(host.server)) { state.servers.push(host.server); save(); }
      say();
      for (const s of starts) now.get(s.id).record.files = online;
      await links.get(host.server).change({ starts: starts.map((s) => ({ ...s, image: imageOf(s.release), files: online, record: now.get(s.id).record })), stops: ends, rconPassword: file.rcon_password }, {
        onNote: (line) => notes.push(line),
        onStep: (what, id, loaded) => {
          if (what === 'running') { waiting.delete(id); now.get(id).loaded = loaded; }
          if (what === 'kept' || what === 'failed') failed = id;
          const { iwad } = starts.find((s) => s.id === id) ?? {};
          if (what !== 'starting') row(id, { running: loaded && loaded.toLowerCase() !== iwad ? `running on ${loaded}, because there’s no ${iwad} in the iwads folder` : 'running', stopped: 'stopped', kept: 'didn’t start, so it’s back as it was', failed: 'didn’t start' }[what]);
        },
      });
      if (failed) say(`\n${notes.join('\n')}`);
      else if (waiting.size) throw new Error(`Couldn't change ${host.server}.\n${notes.join('\n')}`);
    }
    // [rc4l] One that failed, or that a failure kept from being reached, goes on running what it had, which has no page if it was started without a site.
    for (const id of waiting) {
      const p = plan.find((x) => x.id === id);
      if (p.old && (p.old.files || !address)) now.set(id, asItWas(p)); else now.delete(id);
    }
  }
  if (address) await show();
  state.servers = [...new Set([...listed.map((e) => e.server), ...state.servers.filter((s) => failed || unreachable.has(s))])];
  save();

  say();
  for (const [id, { record }] of now) { if (address) say(`${address}/play/${id}`); else row(id, `connect ${record.page.connect}`); }
  // [rc4l] Only an answer from out here shows that players get through, since a host can always reach itself.
  const quiet = (await Promise.all([...now].map(async ([id, { record: { page: { connect } } }]) => [id, connect, await askServer(connect)]))).filter(([, , answer]) => !answer);
  if (quiet.length) {
    say('\nNo answer from:');
    for (const [id, connect] of quiet) row(id, connect);
    say('Players may not be able to join, so check that the ports the README lists are open. If the hosting machine is on your own network, your router may only be hiding it from you.');
  }
  if (failed) say(`\n${failed} didn't start. Its log is above, and nothing after it was changed.`);
  return !failed;
}

// [rc4l] Does the run when this file is the script that was started, and not when a test loads it.
export async function start(script, run = main, [command, ...names] = process.argv.slice(2)) {
  const here = fileURLToPath(import.meta.url);
  if (!script || path.resolve(script) !== here) return;
  try { if (!await run(path.dirname(here), { command, names })) process.exitCode = 1; } catch (e) {
    console.error(`\n${e.message}`);
    process.exitCode = 1;
  }
}
await start(process.argv[1]);
