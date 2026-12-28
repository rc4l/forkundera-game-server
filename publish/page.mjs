// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 rc4l

// [rc4l] The web page behind one link: a release's own page, told which experience to start (ForkUnderA's web/experience.js reads it).

const escapeHtml = (text) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// [rc4l] Replaces the one place `find` matches, so a release whose page has changed shape stops here instead of publishing a broken link.
function put(html, find, text) {
  if (!find.test(html)) throw new Error("This release's web page isn't one links can use.");
  return html.replace(find, () => text);
}

// [rc4l] `index` is the release's index.html, whose files sit in /page/<release>/.
export function playPage(index, release, experience) {
  const json = JSON.stringify(experience).replaceAll('<', '\\u003c');
  let html = put(index, /<head>/, `<head>\n<base href="/page/${release}/">`);
  html = put(html, /<title>[^<]*<\/title>/, `<title>${escapeHtml(experience.name)}</title>`);
  return put(html, /<body>/, `<body>\n<script type="application/json" id="experience">${json}</script>`);
}
