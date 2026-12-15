import { openHeadStart } from '@yaks/platform/open-script'
import type { Picked } from '@yaks/platform/side-rows'
import type { Bundle } from '@yaks/graph'
import {
  copyable,
  dropZone,
  firstAsk,
  heading,
  held,
  labeled,
  send,
  state,
  status,
} from '@yaks/platform/page-parts'
import { howTo, keyBox, logo, signingIn } from '@yaks/platform/connect-parts'
export {
  copyable,
  dropZone,
  firstAsk,
  heading,
  held,
  howTo,
  keyBox,
  labeled,
  logo,
  send,
  signingIn,
  state,
  status,
}
import { Form, Head, Surface } from '@yaks/ui/parts'
import { ErrorNotice } from '@yaks/ui/ErrorNotice'
import { filled } from '@yaks/ui/contents-markup'
import { Time } from '@yaks/ui/parts'
// The kernel's own pages, in the home page's voice (workers/yak/public): what
// a person sees when there is nothing at an address, when an app broke, and
// where they sign in. One shell, three sentences, and an optional card of
// markup under them. Its parts are @yaks/ui's, drawn in Clover
// (public/_ui.css), and the column and the dashboard's frame are
// @yaks/platform's pages.css.
// Errors are for the person's assistant to fix (D-32318 §Errors); the
// dashboard marks the app they broke in and says what to ask it.
//
// A page is a tree of the kit's parts, rendered once at its edge (`page`), so
// what a person typed is escaped by Preact wherever it lands; a page carries
// an email address a stranger typed, and web content never speaks HTML (the
// repo's md.ts rule, one floor down). Markup the platform made itself (an
// icon, the yak, a QR code, markdown theirs.ts drew) goes in whole (`raw`),
// and so does a page's own script.

import {
  Button,
  Card,
  Chip,
  Chips,
  Empty,
  Field,
  Notice,
  Rows,
  Stack,
} from '@yaks/ui/parts'

import { createElement as h, type ReactNode } from 'react'

import type { Face } from '@yaks/platform/connections-page'

import { esc, markup, raw } from './html.ts'
import { unesc } from '@yaks/platform/escape'

import type { Panes, Role } from '@yaks/platform/directory-types'

import { qr } from '@yaks/platform/qr'

export { esc } from './html.ts'

import { managePath, type MarkedApp, type Setting } from '@yaks/platform/routes'

import { apex, type Host, spaceHost, url } from '@yaks/platform/host'
import { Site } from '@yaks/markdown/site'
import {
  PLATFORM_BACKGROUND,
  PLATFORM_DARK_BACKGROUND,
} from '@yaks/platform/woven'

import { versionOf } from '@yaks/platform/running'

import { pageSheet, SKINS } from '@yaks/platform/skins'
import { asset, links, preloads, styleHint } from './sheets.ts'
import { FRAMED } from './frame.ts'
import { EntityPopup } from '@yaks/ux/entity-popup'
import { LightboxShell } from '@yaks/ux/lightbox'
import { type Preview, tags as previewTags } from './link-preview.ts'

import { FILED } from '@yaks/api/refuse'

import type { Accepts } from '@yaks/blob'

import type { VocabDoc } from '@yaks/vocab'

import { kinds } from '@yaks/data-editor'

import type { Domain } from '@yaks/platform/domain-pages'
import type { Held, SpaceView } from '@yaks/platform/space-pages-view'
import { importMap } from './page-imports.ts'
import { staged, type Staging } from '@yaks/web/stage'
import { BUILD, BUILD_HEADER, SCROLL, SCROLLING } from '@yaks/web/picture'

export type Kids = ReactNode

// A page's own script: constant code, which says nothing a person typed. A
// page brought in place (@yaks/ui/navigate) runs it again, so it runs in a
// block of its own, and adds what it listens for with `signal`, aborted once
// its page leaves. Its lines end in semicolons: code opening with `(` would
// otherwise be read as a call on the line before.
export let run = (code: string) =>
  h('script', {
    dangerouslySetInnerHTML: {
      __html: `{
let leave = new AbortController();
document.addEventListener('yak-leave', () => leave.abort(), { once: true });
let signal = leave.signal;
${code.trim()}
}`,
    },
  })

export let home = (env: Host) =>
  h('a', { className: 'Away', href: url(env, '/') }, 'yaks.app')

// The style guide's parts (public/style-guide.html, One design language),
// said once: a card's head, a status word, and a field under its label.

/** A value as text a script can hold: JSON, with nothing that could close
 * it. */
export let script = (value: unknown) =>
  JSON.stringify(value).replaceAll('<', '\\u003c')

// The script that moves an open page onto a newer deploy (public/deploy.js),
// told the deploy that drew it. None where the runtime names no deploy.
let deployed = (env: Host) => {
  let v = versionOf(env.CF_VERSION_METADATA)
  return v
    ? `<script src="${asset(env, 'deploy.js')}" data-deploy="${
      esc(v.id)
    }" data-deploy-at="${esc(v.at)}" defer></script>`
    : ''
}

