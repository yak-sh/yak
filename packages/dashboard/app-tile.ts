// The app library's Tile: one row of the kit's Rows, pressed anywhere to open
// the app in this tab. Its mark is the app's own icon, or its first letter
// where it drew none (apps.ts `unwritten`); under its name, a quiet line
// says where it lives and when it last changed, and who changed it where that
// was not the person looking, such as an agent writing for them.
// A repair update leads that same line so it never shifts the rows below.
// The line also says who may use the app and whether it is the homepage.
// Open the menu with ⋯, a right-click or a long press
// (@yaks/ux/context-menu). What can be done with an app is `appActions`, the
// one list its menu and its own link are drawn from, wherever an
// app is drawn (./app-actions.ts; the sidebar's apps too, ./side-parts.ts).
//
// Page context: `at`, the space's own address, on a page that is not there;
// `host`, the space's own host, said before the app's path;
// `icon`, the picture to wear for a viewer the app's own would be
// refused to (a private app, before they are in); `editor`, a ⋯ for
// someone who may open it; `manage`, where it is edited;
// `rename` and `trash`, the dialogs that rename it and move it to the trash
// on this page; `visits`, where its visits are
// counted; `made` and `deployed`, when it was made and last deployed, and by
// whom; `writers`, what each writer is called (./stamps.ts), and `me`, the
// person looking; and `gallery`, how it stands with the gallery, said only to
// its owner.

import type { El } from '@yaks/ui/parts'
import { parse } from '@yaks/query'
import { type ComponentRenderer, render } from '@yaks/react'
import { define, type Registry } from '@yaks/render'
import { loadVocab, type Vocab } from '@yaks/vocab'
import { once } from '@yaks/fp'
import { Rows } from '@yaks/ui/Rows'
import { WARM } from '@yaks/ui/navigate'
import { Time } from '@yaks/ui/Time'
import {
  ActionMenu,
  actionProps,
  menuOf,
  MoreMenu,
} from '@yaks/ux/context-menu'
import { createElement as h } from 'react'
import { appMarkImage, appWarmAt, type MarkedApp } from '@yaks/platform/routes'
import { appActions, type AppAround, appMenuId } from './app-actions.ts'
import type { Stamp, Writers } from './stamps.ts'

// Who may use an app, in words.
let ACCESS: Record<string, string> = {
  public: 'Anyone with the link',
  open: 'Anyone with the link can edit',
  friends: 'Members and friends',
  private: 'Members only',
}

export { appActions, type AppAround, appMenuId }

export let app: ComponentRenderer = {
  view: 'Tile',
  match: parse('.app'),
  Render: ({ e: b, ...ctx }) => {
    let a = b.app as {
      slug: string
      access?: string | null
      source?: string | null
      generatedIcon?: string
    }
    let title = (b.doc as { title?: string } | undefined)?.title || a.slug
    let at = `${ctx.at ?? ''}/${a.slug}`
    let changed = (ctx.deployed ?? ctx.made) as Stamp | null | undefined
    let names = (ctx.writers ?? new Map()) as Writers
    let by = changed?.by && changed.by != ctx.me
      ? names.get(changed.by)
      : undefined
    let access = ACCESS[a.access ?? '']
    let actions = appActions(a.slug, ctx as AppAround)
    let menu = appMenuId(b.entity.eid)
    // The row opens the app, so its menu offers the rest.
    let offer = {
      id: menu,
      label: title,
      actions: { ...actions, open: undefined },
    }
    // The app keeps its row as its name, activity and position change.
    let sift = {
      'data-key': b.entity.eid,
      'data-words': `${title} ${a.slug}`.toLowerCase(),
      'data-name': title,
      'data-changed': changed?.at ?? '',
    }
    let mark = appMarkImage(at, { ...a, eid: b.entity.eid, title })
    let size = { width: 32, height: 32 }
    return h(
      Rows.Item,
      { as: 'li', ...sift, ...menuOf(menu) },
      ctx.icon
        ? h(Rows.Mark, { src: ctx.icon, alt: '', loading: 'lazy', ...size })
        : h(
          Rows.Mark,
          { as: 'span', ...mark.backdrop },
          h('img', { ...mark.image, ...size }),
        ),
      h(
        Rows.Main,
        null,
        h(
          Rows.Name,
          null,
          h(
            Rows.Open,
            { ...actionProps(actions.open!), [WARM]: appWarmAt(at) },
            title,
          ),
        ),
        h(
          Rows.Meta,
          null,
          ctx.repair ? h('span', { role: 'status' }, String(ctx.repair)) : null,
          ctx.repair ? ' · ' : null,
          // Said before the address, which a narrow row cuts off.
          access ? `${access} · ` : null,
          `${ctx.host ?? ''}/${a.slug}`,
          b.home ? ' · Homepage' : null,
          changed
            ? [
              ' · changed ',
              h(Time, { key: 'changed', at: changed.at }),
              by ? ` by ${by}` : null,
            ]
            : null,
          ctx.gallery ? ` · ${ctx.gallery}` : null,
        ),
      ),
      h(
        Rows.Actions,
        { mod: 'compact' },
        ctx.editor
          ? h(MoreMenu, { ...offer, triggerLabel: `More for ${title}` })
          : h(ActionMenu, offer),
      ),
    )
  },
}

// The tile, matched against the words it draws alone.
let tiles: Registry<typeof app> = define([app])
let words: () => Vocab = once(() =>
  loadVocab([{
    $defs: {
      app: {
        component: true,
        type: 'object',
        properties: {
          slug: { type: 'string' },
          access: { type: ['string', 'null'] },
          source: { type: ['string', 'null'] },
          generatedIcon: { type: 'string' },
        },
      },
      doc: {
        component: true,
        type: 'object',
        properties: { title: { type: 'string' } },
      },
      home: { component: true, type: 'object' },
    },
  }])
)

/** An app as a row of a list, with what the page around it says
 * (`around`, the page context above). */
export let appTile = (
  a: MarkedApp & { home?: boolean; access?: string | null },
  around: Record<string, unknown> = {},
): El | null =>
  render(
    tiles,
    {
      entity: { eid: a.eid },
      app: {
        slug: a.slug,
        access: a.access,
        source: a.source,
        generatedIcon: a.generatedIcon,
      },
      doc: { title: a.title },
      ...a.home ? { home: {} } : {},
    },
    'List.Tile',
    words(),
    around,
  )
