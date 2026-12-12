/**
 * The app open beside the chat (T-140509), and the one the Operator is making
 * in it (D-146737), drawn from rows (./app-canvas.ts): its icon, its name and
 * where it lives, a way to open it in a tab of its own, and under them what
 * it is made of: Preview, Data, Commands, and Workflow when it has one.
 * Preview shows the live app and its draft when it has unreleased changes.
 * The draft follows each write and is named for when it was last written. The app's
 * host lets the platform frame it (./kept.ts `sealed`). On a phone it takes
 * the screen in the chat's place while chosen (`#app`), and Chat goes back.
 *
 * Its head and live preview are drawn from the side's row of the app at once;
 * what it is made of fills in once its `appMaking` row is in, the stage busy
 * until then. The server draws it for the first paint, and
 * ./app-canvas-browser.ts draws it again as its rows move.
 *
 * @module
 */
import { createElement as h, type ReactNode as Node } from 'react'
import {
  Button,
  Card,
  Check,
  Chip,
  Empty,
  Field,
  Icon,
  Identity,
  layer,
  Preview,
  Rows,
  TabSet,
  Toolbar,
} from '@yaks/ui/parts'
// @ts-types="@yaks/ui/lucide"
import ArrowLeft from 'lucide/dist/esm/icons/arrow-left.mjs'
// @ts-types="@yaks/ui/lucide"
import ExternalLink from 'lucide/dist/esm/icons/external-link.mjs'
import { Time } from '@yaks/ui/Time'
import { does, keeps, runs } from './app-made.ts'
import { draftPreview, type Making, type ShownDraft } from './app-canvas.ts'
import { appMark, type MarkedApp } from './routes.ts'
import { LIVE_TAB } from './space-switch.ts'

/** What the canvas is drawn for, beside its rows: where the space's apps
 * answer (`https://<space host>`), what its Operator is called, and the app,
 * as the side's row says it. */
export type CanvasView = {
  at: string
  operator: string
  app: MarkedApp
  tab?: string | null
}

/** What the canvas carries to be drawn again in the browser
 * (./app-canvas-browser.ts): its view, and the person and the space's eid its
 * rows are watched for. */
export type CanvasRoot = CanvasView & { person: string; space: string }

/** The conversation's address when no app is open, and its canvas scope. */
export type CanvasSlot = Omit<CanvasRoot, 'app' | 'tab'> & { here: string }

/** The place beside the conversation where its canvas opens. */
export let SLOT = 'data-canvas-slot'

/** The app canvas view. */
export let VIEW = '[data-view="app-canvas"]'

/** The app selected beside the conversation changed. */
export let CANVAS_CHANGED = 'yak-canvas-changed'

/** The conversation's page and selected app, as its message box sends them. */
export type CanvasChoice = { here: string; app?: MarkedApp }

/** The prompt in a conversation about an app. */
export let appQuestion = (app: { slug: string; title?: string }) =>
  `What should change in ${app.title || app.slug}?`

/** The attributes that make a canvas drawn for `root` a view the browser
 * draws again. */
export let canvasAttrs = (root: CanvasRoot): Record<string, string> => ({
  'data-view': 'app-canvas',
  'data-canvas-view': JSON.stringify(root),
})

let NOTHING: Making = {
  made: { kinds: [], acts: [], finds: [] },
  pages: [],
  steps: [],
  draft: null,
  edited: null,
}

/** Where the app's own address is, once released. */
export let liveAt = ({ at, app }: Pick<CanvasView, 'at' | 'app'>) =>
  app.source ? `${at}/${app.slug}/` : null

// The Operator's current stage of making the app.
let stageOf = (live: string | null, { made, draft }: Making) =>
  live || draft
    ? 'preview'
    : !made.kinds.length && made.acts.length
    ? 'does'
    : 'keeps'

/** The canvas radio named by an app link's tab parameter. */
export let canvasTab = (tab?: string | null): string => {
  switch (tab) {
    case 'data':
    case 'keeps':
      return 'keeps'
    case 'commands':
    case 'does':
      return 'does'
    case 'workflow':
    case 'runs':
      return 'runs'
    case 'drafts':
      return 'drafts'
    default:
      return 'preview'
  }
}

