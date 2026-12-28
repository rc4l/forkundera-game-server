// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 rc4l

// [rc4l] The site's Worker: the pages are its assets, so it only runs for what those don't have, which is WADs (in the storage bucket by their lower-case names) and page files kept gzipped (release.mjs).
const hex = (bytes) => [...new Uint8Array(bytes ?? [])].map((b) => b.toString(16).padStart(2, '0')).join('');

async function wad(name, method, bucket) {
  const file = method === 'HEAD' ? await bucket.head(name) : await bucket.get(name);
  if (!file) return new Response('No such file\n', { status: 404, headers: { 'X-Forkundera': 'wads' } });
  return new Response(file.body ?? null, {
    headers: {
      'X-Forkundera': 'wads',
      'X-Md5': hex(file.checksums.md5),
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(file.size),
      'Cache-Control': 'public, max-age=86400',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/wads/')) return wad(decodeURIComponent(url.pathname.slice('/wads/'.length)).toLowerCase(), request.method, env.WADS);
    if (url.pathname.startsWith('/page/')) {
      const packed = await env.ASSETS.fetch(new Request(`${url.origin}${url.pathname}.gz`, request));
      if (packed.status === 304) return packed;
      if (packed.ok) {
        const headers = new Headers(packed.headers);
        headers.set('Content-Encoding', 'gzip');
        // [rc4l] A browser prepares the engine while it downloads only when it is labelled as wasm.
        headers.set('Content-Type', url.pathname.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream');
        return new Response(packed.body, { headers, encodeBody: 'manual' });
      }
    }
    return new Response('Not found\n', { status: 404 });
  },
};