// The document every page here is, around the `<main>` it is handed as markup:
// its head, and the scripts the parts in it call for. `later` is markup the
// end of the `<main>` waits on: everything before it is sent at once, and the
// rest once it settles (`staged`). Its contents lists are sent filled
// (@yaks/ui/contents-markup).
let documented = (
  env: Host,
  title: string,
  drawn: string,
  status: number,
  headers: Record<string, string> = {},
  layout = '',
  head = '',
  later?: Staging,
  { assets, preview, dates = true, skin }: Pick<
    Said,
    'assets' | 'preview' | 'dates' | 'skin'
  > = {},
) => {
  let sheet = pageSheet(skin)
  let main = filled(drawn)
  let file = (name: string) => asset(env, name, undefined, assets)
  // The page's module scripts, whose chunks it preloads.
  let scripts = new Set<string>()
  let module = (name: string) => (scripts.add(name), file(name))
  let layouts = layout.split(/\s+/).filter(Boolean)
  let framed = layouts.includes(FRAMED)
  let build = env.CF_VERSION_METADATA?.id
  let open = `<!doctype html>
<html lang="en"${build ? ` ${BUILD}="${esc(build)}"` : ''}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, interactive-widget=resizes-content${
    framed ? ', viewport-fit=cover' : ''
  }">
<meta name="color-scheme" content="light dark">
${openHeadStart}
${importMap(file)}${
    framed
      ? `
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<meta name="theme-color" content="${PLATFORM_BACKGROUND}" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="${PLATFORM_DARK_BACKGROUND}" media="(prefers-color-scheme: dark)">`
      : ''
  }
<title>${preview ? esc(preview.title) : `${title} · yaks.app`}</title>
${previewTags(env, preview ?? { title: `${unesc(title)} · yaks.app` })}
${
    links(env, sheet, {
      skins: framed
        ? Object.fromEntries(
          SKINS.map(({ name }) => [name, file(pageSheet(name))]),
        )
        : undefined,
      base: assets,
      favicon: !head.includes('rel="icon"'),
    })
  }${
    framed
      ? `
<script type="module" src="${module('_navigate.js')}" data-navigate></script>
<script type="module" data-frame-script src="${module('_keep.js')}"></script>`
      : ''
  }${
    head.includes('rel="apple-touch-icon"')
      ? ''
      : `\n<link rel="apple-touch-icon" href="${file('apple-touch-icon.png')}">`
  }${
    // The sidebar scrolls until its app list is fitted. Do not hold the
    // first paint on this enhancement, especially when the side is closed.
    main.includes('data-fit-list')
      ? `\n<script type="module" src="${module('_fit-list.js')}"></script>`
      : ''}${
    // The home page's sky (@yaks/platform/home/sky), on a page that draws
    // it: its sheet in the page's own layer, as the site's (style.css), so
    // the page's rules for what stands in it answer to the cascade as there.
    main.includes(' data-sink=')
      ? `\n<style>@import url('${
        file('_sky.css')
      }') layer(sections);</style>\n<script src="${
        file('sky.js')
      }" defer></script>`
      : ''}${head ? `\n${head}` : ''}
