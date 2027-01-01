import * as identity from './Identity.ts'
import * as toolbar from './Toolbar.ts'
import * as appShell from './AppShell.ts'
import * as iconButton from './IconButton.ts'
import * as transcript from './Transcript.ts'
import * as reveal from './Reveal.ts'
import * as attachments from './Attachments.ts'
import * as annotated from './Annotated.ts'
import * as preview from './Preview.ts'
import * as composer from './Composer.ts'
import * as popover from './Popover.ts'
import * as skip from './Skip.ts'
/**
 * The kit: every part, by the name of the file its CSS is in, in the groups
 * the style guide shows them in; every theme; and what a theme becomes for
 * each place that paints. A new component is its module and its CSS file,
 * and one line here, in its group.
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import * as address from './Address.ts'
import * as at from './At.ts'
import * as base from './base.ts'
import * as surface from './Surface.ts'
import * as body from './Body.ts'
import * as button from './Button.ts'
import * as card from './Card.ts'
import * as plan from './Plan.ts'
import * as modal from './Modal.ts'
import * as lightbox from './Lightbox.ts'
import * as catalog from './Catalog.ts'
import * as cards from './Cards.ts'
import * as chart from './Chart.ts'
import * as check from './Check.ts'
import * as pills from './Pills.ts'
import * as chip from './Chip.ts'
import * as chips from './Chips.ts'
import * as choices from './Choices.ts'
import * as copy from './Copy.ts'
import * as doc from './Doc.ts'
import * as dot from './Dot.ts'
import * as drop from './Drop.ts'
import * as dropField from './DropField.ts'
import * as edit from './Edit.ts'
import * as empty from './Empty.ts'
import * as field from './Field.ts'
import * as search from './Search.ts'
import * as select from './Select.ts'
import * as form from './Form.ts'
import * as gallery from './Gallery.ts'
import { halved } from './halved.ts'
import * as group from './Group.ts'
import * as head from './Head.ts'
import * as icon from './Icon.ts'
import * as glyph from './Glyph.ts'
import * as logo from './Logo.ts'
import * as id from './Id.ts'
import * as index from './Index.ts'
import * as menu from './Menu.ts'
import * as meter from './Meter.ts'
import * as keycap from './Keycap.ts'
import * as panel from './Panel.ts'
import * as recording from './Recording.ts'
import * as metrics from './Metrics.ts'
import * as funnel from './Funnel.ts'
import * as more from './More.ts'
import * as loading from './Loading.ts'
import * as match from './Match.ts'
import * as notes from './Notes.ts'
import * as notice from './Notice.ts'
import * as toast from './Toast.ts'
import * as errorNotice from './ErrorNotice.ts'
import * as palette from './Palette.ts'
import * as layer from './Layer.ts'
import * as dock from './Dock.ts'
import * as reason from './Reason.ts'
import * as setup from './Setup.ts'
import * as sidecar from './Sidecar.ts'
import * as shares from './Shares.ts'
import * as overlay from './Overlay.ts'
import * as pager from './Pager.ts'
import * as pairs from './Pairs.ts'
import * as passage from './Passage.ts'
import * as printed from './Printed.ts'
import * as peek from './Peek.ts'
import * as panes from './Panes.ts'
import * as prop from './Prop.ts'
import * as quote from './Quote.ts'
import * as diff from './Diff.ts'
import * as report from './Report.ts'
import * as rows from './Rows.ts'
import * as save from './Save.ts'
import * as section from './Section.ts'
import * as stack from './Stack.ts'
import * as shell from './Shell.ts'
import * as sideNav from './SideNav.ts'
import * as contents from './Contents.ts'
import * as spark from './Spark.ts'
import * as stamp from './Stamp.ts'
import * as badge from './Badge.ts'
import * as state from './State.ts'
import * as table from './Table.ts'
import * as tabs from './Tabs.ts'
import * as tile from './Tile.ts'
import * as timeline from './Timeline.ts'
import * as tip from './Tip.ts'
import * as highlight from './Highlight.ts'
import * as time from './Time.ts'
import * as turns from './Turns.ts'
import * as value from './Value.ts'
import { clover, cloverSkin } from './clover.ts'
import { everforest } from './everforest.ts'
import { gouache } from './gouache.ts'
import { ledger } from './ledger.ts'
import { linen } from './linen.ts'
import { paper } from './paper.ts'
import { pencil } from './pencil.ts'
import { rosepine } from './rosepine.ts'
import { Fragment } from 'react'
import { text } from '@yaks/api/asset'
import {
  beside,
  type Composition,
  type Contributions,
  type Kit,
  type Native,
  type Piece,
  type Skin,
  type Stylesheet,
  type Theme,
} from './theme.ts'

let here = beside(import.meta.url)

/** Every part, by what it is for: the document's defaults, what is said
 * inline, what is pressed or typed in, the way around, lists of things, and
 * what frames a page. A group's name is never a part's: each is a place in
 * the guide. */
