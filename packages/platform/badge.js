// The badge an app wears while its space is on the free plan: "Made with
// yaks.app" in a corner, opening in a new tab so the page and what was typed
// into it stay put. What it opens is on its own tag (`data-yak-badge`,
// page-script.ts): a published app's own page on yaks.app, where a visitor can
// open it and make their own copy (T-131901), or yaks.app itself. Woven inline beside the reporter, and only into
// a free space's pages (page-script.ts), so a kept version or a published
// release wears it without its files changing, and a space on the Plus plan
// sheds it on its next load. A site's preview (newcomer.ts `previewing`)
// wears it on every plan, saying it was made on yaks.app and is not that
// site's own (`data-yak-preview`).
//
// A paid space whose owner chose it (@yaks/platform/woven `bylineOf`) wears
// it as a line instead (`data-yak-byline`): "Website by yaks.app", centred at
// the foot of the page after its body, in grey that reads on a light page and
// a dark one, opening yaks.app's page for organizations. It sits in the
// page's flow, so it covers nothing and is never moved.
//
// The byline is in the page's flow. The badge is part of the fixed corner
// shared with the writer's controls (corner.js).
;(() => {
  let CSS = `
:host {
  all: initial !important;
  display: block !important;
  pointer-events: none !important;
  max-width: 100% !important;
}
:host([byline]) {
  position: static !important;
  max-width: none !important;
  padding: 16px 8px calc(16px + env(safe-area-inset-bottom, 0px)) !important;
  text-align: center !important;
}
@media print {
  :host { display: none !important }
}
a {
  display: block;
  padding: 5px 9px;
  border: 1px solid #e3d3bf;
  border-radius: 999px;
  background: #fffbf5;
  color: #523828;
  box-shadow: 0 1px 3px rgb(82 56 40 / 0.18);
  font: 500 11px/1.2 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  letter-spacing: 0.01em;
  text-decoration: none;
  overflow-wrap: anywhere;
  cursor: pointer;
  pointer-events: auto;
  -webkit-tap-highlight-color: transparent;
}
@media (hover: hover) and (pointer: fine) {
  a:hover { border-color: #c9b19c }
}
a:focus-visible { outline: 2px solid #4c773e; outline-offset: 2px }
b { font-weight: 800 }
:host([byline]) a {
  display: inline;
  padding: 0;
  border: 0;
  background: none;
  box-shadow: none;
  color: #767676;
  font: 400 12px/1.4 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  white-space: nowrap;
}
@media (hover: hover) and (pointer: fine) {
  :host([byline]) a:hover { text-decoration: underline }
}
:host([byline]) b { font-weight: 600 }
@media (prefers-color-scheme: dark) {
  a {
    border-color: #4d3d34;
    background: #2b231f;
    color: #f1e6d8;
    box-shadow: 0 1px 3px rgb(0 0 0 / 0.45);
  }
  @media (hover: hover) and (pointer: fine) {
    a:hover { border-color: #785b47 }
  }
  a:focus-visible { outline-color: #a7c080 }
}`
  // Read while this script runs: afterwards there is no current script.
  let opens = document.currentScript?.dataset.yakBadge || 'https://yaks.app/'
  // The site a preview was rebuilt from (newcomer.ts `previewing`), which
  // the badge says this page is not.
  let preview = document.currentScript?.dataset.yakPreview
  // A paid space's line at the foot (`bylineOf`) rather than the badge.
  let byline = document.currentScript?.dataset.yakByline != null
  let host = document.createElement('yaks-badge')
  let root = shade(host, CSS)
  let link = document.createElement('a')
  link.href = opens
  link.target = '_blank'
  link.rel = 'noopener'
  let name = document.createElement('b')
  name.textContent = 'yaks.app'
  if (byline) link.append('Website by ', name)
  else if (preview) {
    link.append('Preview made on ', name, ` · not ${preview}'s own site`)
  } else link.append('Made with ', name)
  root.append(link)

  if (byline) {
    host.setAttribute('byline', '')
    withBody(() => document.documentElement.append(host))
  } else {
    inCorner(host)
  }
})()