</head>
<body${layout ? ` class="${layout}"` : ''}><main class="${
    layouts.map((name) => name + '_Main').join(' ')
  }">${main}`
  let close = `</main>${
    main.includes(`${SCROLL}="end"`) ? `<script>${SCROLLING}</script>` : ''
  }<div id="operator-voice" data-kept></div>${
    framed ? markup(h(EntityPopup, null)) + markup(h(LightboxShell, null)) : ''
  }${
    dates ? `<script type="module" src="${module('_dates.js')}"></script>` : ''
  }${
    main.includes('data-sort=')
      ? `<script type="module" src="${module('_sort.js')}"></script>`
      : ''
  }${
    main.includes(' data-inbox-actions') ||
      main.includes(' data-side-view=') &&
        !main.includes(' data-operator-chat=')
      ? `<script type="module" src="${module('_inbox-actions.js')}"></script>`
      : ''
  }${
    main.includes('data-friends-view=')
      ? `<script type="module" src="${module('_friends.js')}"></script>`
      : ''
  }${
    main.includes('data-blockers=')
      ? `<script type="module" src="${module('_blockers.js')}"></script>`
      : ''
  }${
    main.includes('data-friends-dock=')
      ? `<script type="module" src="${module('_dock.js')}"></script>`
      : ''
  }${
    main.includes('data-profile-view=')
      ? `<script type="module" src="${module('_profile.js')}"></script>`
      : ''
  }${
    main.includes('data-passkey="sign-in"')
      ? `<script type="module" src="${module('_passkey.js')}"></script>`
      : ''
  }${
    main.includes('data-invite-view=')
      ? `<script type="module" src="${module('_invite.js')}"></script>`
      : ''
  }${
    main.includes('data-shared-view=')
      ? `<script type="module" src="${module('_shared.js')}"></script>`
      : ''
  }${
    main.includes('data-updates-view=')
      ? `<script type="module" src="${module('_updates.js')}"></script>`
      : ''
  }${
    main.includes(' data-talk-view=') || main.includes('data-canvas-slot=') ||
      main.includes('data-canvas-view=')
      ? `<script type="module" src="${module('_talk-views.js')}"></script>`
      : ''
  }${
    main.includes('data-apps-view=')
      ? `<script type="module" src="${module('_apps.js')}"></script>`
      : ''
  }${
    main.includes('data-agents-view=')
      ? `<script type="module" src="${module('_agents.js')}"></script>`
      : ''
  }${
    main.includes('data-people-view=')
      ? `<script type="module" src="${module('_people.js')}"></script>`
      : ''
  }${
    main.includes('data-operator-view=')
      ? `<script type="module" src="${
        module('_operator-settings.js')
      }"></script>`
      : ''
  }${
    main.includes('data-matches-view=')
      ? `<script type="module" src="${module('_matches.js')}"></script>`
      : ''
  }${
    main.includes('data-dashboard-view=')
      ? `<script type="module" src="${module('_dashboard.js')}"></script>`
      : ''
  }${
    main.includes('data-visits-view=')
      ? `<script type="module" src="${module('_visits.js')}"></script>`
      : ''
  }${
    main.includes('data-payment-view=')
      ? `<script type="module" src="${module('_payment.js')}"></script>`
      : ''
  }${
    main.includes('data-space-view=')
      ? `<script type="module" src="${module('_space-pages.js')}"></script>`
      : ''
  }${
    main.includes('data-connections-view=')
      ? `<script type="module" src="${module('_connections.js')}"></script>`
      : ''
  }${
    main.includes('data-chart')
      ? `<script type="module" src="${module('chart.js')}"></script>`
      : ''
  }${
    // A recording played back, or a page's heatmap (@yaks/replay/view).
    /data-replay-(player|heat)/.test(main)
      ? `<link rel="stylesheet" href="${file('_replay-view.css')}">
<script type="module" src="${module('_replay-view.js')}"></script>`
      : ''}${
    main.includes('data-contents')
      ? `<script type="module" src="${module('_contents.js')}"></script>`
      : ''
  }${
    main.includes('data-swipe')
      ? `<script type="module" src="${module('_swipe.js')}"></script>`
      : ''
  }${
    main.includes('data-resize')
      ? `<script type="module" src="${module('_resize.js')}"></script>`
      : ''
  }${
    main.includes('data-app-mark')
      ? `<script type="module" src="${module('_image-fallback.js')}"></script>`
      : ''
  }${
    main.includes('<form')
      ? `<script type="module" src="${module('_sending.js')}"></script>`
      : ''
  }${
    main.includes('enterkeyhint="send"')
      ? `<script type="module" src="${module('_composer.js')}"></script>`
      : ''
  }${
    framed || main.includes('Select_')
      ? `<script type="module" src="${module('_select.js')}"></script>`
      : ''
  }${
    framed ||
      /data-menu|data-pane|data-context-menu|[ <]popover[ =]|<dialog/.test(main)
      ? `<script type="module" src="${module('_overlays.js')}"></script>`
      : ''
  }${
    main.includes('data-idle')
      ? `<script src="${file('idle.js')}" defer></script>`
      : ''
  }${
    main.includes('data-side')
      ? `<script src="${file('side.js')}" defer></script>`
      : ''
  }${
    main.includes('data-note=')
      ? `<script src="${file('note.js')}" defer></script>`
      : ''
  }${
    main.includes('data-save=') || main.includes('data-bind-save')
      ? `<script type="module" src="${module('_settings.js')}"></script>`
      : ''
  }${
    main.includes('data-alerts-offer')
      ? `<script type="module" src="${module('_alerts.js')}"></script>`
      : ''
  }<script type="module" src="${
    module('_drop.js')
  }"></script><script type="module" src="${module('away.js')}" data-home="${
    esc(apex(env))
  }"></script>${deployed(env)}${preloads(scripts)}</body>