let modules = {
  Prose: {
    base,
    Surface: surface,
    Body: body,
    Doc: doc,
    Quote: quote,
    Diff: diff,
    Printed: printed,
  },
  Marks: {
    Dot: dot,
    State: state,
    Badge: badge,
    Id: id,
    Stamp: stamp,
    Chip: chip,
    Chips: chips,
    Address: address,
    Icon: icon,
    Glyph: glyph,
    Logo: logo,
    Match: match,
    Value: value,
    Meter: meter,
    Keycap: keycap,
    Recording: recording,
    Shares: shares,
    Spark: spark,
    Chart: chart,
    Tip: tip,
    Highlight: highlight,
    Time: time,
  },
  Controls: {
    Button: button,
    IconButton: iconButton,
    Copy: copy,
    Field: field,
    Search: search,
    Select: select,
    At: at,
    Check: check,
    Pills: pills,
    Form: form,
    Drop: drop,
    DropField: dropField,
    Notice: notice,
    Toast: toast,
    ErrorNotice: errorNotice,
    Choices: choices,
    Edit: edit,
    Composer: composer,
    Save: save,
    Menu: menu,
    Reveal: reveal,
    Prop: prop,
  },
  Navigation: {
    Tabs: tabs,
    SideNav: sideNav,
    Contents: contents,
    Index: index,
    Pager: pager,
  },
  Lists: {
    Tile: tile,
    Rows: rows,
    Pairs: pairs,
    Table: table,
    Timeline: timeline,
    Turns: turns,
    Passage: passage,
    Notes: notes,
  },
  Page: {
    AppShell: appShell,
    Identity: identity,
    Toolbar: toolbar,
    Transcript: transcript,
    Attachments: attachments,
    Lightbox: lightbox,
    Annotated: annotated,
    Preview: preview,
    Popover: popover,
    Skip: skip,

    Loading: loading,
    Empty: empty,
    Shell: shell,
    Head: head,
    Metrics: metrics,
    Funnel: funnel,
    Section: section,
    Stack: stack,
    More: more,
    Card: card,
    Plan: plan,
    Modal: modal,
    Report: report,
    Group: group,
    Panes: panes,
    Layer: layer,
    Dock: dock,
    Reason: reason,
    Setup: setup,
    Sidecar: sidecar,
    Overlay: overlay,
    Peek: peek,
    Palette: palette,
    Catalog: catalog,
    Gallery: gallery,
    Cards: cards,
    // After what it is drawn with (Head, Body, Button, Tabs), over their rules.
    Panel: panel,
  },
}

/** The base parts, with their component and CSS address carried by the part,
 * so another package's kit need not live beside this module. */
export let groups: Record<string, Kit> = Object.fromEntries(
  Object.entries(modules).map(([group, parts]) => [
    group,
    Object.fromEntries(
      Object.entries(parts).map(([name, part]) => [name, {
        ...part,
        Component: name == 'base' ? Fragment : Reflect.get(part, name),
        css: here(`./${name}.css`),
      } as Piece]),
    ),
  ]),
)

// Grid is a published name for Cards; both carry the same rendering.
groups.Page.Grid = groups.Page.Cards

/** Every base part, document defaults first. */
export let kit: Kit = Object.assign({}, ...Object.values(groups))
export let kits: Record<string, Kit> = { base: kit }
export { linenAsset } from './stock.ts'
/** Gouache and paper, yak.sh's design, are the default: the first of each. */
export let themes: Record<string, Theme> = {
  gouache,
  everforest,
  rosepine,
  linen,
  clover,
}
export let skins: NonNullable<Contributions['skins']> = {
  paper,
  ledger,
  pencil,
  clover: cloverSkin,
}
export let composition: Composition = { kits, theme: gouache, skin: paper }

export { gather } from './contributions.ts'

/** A scoped skin entry changes one kit's part; bare names dress every match. */
export let rendering = (
  c: Composition,
  kit: string,
  name: string,
): Skin[string] | undefined => {
  let names = [
    name,
    ...Object.keys(c.kits[kit]).filter((alias) =>
      alias != name && c.kits[kit][alias] == c.kits[kit][name]
    ),
  ]
  return names.map((name) => c.skin?.[`${kit}/${name}`] ?? c.skin?.[name])
    .find((skin) => skin != undefined)
}

let pieces = (c: Composition) => {
  let counts = new Map<string, number>()
  for (let kit of Object.values(c.kits)) {
    for (let name of Object.keys(kit)) {
      counts.set(name, (counts.get(name) ?? 0) + 1)
    }
  }
  let selected = Object.entries(c.kits).flatMap(([kit, parts]) =>
    Object.entries(parts).map(([name, part]) => ({
      name: counts.get(name) == 1 ? name : `${kit}/${name}`,
      part,
      skin: rendering(c, kit, name),
    }))
  )
  // A host's subset also wears what its parts are drawn with, and Surface,
  // the paint every kit composes.
  let worn = selected.map(({ part }) => part)
  let missing = [
    ...new Set(['Surface', ...worn.flatMap((part) => part.drawnWith ?? [])]),
  ].filter((name) => !worn.some((p) => p.Component == kit[name].Component))
  return [
    ...missing.map((name) => ({ name, part: kit[name], skin: c.skin?.[name] })),
    ...selected,
  ]
}

