// utils/sanitizeHtml.js
//
// Sanitizes admin-authored rich-text campaign content before it's ever
// stored or rendered into an email/notification. Uses `xss`, which is
// already a dependency in this project (package.json) — no new package.

import xss from "xss";

// Campaign content is rich text (bold, links, images, lists, headings) —
// wider than xss's default whitelist (which is meant for plain comments),
// but still locked down: no <script>, no inline event handlers, no <iframe>.
const options = {
  whiteList: {
    a: ["href", "title", "target", "rel"],
    b: [], strong: [], i: [], em: [], u: [],
    p: ["style"], br: [], span: ["style"],
    h1: [], h2: [], h3: [], h4: [],
    ul: [], ol: [], li: [],
    blockquote: [],
    img: ["src", "alt", "width", "height", "style"],
    table: [], thead: [], tbody: [], tr: [], td: [], th: [],
  },
  stripIgnoreTag: true,
  stripIgnoreTagBody: ["script", "style"],
};

export function sanitizeCampaignHtml(html = "") {
  return xss(String(html || ""), options);
}

// Plain-text fields (subject, title, CTA text) — strip ALL tags.
export function sanitizePlainText(text = "") {
  return xss(String(text || ""), { whiteList: {}, stripIgnoreTag: true, stripIgnoreTagBody: true });
}