// Its preview: the draft while it differs from what is live, named for when
// it was last written, and the app itself once released, each in a frame
// that keeps where its page has gone (`data-at`, public/frames.js) and fills
// the panel. While both are there a pair of radios switches them (pages.css
// shows the frame of the checked one, and the other loads once shown), the
// draft first, since it is what is changing.
let editedLabel = (at: string) => ['Edited ', h(Time, { at, tabIndex: -1 })]

let draftList = (app: string, drafts: ShownDraft[]): Node => [
  h('p', { role: 'status', 'data-draft-status': '', hidden: true }),
  !drafts.length ? h(Empty, null, h('p', null, 'No open drafts.')) : h(
    Rows,
    { as: 'ul', mod: 'ruled', 'aria-label': 'Open drafts' },
    drafts.map((d) =>
      h(
        Rows.Item,
        { as: 'li', 'data-key': d.eid },
        h(
          Rows.Main,
          null,
          h(Rows.Name, null, d.writers.join(', ') || 'Unattributed draft'),
          h(
            Rows.Meta,
            null,
            d.edited ? editedLabel(d.edited) : 'Edit time unknown',
          ),
          d.behind
            ? h('span', null, h(Chip, { mod: 'quiet' }, 'Behind live'))
            : null,
          h(Rows.Meta, null, d.paths.join(', ') || 'No files changed'),
          d.crossed.length
            ? h(
              Rows.Meta,
              null,
              'Also changed in a release · ',
              d.crossed.join(', '),
            )
            : null,
          h(Field, {
            'data-release-message': '',
            lines: true,
            rows: 2,
            'aria-label': 'Release message',
            placeholder: 'What changed and why?',
          }),
        ),
        h(
          Rows.Actions,
          null,
          h(Button, {
            href: draftPreview(app, d.eid),
            target: '_blank',
            rel: 'noopener',
          }, 'Preview'),
          h(Button, { type: 'button', 'data-draft-act': 'release' }, 'Release'),
          h(Button, {
            type: 'button',
            mod: 'danger',
            'data-draft-act': 'discard',
          }, 'Discard'),
        ),
      )
    ),
  ),
]

let preview = (
  title: string,
  operator: string,
  live: string | null,
  draft: string | null,
  edited: string | null,
  liveFirst: boolean,
) => {
  if (!live && !draft) {
    return h(
      Empty,
      null,
      h(
        'p',
        null,
        `No preview for ${title} yet. The preview opens when ${operator} writes the draft.`,
      ),
    )
  }
  let choices = [
    draft && {
      id: 'draft' as const,
      at: draft,
      said: edited ? editedLabel(edited) : 'Draft',
    },
    live && { id: 'live' as const, at: live, said: 'Live' },
  ].filter((x) => !!x)
  let selected = liveFirst && live ? 'live' : choices[0].id
  return h(
    Preview.Choices,
    { role: 'radiogroup', 'aria-label': 'Which preview' },
    choices.map((choice) =>
      h(
        Preview.Item,
        // Keyed, so a draft arriving beside the live app leaves it loaded
        // where it is (@yaks/ui/navigate `morph`).
        { 'data-key': choice.id },
        choices.length > 1
          ? h(
            Preview.Choice,
            {},
            h(Check.Input, {
              type: 'radio',
              name: 'preview',
              value: choice.id,
              defaultChecked: choice.id == selected,
            }),
            choice.said,
          )
          : null,
        h(
          Preview.View,
          {},
          h(Preview.Frame, {
            mod: 'flat',
            src: choice.at,
            title: `${title}, ${choice.id == 'draft' ? 'the draft' : 'live'}`,
            name: `preview-${choice.id}`,
            'data-frame': choice.id,
            'data-at': choice.at,
            ...choice.id != selected ? { loading: 'lazy' } : {},
          }),
        ),
      )
    ),
  )
}

// On a phone the app takes the screen as a layer, in from the right, the
// way the bar's button to it points.
let Slides = layer('section', 'right')