</html>`
  let responseHeaders = new Headers({
    'content-type': 'text/html; charset=utf-8',
    ...build ? { [BUILD_HEADER]: build } : {},
    ...headers,
  })
  responseHeaders.append('link', styleHint(file(sheet)))
  return staged(open, close, later, { status, headers: responseHeaders })
}

/** What a page says about itself: its title, the line under it where it
 * opens with the two, its status, the headers beside its content type (the
 * provisioning page's `Retry-After`, the dashboard's no-store), the class
 * its body wears, and tags for its head beside the platform's own. */
export type Said = {
  skin?: string
  title: string
  preview?: Preview
  lead?: Kids
  status?: number
  headers?: Record<string, string>
  layout?: string
  head?: string
  /** Same-origin mount for the sheet and its SVG filters, fonts and scripts. */
  assets?: string
  /** Whether the page uses the date and tooltip enhancer. */
  dates?: boolean
  /** what the page says once it knows: drawn after its parts when it
   * settles, and everything before it shown meanwhile, so nothing a person
   * can already read or press waits on it */
  later?: Promise<Kids>
}

// A page is on the platform's site: a link to another opens in a new tab.
let onSite = (env: Host, ...kids: Kids[]) =>
  h(Site.Provider, { value: [apex(env)] }, ...kids)

/** A page: what it says about itself, and its parts, rendered once. A page
 * with a `lead` opens with its title as the heading and the lead under it. */
export let page = (env: Host, at: Said, ...parts: Kids[]) =>
  documented(
    env,
    esc(at.title),
    markup(onSite(
      env,
      at.lead == null ? null : h('h1', null, at.title),
      at.lead == null ? null : h('p', null, at.lead),
      ...parts,
    )),
    at.status ?? 200,
    at.headers,
    at.layout,
    at.head,
    at.later && {
      contents: at.later.then((later) => markup(onSite(env, later))),
    },
    {
      ...at,
      preview: at.preview ?? {
        title: `${at.title} · yaks.app`,
        description: typeof at.lead == 'string' ? at.lead : undefined,
      },
    },
  )

/** The same page written as markup, for the pages that still are (admin.ts,
 * operator-page.ts): `title` and `lead` are markup too. */
export let shell = (
  env: Host,
  title: string,
  lead: string | null,
  status: number,
  inner = markup(home(env)),
  headers: Record<string, string> = {},
  layout = '',
  head = '',
  { later, skin }: { later?: Staging; skin?: string } = {},
) =>
  documented(
    env,
    title,
    (lead == null ? '' : `<h1>${title}</h1><p>${lead}</p>`) + inner,
    status,
    headers,
    layout,
    head,
    later,
    { skin },
  )

export let lost = (env: Host = {}) =>
  page(env, {
    title: 'Page not found',
    lead: 'Check the address, or return to yaks.app.',
    status: 404,
  }, home(env))

export let nothingHere = (env: Host = {}) =>
  page(env, {
    title: 'No apps at this address.',
    lead: 'If you own the space, ask your ' +
      'assistant to build one.',
    status: 404,
  }, home(env))

/** A pass's link that opens nothing now (@yaks/platform/passes): its pass is
 * over, not begun, deleted, or the link was never one. */
export let passEnded = (env: Host = {}) =>
  page(env, {
    title: 'This link does not open anything now.',
    lead: 'It may have ended, or not started yet. ' +
      'Ask whoever shared it for a new one.',
    status: 410,
  }, home(env))

// An app in the trash, at its own address (erase.ts, T-34430). Everyone else
// gets `nothingHere` — a deleted app is not a stranger's news — so this is
// the space's owner, told the one thing that is actually true of this
// address: nothing serves here, and it is theirs to take back from the page
// their apps are listed on. A 404 with words in it, because the address
// really is answering nothing.
export let binned = (
  at: { space: string; title: string; days: number },
  env: Host = {},
) =>
  page(
    env,
    {
      title: `${at.title} is in the trash.`,
      lead: `${at.title} stays offline until you restore the app. ` +
        'App data is kept until you restore the app or confirm permanent erasure.',
      status: 404,
    },
    h(
      'p',
      null,
      h(Button, {
        mod: 'go',
        href: url(env, managePath('trash', at.space)),
      }, 'Open trash to restore the app'),
    ),
  )

// A space in the trash, at any address of its own (erase.ts, T-34431).
// Everyone else gets `nothingHere` at every one of them — a deleted space is
// not a stranger's news — so this is its owner, told where their space went,
// how long they have, and given the one button that brings it back. A form
// POSTing to `/`, which every address of a space in the trash answers with
// this (apps.ts `closed`), so a restore needs no assistant and no script. A
// 404 with words in it, because the address really is answering nothing.
export let spaceBinned = (at: {
  slug: string
  title: string
  days: number
}, env: Host = {}) => {
  let host = spaceHost(env, at.slug)
  return page(
    env,
    {
      title: `${at.title} is in the trash.`,
      lead:
        `Apps and pages at ${host} stay offline until you restore the space. ` +
        'Space data is kept until you restore the space or ' +
        'confirm permanent erasure.',
      status: 404,
    },
    h(
      Form,
      { method: 'post', action: '/' },
      held('restore-space', at.slug),
      h(Button, { mod: 'go', type: 'submit' }, `Restore ${host}`),
    ),
    h(
      'p',
      { className: 'Note' },
      'Its apps, their files and everything they saved come back exactly as they were.',
    ),
    home(env),
  )
}

// Constant text, no interpolation, and every write to the page is a field's
// value — the page never speaks HTML on a person's behalf (`inline` below
// takes the same line). A drop says `change` too (@yaks/ui/drop-browser).
export let dropping = () =>
  run(`
