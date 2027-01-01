// The document every page of the platform is: its head, the frame's tags, and
// the scripts the parts drawn in it call for. A page is a tree of the kit's
// parts, rendered once here (`page`), so what a person typed is escaped
// wherever it lands; `shell` takes markup already drawn.
import type { Kids, Said } from '@yaks/dashboard/page-presentation'
import { home } from '@yaks/dashboard/page-presentation'
import { FRAMED } from '@yaks/dashboard/frame'
import { REFUSED } from '@yaks/api/headers'
import { versionOf } from '@yaks/directory/running'
import { markup } from '@yaks/html'
import { esc, unesc } from '@yaks/html/escape'
import { pageSheet, SKINS } from '@yaks/identity/skins'
import { Site } from '@yaks/markdown/site'
import { apex, type Host } from '@yaks/platform/host'
import { tags as previewTags } from '@yaks/platform/link-preview'
import { asset } from '@yaks/platform/site-assets'
import { openHeadStart } from '@yaks/serving/open-script'
import {
  PLATFORM_BACKGROUND,
  PLATFORM_DARK_BACKGROUND,
} from '@yaks/serving/woven'
import { filled } from '@yaks/ui/contents-markup'
import { EntityPopup } from '@yaks/ux/entity-popup'
import { LightboxShell } from '@yaks/ux/lightbox'
import { BUILD, BUILD_HEADER, SCROLL, SCROLLING } from '@yaks/web/picture'
import { staged, type Staging } from '@yaks/web/stage'
import { createElement as h } from 'react'
import { importMap } from './page-imports.ts'
import { links, preloads, styleHint } from './sheets.ts'

/** A value as text a script can hold: JSON, with nothing that could close
 * it. */
export let script = (value: unknown): string =>
  JSON.stringify(value).replaceAll('<', '\\u003c')

// The script that moves an open page onto a newer deploy (static/deploy.js),
// told the deploy that drew it. None where the runtime names no deploy. It
// and idle.js are async: a deferred script holds DOMContentLoaded, and so
// "usable", for what nobody needs to use the page.
let deployed = (env: Host) => {
  let v = versionOf(env.CF_VERSION_METADATA)
  return v
    ? `<script src="${asset(env, 'deploy.js')}" data-deploy="${
      esc(v.id)
    }" data-deploy-at="${esc(v.at)}" async></script>`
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
  { assets, preview, dates = true, skin, atSpace }: Pick<
    Said,
    'assets' | 'preview' | 'dates' | 'skin' | 'atSpace'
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
<meta name="mobile-web-app-capable" content="yes">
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
      sidecar: atSpace || main.includes('data-friends-dock='),
      search: !atSpace,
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
    // The home page's sky (@yaks/site/home/sky), on a page that draws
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
    main.includes('data-refine=')
      ? `<script type="module" src="${module('_refine.js')}"></script>`
      : ''
  }${
    main.includes('data-sort=')
      ? `<script type="module" src="${module('_sort.js')}"></script>`
      : ''
  }${
    main.includes(' data-inbox-actions') ||
      main.includes(' data-side') &&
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
    main.includes('data-mcp-repl=')
      ? `<script type="module" src="${module('_mcp-repl.js')}"></script>`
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
    main.includes('data-billing-view=')
      ? `<script type="module" src="${module('_billing.js')}"></script>`
      : ''
  }${
    main.includes('data-trash-view=')
      ? `<script type="module" src="${module('_trash.js')}"></script>`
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
    framed || main.includes('type="search"')
      ? `<script type="module" src="${module('_search.js')}"></script>`
      : ''
  }${
    main.includes('enterkeyhint="send"')
      ? `<script type="module" src="${module('_composer.js')}"></script>`
      : ''
  }${
    main.includes('DropField_')
      ? `<script type="module" src="${module('_drop-field.js')}"></script>`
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
      ? `<script src="${file('idle.js')}" async></script>`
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
  // A page can't say in JSON that its no was meant. One at an address that
  // holds nothing is left unmarked: whoever asked for it asked wrongly.
  if (status >= 400 && status < 500 && ![404, 405].includes(status)) {
    responseHeaders.set(REFUSED, '1')
  }
  return staged(open, close, later, { status, headers: responseHeaders })
}

/** What a page says about itself: its title, the line under it where it
 * opens with the two, its status, the headers beside its content type (the
 * provisioning page's `Retry-After`, the dashboard's no-store), the class
 * its body wears, and tags for its head beside the platform's own. */
// A page is on the platform's site: a link to another opens in a new tab.
let onSite = (env: Host, ...kids: Kids[]) =>
  h(Site.Provider, { value: [apex(env)] }, ...kids)

/** A page: what it says about itself, and its parts, rendered once. A page
 * with a `lead` opens with its title as the heading and the lead under it. */
export let page = (env: Host, at: Said, ...parts: Kids[]): Response =>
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

/** The same page written as markup, for the pages that still are (@yaks/admin/admin-door,
 * operator-page.ts): `title` and `lead` are markup too. */
export let shell = (
  env: Host,
  title: string,
  lead: string | null,
  status: number,
  inner: string = markup(home(env)),
  headers: Record<string, string> = {},
  layout = '',
  head = '',
  { later, skin }: { later?: Staging; skin?: string } = {},
): Response =>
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
