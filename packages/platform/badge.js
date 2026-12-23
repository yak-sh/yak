// Apps at yaks.app addresses show "Made with yaks.app" to a visitor who is
// not signed in. The fixed corner (corner.js) holds the badge, or, for a
// member who may write the app, the side-car (edit.js). Its
// link opens the published app's page or yaks.app itself, in a new tab.
// A site's preview identifies where it was made and the site it resembles.
// An optional "Website by yaks.app" byline sits in the page's flow, linking
// to yaks.app's organizations page.
;(() => {
  let CSS = `
:host {
  all: initial !important;
  visibility: inherit !important;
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
  --face: #fffbf5;
  display: block;
  padding: 5px 9px;
  border: 1px solid #e3d3bf;
  border-radius: 999px;
  background: var(--face);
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
  :host(:not([byline])) a:hover:not(:active) {
    background: color-mix(in srgb, var(--face), white 10%);
    box-shadow: 0 2px 6px rgb(0 0 0 / 0.24);
  }
}
:host(:not([byline])) a:active {
  background: color-mix(in srgb, var(--face), black 10%);
  box-shadow: none;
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
    --face: #2b231f;
    border-color: #4d3d34;
    color: #f1e6d8;
    box-shadow: 0 1px 3px rgb(0 0 0 / 0.45);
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
  host.setAttribute('data-yak-preserve', '')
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