let deploy = document.querySelector('.Deploy')
if (deploy) {
  let file = deploy.querySelector('input[type=file]')
  let slug = deploy.querySelector('input[name=slug]')
  // What to call it, from what the file is called: recipes.zip -> recipes.
  // Never over a name already typed, and never off a bare index.html, whose
  // stem says nothing about the app.
  file.addEventListener('change', () => {
    let f = file.files[0]
    if (!f || !slug || slug.value) return
    let stem = f.name.replace(/\\.[a-z0-9]+$/i, '').toLowerCase()
    if (stem == 'index') return
    slug.value = stem.replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '')
      .slice(0, 63)
  }, { signal })
}
`)

// An address something is live at, to open or copy.
export let address = (to: string) =>
  h(
    'p',
    { className: 'Url' },
    h('a', { href: to }, h('code', { className: 'Url_Code' }, to)),
  )

export let back = (env: Host, space: string) =>
  h(
    'p',
    null,
    h('a', {
      className: 'Away',
      href: url(env, managePath('apps', space)),
    }, 'Back to your apps'),
  )

// What a drop answers, either way it went (T-34230), and it is a page because
// the form that sent it is a plain form: whoever dropped the file reads this,
// script or no script. What is live and where, the files that went in, and the
// same drop zone again with this app's name fixed — which makes it the app's
// own page for a person with no assistant open.
export let dropped = (at: {
  space: string
  slug?: string
  url?: string
  version?: number
  files?: string[]
  why?: string
  status?: number
}, env: Host = {}) =>
  page(
    env,
    {
      title: at.why ? 'Upload failed' : `${at.slug ?? at.space} is live`,
      lead: at.why ??
        `Version ${at.version} is live. Uploaded files are listed below.`,
      status: at.status ?? 200,
    },
    at.url ? address(at.url) : null,
    h(
      Stack,
      null,
      at.files?.length
        ? h(
          Card,
          null,
          heading(
            `${at.files.length} ${at.files.length == 1 ? 'file' : 'files'}`,
          ),
          h(
            'ol',
            { className: 'Files Card_List' },
            at.files.map((f) => h('li', { className: 'Files_Item' }, f)),
          ),
        )
        : null,
      h(
        Card,
        null,
        heading(at.slug ? 'Update app files' : 'Try again'),
        h(
          Card.Sub,
          null,
          at.slug
            ? `Drop another zip — or one index.html — and ${at.slug} becomes it.`
            : 'A .zip of the files, or a single index.html.',
        ),
        dropZone(at.slug),
      ),
      back(env, at.space),
    ),
    dropping(),
  )

// The button's half. Constant code, no interpolation, and nothing is written
// to the page but a class: the words come from the span beside the button
// rather than an attribute of its own, so there is one copy of them on the
// page and nothing to keep in step. A copy turns its glyph to a check for a
// moment (`Copy-copied`). Where the clipboard is refused — an insecure origin,
// a browser that asks first — the words are selected instead, so the person's
// own copy keystroke lands.
export let copying = () =>
  run(`
for (let go of document.querySelectorAll('.Copy_Go')) {
  let said = go.previousElementSibling, box = go.parentElement, done
  go.hidden = false
  go.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(said.textContent)
      box.classList.add('Copy-copied')
      clearTimeout(done)
      done = setTimeout(() => box.classList.remove('Copy-copied'), 2000)
    } catch (_) {
      let range = document.createRange()
      range.selectNodeContents(said)
      let sel = getSelection()
      sel.removeAllRanges()
      sel.addRange(range)
    }
  }, { signal })
}
`)

// A space's front door shows the apps whoever is asking may open; account
// controls never enter it. A member who may change the space is sent to its
// Dashboard at the apex instead (apps.ts `index`).
export type SpacePage = {
  space: string
  title: string
  apps: Listed[]
  warm?: string[]
  hidden: number
  role: string | null
  person: boolean
  build?: string
  signIn: string
}

type Listed = MarkedApp & {
  gallery?: string
  home?: boolean
  access?: string | null
}

export type { Picked }

export type DeskPage = {
  /** the space the page is in, or on a page of the person's own, the one the
   * side's selector holds */
  space: string
  /** the signed-in person whose settings drafts this page keeps */
  person?: string
  /** the space's apps, as the pages other than Apps list them; Apps is drawn
   * from `drawn` (@yaks/platform/space-apps) */
  apps: Listed[]
  /** what the apps page was asked to find and how to order it
   * (@yaks/platform/space-apps-view `sifted`) */
  sift?: { q: string; sort: string }
  /** Whether Visits counts bots' visits beside people's (`?bots`) */
  bots?: boolean
  name?: string
  email?: string
  sessions?: import('./browser-sessions.ts').BrowserSession[]
  /** the session the asking browser holds, among `sessions` */
  session?: string
  /** the days the Visits page counts */
  viewDays?: number
  /** the eid of the space the page is of, which its lines name */
  spaceEid?: string
  /** whether the platform's payment provider takes sellers at all, which
   * puts Selling in the side on every manage page */
  shops?: boolean
  support?: import('react').ReactNode
  supportAvailable?: boolean
  renewals?: Domain[]
  donation?: Kids[]
  status?: number
  /** on a paid plan, which is what taking payments needs */
  paying?: boolean
  say?: string
  no?: boolean
  undoTrash?: { app: string; say: string }
  view?: Setting
  /** whether the person hides their presence from their friends
   * (`presence{hidden}`), on their profile */
  presenceHidden?: boolean
  /** what was typed into the new space form, when it was refused */
  made?: { title: string; slug: string; operator?: string }
  peopleInvite?: import('@yaks/platform/people-rows').PeopleFields
  /** what a refused People write asks the person for (CallError `ask`),
   * which the page asks them for with a field */
  peopleAsk?: string
  /** the rows a page drawn from the page graph's reads was drawn from, which
   * it carries for its first paint (@yaks/platform/page-graph `drawnRows`) */
  drawn?: Bundle[]
  /** a space's Settings, Domains or Trash page: what it says beside its
   * rows, and the rows each of its lines held
   * (@yaks/platform/space-pages-view) */
  spaceView?: SpaceView
  held?: Held
  /** how many apps and phone numbers the space's trash holds, which the
   * side counts beside Trash */
  binned?: number
  /** every space this person may work in, this one among them */
  spaces?: Picked[]
  /** the Operator page's content (operator-page.ts `operatorBody`) */
  operator?: string
  /** a member of the space who does not own it: of its pages they may open
   * only the Operator, so the side links only that */
  member?: boolean
  /** how the person keeps the panes (directory.ts `Panes`) */
  panes?: Panes
}

export { sentence } from './html.ts'

// A line about a service and a link to its site, where it has them. Only an
// https address is linked, so a site can never be a script.
export let about = (f: Face) => {
  let site = /^https:\/\/\S+$/.test(f.site)
    ? h(
      'a',
      { href: f.site, rel: f.theirs ? 'nofollow ugc' : undefined },
      f.site.replace(/^https:\/\//, '').replace(/\/$/, ''),
    )
    : null
  return f.tagline || site
    ? h(Card.Sub, null, f.tagline, f.tagline && site ? ' ' : '', site)
    : null
}

/** The data editor's page (@yaks/data-editor/editor, served as data.js,
 * draws what is in it): what an app's words keep (@yaks/data-editor `kinds`)
 * and the files it takes, handed to the script as data. */
export let editor = (
  env: Host,
  at: {
    app: string
    at: string
    words: VocabDoc
    version: string
    skin?: string
  },
) =>
  page(
    env,
    {
      title: `Data · ${at.app}`,
      headers: {
        'cache-control': 'private, no-store',
        'x-robots-tag': 'noindex',
      },
      layout: 'Data',
      skin: at.skin,
      assets: `${at.at}/_web/assets/`,
    },
    h(
      'header',
      { className: 'Desk_Head' },
      h(
        'div',
        null,
        h('a', { className: 'Head_Address', href: `${at.at}/` }, `${at.app} ↗`),
        h(Head.Title, { mod: 'page' }, 'Data'),
      ),
    ),
    h(
      'div',
      { id: 'data' },
      h(
        'noscript',
        null,
        h(Notice, { mod: 'negative' }, 'This page needs JavaScript.'),
      ),
    ),
    h('script', {
      type: 'module',
      dangerouslySetInnerHTML: {
        __html: `