/** Unique names retain their spelling; shared names are qualified by kit. */
export let parts = (c: Composition): Kit =>
  Object.fromEntries(pieces(c).map(({ name, part }) => [name, part]))

/** Theme colours, each kit's entries, and the skin's replacement entries. */
export let sheet = (c: Composition): Sheet =>
  Object.freeze(
    Object.assign(
      {},
      ...pieces(c).map(({ part, skin }) =>
        (skin?.sheet ?? part.sheet)(c.theme.colors)
      ),
    ),
  )

/** Each part's native entries, the skin's where it replaces one, over the
 * theme's colours: a native host's look of every class (@yaks/native). */
export let native = (c: Composition): Native =>
  Object.freeze(
    Object.assign(
      {},
      ...pieces(c).map(({ part, skin }) =>
        (skin?.native ?? part.native)?.(c.theme.colors)
      ),
    ),
  )

// A release published before stylesheets were lazy (./theme.ts `Stylesheet`)
// names each by its URL, and an install compiles that source against this
// package, so both are read.
let addressOf = (sheet: Stylesheet | URL): URL =>
  typeof sheet == 'function' ? sheet() : sheet

let read = async (sheet: Stylesheet) => {
  let url = addressOf(sheet)
  let css = await text(url)
  // Inlining must retain each external sheet's address for images and imports.
  let at = (path: string) =>
    path.startsWith('#') || path.startsWith('data:')
      ? path
      : new URL(path, url).href
  return halved(css).replace(
    /url\(\s*(['"]?)([^)'"\s]+)\1\s*\)/g,
    (_, _quote, path) => `url("${at(path)}")`,
  )
    .replace(
      /(@import\s+)(['"])([^'"]+)\2/g,
      (_, start, _quote, path) => `${start}"${at(path)}"`,
    )
}

/** What every theme derives the same way, dressed after the theme whatever
 * the parts: the half gap, the faint wash, the touch floor, the type scale. */
let DERIVED = here('./derived.css')
let CONTAINER = here('./container.css')

// Each sheet a browser gets, by what it dresses: `theme` first (the theme,
// and what every theme derives), then one rendering per part, the skin's
// where it replaces one, the kit's otherwise, and whatever the skin lays over
// it.
let dressing = (c: Composition): [string, Stylesheet[]][] => [
  ['theme', [c.theme.css, DERIVED, CONTAINER]],
  ...pieces(c).map(({ name, part, skin }): [string, Stylesheet[]] => {
    let { css = part.css, over = [] } = skin ?? {}
    return [name, [css, ...[over].flat()]]
  }),
]

/** Each sheet a browser gets, by what it dresses (see `addresses` for the
 * order). A host that layers its own CSS reads them apart. */
export let sheets = (c: Composition): Promise<[string, string][]> =>
  Promise.all(
    dressing(c).map(async ([name, each]): Promise<[string, string]> => [
      name,
      (await Promise.all(each.map(read))).join('\n'),
    ]),
  )

let ordered = (c: Composition): Stylesheet[] =>
  dressing(c).flatMap(([, each]) => each)
let urls = (sheets: Stylesheet[]): string[] =>
  sheets.map((sheet) => addressOf(sheet).href)

/** The address of every sheet a browser gets, in the order `stylesheet`
 * reads them: the theme and what every theme derives, then each part's. */
export let addresses = (c: Composition): string[] => urls(ordered(c))

// Keep the original sheets because apps can extend the exported kit and theme.
let linenSheets = ordered({ kits, theme: linen })
export let linenAddresses = (): string[] => urls(linenSheets)

/** Every sheet a browser gets, in order, as one. */
export let stylesheet = async (c: Composition): Promise<string> =>
  (await sheets(c)).map(([, css]) => css).join('\n')

/** Dress native action controls in a plain HTML page. */
export let buttonStylesheet = (): Promise<string> =>
  stylesheet({
    kits: {
      base: {
        Surface: kit.Surface,
        Button: kit.Button,
        IconButton: kit.IconButton,
      },
    },
    theme: linen,
  })

/** The controls shown in every yaks app's style guide. */
export let appGuideParts: string[] = [
  ...Object.keys(groups.Controls),
  'Card',
  'Tabs',
  'Modal',
  'Popover',
]

export let appGuide: Composition = { kits, theme: linen }

/** The sheet releases from before `@yaks/ui/stock` link: the theme beneath the
 * app's own `yak-app` layer and the kit's controls above it, with none of the
 * document's defaults (base.css), which those pages were never drawn with. */
export let appControlsStylesheet = async (): Promise<string> => {
  let [[[, theme], ...parts], native] = await Promise.all([
    sheets(appGuide),
    read(here('./app-controls.css')),
  ])
  let paint = parts.filter(([name]) => name != 'base').map(([, css]) => css)
  let controls = [...paint, native].join('\n').replaceAll(
    ':where([data-yak-kit])',
    ':where(:root, [data-yak-kit])',
  )
  return `@layer yak-defaults, yak-app, yak-controls;
@layer yak-defaults {\n${theme}\n}
@layer yak-controls {\n${controls}\n}`
}