/** The app beside the chat, drawn from the side's row of it and, once in,
 * what it is made of, wearing `attrs` (`canvasAttrs`). Each part the browser
 * puts in place again as the Operator works is named by `data-part`. */
export let appCanvas = (
  view: CanvasView,
  making?: Making,
  attrs: Record<string, string> = {},
  opening = false,
): Node => {
  let { app, operator } = view
  let title = app.title || app.slug
  let host = `${new URL(view.at).host}/${app.slug}`
  let whose = { app: title, operator }
  let live = liveAt(view)
  let now = making ?? NOTHING
  let stage = stageOf(live, now)
  let requested = canvasTab(view.tab)
  let selected = (requested == 'runs' && !now.steps.length ||
      requested == 'drafts' && !now.drafts)
    ? 'preview'
    : requested
  // Open starts at the frame on screen; location reports keep it current.
  let liveFirst = view.tab == LIVE_TAB
  let away = liveFirst && live ? live : now.draft ?? live
  let tab = (id: string, name: Node, ...inside: Node[]) =>
    h(
      TabSet.Item,
      { 'data-key': id },
      h(TabSet.Input, {
        type: 'radio',
        name: 'made',
        id: `made-${id}`,
        value: id,
        defaultChecked: id == selected,
      }),
      h(TabSet.Tab, { for: `made-${id}` }, name),
      h(
        TabSet.Panel,
        {
          as: Card,
          className: `Talk_Part Talk_Part-${id}`,
          'data-part': id,
          'data-compact': id == 'preview' ? '' : undefined,
        },
        h('div', { className: 'Talk_Sheet' }, ...inside),
      ),
    )
  return h(
    Preview,
    {
      as: Slides,
      mod: 'pane',
      className: 'Talk_App',
      id: 'app',
      'aria-label': title,
      'data-app': app.slug,
      'data-stage': stage,
      ...attrs,
    },
    h(
      'header',
      null,
      h(
        Toolbar,
        { mod: 'compact', 'data-part': 'head' },
        h(
          Button,
          { href: '#', className: 'Talk_Back', 'data-pane': '' },
          h(Icon, { of: ArrowLeft }),
          'Chat',
        ),
        h(Identity.Image, {
          src: appMark(`${view.at}/${app.slug}`, app),
          width: 24,
          height: 24,
          alt: '',
        }),
        h(
          Identity.Text,
          {},
          h(Identity.Name, {}, title),
          h(Identity.Note, {}, host),
        ),
        away
          ? h(
            Button,
            { href: away, target: '_self', 'data-open': '' },
            h(Icon, { of: ExternalLink }),
            'Open',
          )
          : null,
      ),
    ),
    h(
      'div',
      { className: 'Talk_Stage', 'aria-busy': making ? undefined : 'true' },
      opening ? null : h(
        TabSet,
        { className: 'Talk_Made', 'aria-label': `What ${title} is made of` },
        tab(
          'preview',
          'Preview',
          preview(title, operator, live, now.draft, now.edited, liveFirst),
        ),
        tab('keeps', 'Data', keeps(now.made, whose)),
        tab(
          'does',
          'Commands',
          does(
            now.made,
            whose,
            !!live,
            now.pages,
            now.draft
              ? { frame: 'draft', at: now.draft }
              : live
              ? { frame: 'live', at: live }
              : null,
          ),
        ),
        now.steps.length ? tab('runs', 'Workflow', runs(now.steps)) : null,
        now.drafts && tab(
          'drafts',
          [
            'Drafts',
            now.drafts.length > 0 && h(TabSet.Badge, null, now.drafts.length),
          ],
          draftList(app.eid, now.drafts),
        ),
      ),
    ),
  )
}

/** The bar's way to the app on a phone, named for it in one line, cut short
 * where the bar is narrow (pages.css). */
export let showing = (app: Pick<MarkedApp, 'slug' | 'title'>): Node =>
  h(
    Button,
    { href: '#app', className: 'Talk_Show', 'data-pane': '' },
    h(Toolbar.Label, {}, app.title || app.slug),
  )