import { open } from ${script(`${at.at}/_web/data.js?v=${at.version}`)}
import * as client from ${script(`${at.at}/api/client.js`)}
await open({
  root: document.getElementById('data'),
  client,
  view: window,
  files: ${script(`${at.at}/api/blob/`)},
  kinds: ${script(kinds(at.words.$defs))},
  accepts: ${
          script(
            [(at.words.blob as Accepts | undefined)?.contentMediaType ?? []]
              .flat().join(',') || null,
          )
        },
})
`,
      },
    }),
  )

export let spaceIndex = (at: SpacePage, env: Host = {}) => {
  let mine = at.apps.length
    ? h(
      Chips,
      { as: 'nav', 'aria-label': `Apps in ${at.title || at.space}` },
      at.apps.map((a) =>
        h(
          Chip,
          { href: `/${a.slug}/` },
          a.title || a.slug,
          a.gallery ? h(Chip.Tag, null, a.gallery) : null,
        )
      ),
    )
    : null
  let ask = at.hidden
    ? h(
      'p',
      { className: 'Note' },
      `${
        at.hidden == 1 ? 'One app is' : `${at.hidden} apps are`
      } private. Ask a space owner for access.`,
    )
    : null
  let pitch = at.person ? home(env) : [
    h('p', null, h(Button, { mod: 'go', href: at.signIn }, 'Sign in')),
    h(
      Card,
      null,
      heading('What is yaks.app?'),
      h(
        Card.Sub,
        null,
        'Ask an assistant like Claude or ChatGPT to build a yaks app you can share with anyone.',
      ),
      h('p', null, h('a', { href: at.build ?? url(env, '/') }, 'Build an app')),
    ),
  ]
  return page(
    env,
    {
      title: at.title || at.space,
      // A kept listing still gives its linked workers a head start.
      head: at.warm?.map((href) => `<link rel="prefetch" href="${esc(href)}">`)
        .join(''),
      lead: at.apps.length
        ? 'Apps you can open'
        : 'No apps are open to visitors.',
    },
    mine,
    ask,
    pitch,
  )
}

export let oops = (env: Host = {}, requestId?: string, filed = false) =>
  page(
    env,
    {
      title: 'Something went wrong.',
      lead:
        'Try again shortly. If the problem continues, ask your assistant to check the app.' +
        (requestId ? ` Request ID: ${requestId}.` : ''),
      status: 500,
      headers: {
        ...requestId ? { 'x-request-id': requestId } : {},
        // Reported where it was caught (@yaks/api `FILED`).
        ...filed ? { [FILED]: '1' } : {},
      },
    },
    h('p', null, h('a', { href: '' }, 'Try again')),
    home(env),
  )

// A custom domain that reached the Worker before there was anything to
// answer with (index.ts `settling`, T-33036): mid-provisioning, or one
// Cloudflare has stopped serving. `said` is Cloudflare's own three-line
// reading (domains.ts `reading`) — DNS, validation, certificate — handed on
// whole rather than summarized, because it already says which step is
// pending more specifically than a page here could invent. 503, not 404 or
// 500: the address is right and nothing is broken, it is just not done —
// and a short Retry-After is the whole point of choosing that code, for the
// rare visitor whose client honors it.
export let provisioning = (
  host: string,
  said: string,
  stage: 'pending' | 'error',
  env: Host = {},
) =>
  page(
    env,
    {
      title: stage == 'error'
        ? 'Domain setup needs attention'
        : 'Domain setup in progress',
      lead: stage == 'error'
        ? `Cloudflare reported a problem connecting ${host}.`
        : `${host} is being connected to yaks.app. Domain setup usually takes ` +
          'a few minutes.',
      status: 503,
      headers: { 'retry-after': '30' },
    },
    h(Card, null, heading(host), h('pre', { className: 'Card_Pre' }, said)),
    home(env),
  )

// A door a later leaf fills (the connector): plain, not a mystery.
export let soon = (what: string, env: Host = {}) =>
  page(env, {
    title: `${what} is not available yet.`,
    lead: 'This feature is still being built.',
    status: 404,
  }, home(env))

// A TV paired with a person (screen.ts, T-136193). The TV's own two pages
// are a screen across a room, so they say one thing each, large: the code
// and where to type it, or the draft. Each asks `/tv/now` again (RFC 8628's
// polling) and moves when the answer does; a draft's own page hears each
// write as it lands, so the TV asks only which draft to show.

// What a TV page's script does: keep the screen awake, ask again every
// `data-ask` ms, and move when the answer moves. Constant code: what it
// reads comes from its page's data attributes.
// How long a TV says what just changed.
let SAID = 8000

let TV = `(() => {
  let page = document.querySelector('[data-tv]')
  let ask = Number(page.dataset.ask)
  let awake = () => navigator.wakeLock?.request('screen').catch(() => {})
  awake()
  document.addEventListener('visibilitychange', awake)
  // Why it reloads, for the reloaded page's telemetry
  // (@yaks/platform/interaction-browser \`reloaded\`).
  let reload = () => {
    try { sessionStorage.setItem('yak-reload', 'tv') } catch {}
    location.reload()
  }
  if (page.dataset.until) setTimeout(reload, Number(page.dataset.until))
  let look = async () => {
    let now = await fetch('/tv/now', { cache: 'no-store' }).then((r) => r.json()).catch(() => null)
    let frame = page.querySelector('iframe')
    let url = now?.paired ? now.showing?.url ?? '' : null
    if (now && (url == null) != !!page.dataset.code) return reload()
    if (now && url != null && url != (frame?.getAttribute('src') ?? '')) return reload()
    setTimeout(look, ask)
  }
  setTimeout(look, ask)
  // Each write the framed draft takes, said over it for a few seconds: the
  // TV's half of what the phone says aloud.
  let line = page.querySelector('.Tv_Said')
  let named = (paths) => paths.length > 3 ? paths.length + ' files'
    : paths.length > 1 ? paths.slice(0, -1).join(', ') + ' and ' + paths.at(-1)
    : paths[0]
  let said = (files) => {
    let wrote = files.filter((f) => f.sha).map((f) => f.path)
    let gone = files.filter((f) => !f.sha).map((f) => f.path)
    return [
      wrote.length ? 'Wrote ' + named(wrote) : '',
      gone.length ? 'Removed ' + named(gone) : '',
    ].filter(Boolean).join('. ') || 'Released ' + page.dataset.title
  }
  let quiet
  addEventListener('message', (e) => {
    let frame = page.querySelector('iframe')
    let news = e.data?.['yak-draft']
    if (!line || !frame || e.source != frame.contentWindow || !Array.isArray(news?.files)) return
    line.textContent = said(news.files)
    clearTimeout(quiet)
    quiet = setTimeout(() => line.textContent = '', ${SAID})
  })
})()`

let pairAt = (env: Host) => url(env, '/tv/pair')

/** The TV before it is paired: its code and where to type it. The QR opens
 * a blank form: a shared link must not supply another screen's code. */
export let screenCode = (code: string, left: number, env: Host = {}) => {
  let at = pairAt(env)
  return page(
    env,
    { title: 'Show your drafts on this screen', layout: 'Tv' },
    h(
      'section',
      {
        className: 'Tv_Pair',
        'data-tv': '',
        'data-code': code,
        'data-ask': 5000,
        'data-until': Math.max(left, 0),
      },
      h('h1', null, 'Show your drafts on this screen'),
      h(
        'p',
        null,
        'On your phone, go to ',
        h('strong', null, `${apex(env)}/tv/pair`),
        ' and enter this code:',
      ),
      h('p', { className: 'Tv_Code', 'aria-label': 'Your code' }, code),
      h(
        'a',
        { className: 'Tv_Qr', href: at },
        raw(qr(at, 'Scan to pair this screen')),
      ),
      h(
        'p',
        { className: 'Note' },
        'The paired display shows drafts and has read-only access.',
      ),
    ),
    run(TV),
  )
}

/** A paired TV: the draft the person last wrote, filling the screen, with
 * a line over it saying each change as it lands, or a line saying nothing is
 * being built. */
export let watching = (
  shows: { app: string; title: string; url: string } | null,
  env: Host = {},
) =>
  page(
    env,
    { title: shows ? shows.title : 'Your screen', layout: 'Tv' },
    h(
      'section',
      {
        className: 'Tv_Watch',
        'data-tv': '',
        'data-ask': 15000,
        'data-title': shows?.title,
      },
      shows
        ? [
          h('iframe', {
            className: 'Tv_Frame',
            src: shows.url,
            title: shows.title,
          }),
          h(Notice, {
            as: Surface.Raised,
            className: 'Tv_Said',
            role: 'status',
          }),
        ]
        : h(
          Empty,
          null,
          'No draft is being built. The paired screen will show your agent’s next draft.',
        ),
    ),
    run(TV),
  )

/** The phone's side: a box for the code the TV shows, then every screen
 * paired with this person, each with its Unpair button. */
export let pairing = (
  at: {
    code?: string
    why?: string
    done?: 'paired' | 'unpaired' | null
    screens: { eid: string; paired: string; at: string | null }[]
  },
  status = 200,
  env: Host = {},
) =>
  page(
    env,
    {
      title: 'Pair a screen',
      lead:
        'Enter the code shown on the TV in front of you, never a code someone sent you. That screen will be able to read your drafts.',
      status,
    },
    at.why || at.done
      ? h(
        Notice,
        { role: 'status', mod: at.why ? 'negative' : undefined },
        at.why ??
          (at.done == 'paired'
            ? 'Paired. Your screen shows your newest draft in a few seconds; if it still shows a code, check the code and enter it again.'
            : 'Unpaired. That screen shows nothing of yours now.'),
      )
      : null,
    h(
      Form,
      { method: 'post', action: '/tv/pair' },
      labeled(
        'tv-code',
        'Code',
        h(Field, {
          id: 'tv-code',
          className: 'Code',
          name: 'code',
          value: at.code ?? '',
          required: true,
          autofocus: !at.code,
          autocomplete: 'off',
          autocapitalize: 'characters',
          spellcheck: false,
          placeholder: 'BCDF-GHJK',
        }),
      ),
      send('Pair this screen'),
    ),
    at.screens.length
      ? h(
        Card,
        null,
        heading('Your screens'),
        h(
          Rows,
          { as: 'ul' },
          at.screens.map((s) =>
            h(
              Rows.Item,
              { as: 'li' },
              h(
                Rows.Main,
                null,
                h(Rows.Name, null, 'Screen'),
                h(
                  Rows.Meta,
                  null,
                  s.at
                    ? ['Paired ', h(Time, { at: s.paired })]
                    : 'Waiting for the paired screen to show the draft',
                ),
              ),
              h(
                Rows.Actions,
                null,
                h(
                  Form,
                  {
                    className: 'Rows_Form',
                    method: 'post',
                    action: '/tv/unpair',
                  },
                  held('screen', s.eid),
                  h(Button, { type: 'submit' }, 'Unpair'),
                ),
              ),
            )
          ),
        ),
      )
      : null,
    home(env),
  )

/** An invitation as its link may tell it to somebody not yet in: what the
 * letter said and no more (invite.ts `door`). */
export type Offer = {
  /** the address it went to */
  email: string
  /** the letter's sealed link, which the press posts back */
  t?: string
  /** the address the browser is signed in as instead, when it is */
  as?: string | null
  /** who sent its latest letter, by name */
  by: string | null
  /** to see, rather than use */
  see: boolean
  space: { slug: string; title: string }
  /** the one app it is to, and whether a visitor may already open it */
  app: { eid: string; slug: string; title: string; open: boolean } | null
}

// A private app opened by someone invited to it who has not accepted yet: the
// click in the letter is what is left, and no page of the app may make it for
// them (invite.ts). Its title is theirs to read; the letter named it.
export let invitedTo = (title: string, env: Host = {}) =>
  page(env, {
    title: 'Your invitation is waiting',
    lead:
      `Accept the invitation to ${title} from the letter yaks.app sent you, then open this link again.`,
    status: 403,
  }, home(env))

// A private app opened by somebody its own data lists (join.ts): one press
// and they are in, at the role the app says. The form posts to the app's own
// join door, which asks the rows again rather than trusting this page.
export let joinable = (
  at: { title: string; role: Role; action: string },
  env: Host = {},
) =>
  page(
    env,
    {
      title: `Join ${at.title}`,
      lead: `You are listed in ${at.title}. Join to ${
        at.role == 'viewer' ? 'see' : 'use'
      } it.`,
      status: 403,
    },
    h(
      Form,
      { method: 'post', action: at.action },
      send('Join'),
    ),
    home(env),
  )

// An invitation that is no longer open: withdrawn, or for a space or an app
// that is gone. Which one is nobody's business but the inviter's.
export let closed = (env: Host = {}) =>
  page(env, {
    title: 'The invitation is no longer open.',
    lead: 'Ask whoever invited you to send a new one.',
    status: 410,
  }, home(env))

// What a press answered, said back on the page it drew again.
export let said = (say?: string, no?: boolean) =>
  say
    ? no ? h(ErrorNotice, null, say) : h(Notice, { role: 'status' }, say)
    : null
