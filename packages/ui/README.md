# @yaks/ui

Parts with semantic variants, CSS and terminal sheet entries for React and
Preact. Use the same parts in a browser and [@yaks/tui](../tui/README.md),
compose kits with themes and skins, and inspect their specimens in the style
guide.

## Component lookup

| Building                  | Use                                                                                                                                                                                                                                                                                                                        |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Anchored popover          | `Float` for viewport positioning. `Popover` is the painted summary trigger and panel.                                                                                                                                                                                                                                      |
| Action menu               | `Menu` and `Menu.Item`. Use `menus()` to bind a `data-menu-trigger` to a server-rendered menu.                                                                                                                                                                                                                             |
| Autocomplete or combobox  | `Combobox` for an input and its floating suggestions. Use `Combobox.List` for a field you already render, or `TokenPicker` from `@yaks/ux/token-picker` for multiple values. To filter and order a list, use `Refine` from `@yaks/ux/refine-form`.                                                                         |
| Dialog                    | `Modal` for a native dialog holding a card, or `Layer` for a side or bottom sheet.                                                                                                                                                                                                                                         |
| Card                      | Give `Card` a `title`, `subtitle` and `actions` made of `Card.Action` buttons. Use `Card.Frame` for a surface with its own layout.                                                                                                                                                                                         |
| List of entries           | [Rows](#list-rows) with one `Rows.Item` per entry.                                                                                                                                                                                                                                                                         |
| Page header or toolbar    | `Head` for an entity, `AppShell.Bar` for an app toolbar.                                                                                                                                                                                                                                                                   |
| Page search               | `Search` on the right of `Toolbar`, `Card` actions or `Shell.Tools`, before tabs and actions. Give a host's own search field as `field`. Set `controls` to the list container’s id and `items` to the row selector for [live filtering](../ux/README.md#behavior-lookup).                                                  |
| Button                    | `Button` or `IconButton` with a label. A panel's toggle is an `IconButton` with `closed` (its glyph while the panel is closed) and `mark` (what the panel holds). What closes a dialog, a pane or a menu is `Close`.                                                                                                       |
| A choice of several lines | `Tile` with `onClick`, its `Title` and `Sub` set to `mod: 'wrap'`. A `Button` stands one control tall, so a second line spills past its edges.                                                                                                                                                                             |
| Few choices, one picked   | `Pills`                                                                                                                                                                                                                                                                                                                    |
| Many choices, one picked  | `Select` with an `option` each: its list floats over the page, a typed name finds a choice, and a phone opens its own sheet. An `option` with `data-logo` or `data-note` lists as an identity (`spacePick` in @yaks/platform picks a space this way).                                                                      |
| Tabs                      | `Tabs` for a row of tabs, `Tabs mod='page'` after the heading in a `Toolbar` for page links, `TabSet` for radio tabs with panels.                                                                                                                                                                                          |
| Text with a send button   | `Composer`: one row, `Composer.Attach` (a paperclip) at its left, `Composer.Field` (a textarea with `lines`, one line tall and growing) and `Composer.Send` at its right; icons in `Composer.Tools`; files held inside the field's edge in a `Composer.Well`. Its keys are `@yaks/ux/composer`'s.                          |
| A value as text or a file | `DropField` from `@yaks/ux/drop-field`: paste it, choose its file or drop the file on it. `wants` is `text` (the file's text is the value) or `file`; `secret` masks it.                                                                                                                                                   |
| Feedback                  | `Notice` for feedback next to the action. Use `Toast` when the action disappears. `Dock.Toast` is the dock's message preview.                                                                                                                                                                                              |
| Quantity                  | `Meter`: a bar filled to `value` of `max`, with a `mark` to read it against. A `label` or words as children make it `Meter-worded`, its words over the fill. A signal as `value` moves the meter without its owner being drawn again; a script with no React moves one on the page with `fill` (`@yaks/ui/meter-browser`). |
| Counts and short words    | `Badge`: a count of what waits, `Badge-quiet` a plain one, `Badge-label` a few words beside a name, with `Badge-call` while they wait on the person.                                                                                                                                                                       |
| A keyboard key            | `Keycap`                                                                                                                                                                                                                                                                                                                   |
| Listening to a recording  | `Recording`, the browser’s own player.                                                                                                                                                                                                                                                                                     |
| A sheet over the page     | `Panel`, a title or tabs over a body that scrolls. `PanelSheet` from `@yaks/ux/panel` draws one and closes it.                                                                                                                                                                                                             |
| Hover and hold hints      | Set `data-tip` (with `data-tip-key`, `data-tip-note`, `data-tip-says` for more: `tipProps`, `tipped`, `tipOn`) and call `tips()` once. CSS on the anchor picks the side (`--tip-side`), the gap (`--tip-gap`) and whether a thumb holding it shows it (`--tip-press: act`).                                                |
| Steps left to set up      | `Setup`: a card of steps, each completable on its own, opening to its directions and the `Button` that does it in its own pane; done steps stay checked (`Item-done`, `Item-fresh` as one ticks), waiting ones muted (`Item-waiting`); `Setup-done` when all are; `Setup-corner` pins it at the window's corner.           |
| Why a person is asked     | `Reason`: what a step or a connection is for, who should do it, the access it asks for and what happens if it is skipped. Put it above the control that does it.                                                                                                                                                           |
| Records to add elsewhere  | `Records` (Setup.ts): a step for each record, one at a time. The first not found is open and opens to its `Pairs` of type, name and value, each a `Copy`, with any `fix` as a `Notice`; the rest are shut and numbered, and a found one is shut and checked. `finishing` words sit below once all are found.               |

These are looks. What a screen does (staying at the newest line, keeping a
draft, showing an edit at once, walking by keys) comes from
[@yaks/ux's behavior lookup](../ux/README.md#behavior-lookup).

Open `/ui` or run `yak ui` to see parts and variants. See the
[yaks.app UI Kits guide](https://yaks.app/docs/kits.md) for the app starter.

## Corner pill

Use `Sidecar` for a floating bar that folds into the yak. The selected tab keeps
its solid capsule. Hover and keyboard focus tint the other tabs. Pair each tab
with a `Sidecar.Pane` and let `@yaks/ux/sidecar` move the selection. Use
`data-keep-open` on a pane when its controls work with the page behind it, as
the pencil does during editing. The gap between controls belongs only between
visible items. A single tab stays centered when there is no yak.

Give each pane a `Sidecar.Head` with its title and optional actions. The kit
puts Close last and returns focus to the selected tab. A pane fits its content
up to the available height. Only the body scrolls inside that frame. A pane in
an iframe uses `Sidecar.Content` to get the same control sizes even when the
host app has a different root font size. Use `Composer` for the field and send
button together.

For a pane that opens ready to type, set `data-first-field` on the pane to the
field's selector, such as `.Composer_Field`. The kit waits for the opening
motion and the field, then focuses it without scrolling. For a frame, use
`iframe[data-pane-ready]` on the outer pane and name the field on the inner
pane. A framed sidecar sets `data-focus="parent"` so even a switch inside the
frame waits for the host's animation. Wire `paneFrame` and `focusFirstField`
from `@yaks/ux/sidecar` into the frame's trusted message channel.

## A phone's keyboard

`keyboard(document)` from `@yaks/ui/keyboard` runs once per page, and the kit's
overlays, `Sidecar` and `Conversation` already call it. While a keyboard covers
part of the window it holds `--viewport-height` (what still shows) and
`--keyboard-inset` (what is covered at the foot) on the page's root. A surface
makes room in CSS:

```css
.Desk {
  --keyboard: fits;
  height: var(--viewport-height, 100dvh);
}
```

`--keyboard: fits` is for a surface that fills the window: its fields take focus
without moving the page. `--keyboard: floats` is for one beside a page that
still scrolls. Before Safari 27.3 a keyboard on iOS changes no viewport unit, so
`dvh` alone does not make room. From 27.3, and in Chrome, a page whose viewport
meta says `interactive-widget=resizes-content` is shortened by the browser, and
the properties stay unset.

## Card title bars

Give `Card` the content of its title bar. The title wraps above its subtitle and
the actions stay at the right. Use `titleAs` and `titleId` for a heading level
and anchor. A `mark` precedes the title and a `status` goes beside it.

```tsx ignore
<Card
  title='Meeting minutes'
  subtitle='November 16'
  actions={<Card.Action href='/minutes'>Open</Card.Action>}
>
  {summary}
</Card>
```

A title bar describes the body. When the body disappears, the card collapses
with it. Pass `empty` for a fallback or `empty={true}` for a card that can stand
on its title bar alone. `Card.TitleBar` supplies the same layout to a dialog. A
DOM renderer can pass its element builder to `drawTitleBar`.

A card with `mod: 'button'` is one of many to pick from, as in a catalog. It has
no bar: a large `mark` sits centred above the title, with the status and
subtitle under it.

## Parts and rendering

A **part** is a React component with a named CSS class, such as `Dot`, rendering
`<span class="Dot">` (`Part`). A **variant** is a `mod` value that adds a class
to a part: `mod: 'ring'` adds `Dot-ring`. `block` attaches named parts using an
underscore: `Menu.Item` renders `Menu_Item`.

A **piece** carries a part's `Component`, stylesheet, terminal `sheet` function,
optional `native` function, `description` and `specimens` function (`Piece`).
`native(colors)` gives the React Native style of each class the part renders
(`Native`), which a native host such as the iOS shell draws its views with
([@yaks/native](../native/README.md#looks)), leaves out, or draws as its
platform's own control. A **kit** names pieces (`Kit`); `kit` contains the base
pieces, `groups` arranges them for the guide, and `kits` registers that kit as
`base`. A **specimen** is a label and a React element showing a part or variant
(`Specimen`).

Parts present what their caller supplies. The caller chooses variants, owns
state and handles presses; parts do not read a
[graph](../graph/README.md#data-model). Their class names let CSS and terminal
[sheets](../tui/README.md#style) style the same tree.

`@yaks/ui/parts` exports every part without the themes, skins, kits and guide. A
server that draws parts, and a package of components built on them such as
[@yaks/ux](../ux/README.md), imports `@yaks/ui/parts`. The root exports the
parts and the looks.

A **stylesheet** is a function giving the sheet's URL (`Stylesheet`), called
where the sheet is read, never when its module loads: a bundled Worker's
`import.meta.url` is no address to resolve `./x.css` against, so a URL made at
load throws "Invalid URL string." there. `beside(import.meta.url)` names
stylesheets next to a module: `let at = beside(import.meta.url)`, then
`css: at('./Tile.css')`.

```ts
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { Dot, Tile } from '@yaks/ui'
import { equal } from '@yaks/testing'

const tree = h(
  Tile,
  { href: '/books/dune' },
  h(Tile.Title, {}, 'Dune'),
  h(Dot, { mod: ['half', 'active'] }),
)
equal(
  renderToString(tree),
  '<a href="/books/dune" class="Tile"><span class="Tile_Title">Dune</span><span class="Dot Dot-half Dot-active"></span></a>',
)
```

## Exports

| Import                     | Offers                                                                                                                                                                                  |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@yaks/ui`                 | Parts below; `el`, `block`, `Surround`, `Props`, `Part`; `relative`; browser placement; kits, themes, skins, composition helpers and their types; `Guide`, `Specimens`                  |
| `@yaks/ui/ui`              | Base `kits`, `themes`, `skins` and their default `composition`                                                                                                                          |
| `@yaks/ui/chart`           | A chart's marks through any `h`: `sparkline`, `columns`, and the days a row keeps (`kept`, `series`, `summed`)                                                                          |
| `@yaks/ui/contents`        | Browser: `start`, `fill`, `watch` a page's `Contents`, lighting the section in view; pure `current`, `anchor`, `headings`                                                               |
| `@yaks/ui/contents-markup` | Server: `filled(html)` draws each `Contents` made `from` a selector filled from the headings in the markup, with their anchors, as the browser's `fill` would                           |
| `@yaks/ui/wear`            | Browser: `wear(composition)` links its sheets (`addresses`) ahead of the page's own and settles once they load; shipped code's `wear(theme, ...kits)` still works                       |
| `@yaks/ui/stock`           | Browser: `wearStock()` links the stock kit (every part in Linen) as one sheet ahead of the page's own, loading no part modules: how a yaks app's page asks for the kit                  |
| `@yaks/ui/ahead`           | Asking ahead of a press: `AHEAD` and `lookingAhead` mark and read a look ahead, `warmAhead` warms a page's `data-warm` links as they near the screen or a pointer comes to them         |
| `@yaks/ui/navigate`        | Browser: `start` follows a server-drawn site's links in place, `swap`/`morph` lay a fetched page over the one shown keeping shared nodes; `arrived`, `leaving` for scripts across swaps |
| `@yaks/ui/motion`          | Browser: `leave(el)` plays something's way out (`data-leaving`) and answers once it has; `depart`, `stay`; `ARRIVE`, `LEAVING`                                                          |
| `@yaks/ui/in-page`         | `inPage()`: whether a script runs in a browser page, a document at an address, and binds it as it loads                                                                                 |
| `@yaks/ui/keyboard`        | Browser: `keyboard(node)` makes room for a phone's keyboard on its page; `inView(el)`, `editable(el)`                                                                                   |
| `@yaks/ui/script`          | `script(fn)`: the text of a function a page runs alone in an inline script; a bundle puts it in place compiled apart (@yaks/esbuild/scripts)                                            |
| `@yaks/ui/idle`            | `whenIdle(run)`: run what a hidden view draws ahead once the tab is idle, so a press shows it drawn and still; `Later`                                                                  |
| `@yaks/ui/contributions`   | Browser-safe `gather` and `Contributions`                                                                                                                                               |
| `@yaks/ui/guide`           | `Guide`, `Specimens`, `Contents`, `Page`, `sections`, `stopsOf`, `stops`, `title`                                                                                                       |
| `@yaks/ui/routes`          | `page`, `routes`: the static browser guide at `/ui`                                                                                                                                     |
| `@yaks/ui/sheet`           | `Sheet` and `Style` define the kit’s terminal styling format.                                                                                                                           |
| `@yaks/ui/page-section`    | `section`, a page’s addressable part for its markup and site search, and `copyable`, words with a button that copies them                                                               |
| `@yaks/ui/space-pick`      | `spacePick`, a field that picks a space by name, and `spaceTile`, its logo or first letter                                                                                              |
| `@yaks/ui/<Part>.css`      | A part's stylesheet. On yaks.app, a Worker-rendered page links the compiler's copy under `__packages/@yaks/ui/` within the app mount.                                                   |

## Building parts

`el(tag, base)` makes a part. Falsy `mod` values drop, `class` adds classes,
`elRef` supplies the element's ref, and other props pass to the element.
`block(tag, base, elements)` attaches parts by name. Compose a surface from
`Surface`, `Surface.Raised`, `Surface.Press` or `Surface.Well`: they supply
flat, elevated, interactive and inset paint. A part adds its layout, while the
skin supplies the shared edge, shadow and interaction tokens. Every composition
includes these primitives, including a subset kit.

```ts
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { block, el, Surface } from '@yaks/ui'
import { equal } from '@yaks/testing'

const Mark = el('span', 'Mark')
const Receipt = block(Surface, 'Receipt', { Title: 'h2' })
equal(
  renderToString(
    h(
      Receipt,
      {},
      h(
        Receipt.Title,
        {},
        h(Mark, { mod: ['active', false], class: 'extra' }, 'Ready'),
      ),
    ),
  ),
  '<section class="Surface Receipt"><h2 class="Receipt_Title"><span class="Mark Mark-active extra">Ready</span></h2></section>',
)
```

An `href` makes a part an anchor. `Surround` carries the enclosing anchor's
href: a nested part with the same href keeps its original tag, and a different
href becomes `role="link"` with `data-href`. The application handles following
`data-href`.

```ts
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { Id, Tile } from '@yaks/ui'
import { equal } from '@yaks/testing'

equal(
  renderToString(
    h(
      Tile,
      { href: '/a' },
      h(Id, { href: '/a' }, 'A'),
      h(Id, { href: '/b' }, 'B'),
    ),
  ),
  '<a href="/a" class="Tile"><span class="Id">A</span><span role="link" tabindex="0" data-href="/b" class="Id">B</span></a>',
)
```

## List rows

Put `Rows` directly inside `Card` for a list that fills the card. Each
`Rows.Item` can have a leading `Rows.Mark`, a `Rows.Main` text column,
`Rows.Status` and `Rows.Actions`. The columns align across the list. `Rows.Name`
and `Rows.Meta` in `Rows.Main` each truncate to one line. Use
`Rows.Detail mod="plain"` below the columns for text that needs to wrap.

For an expandable row, put `Rows.Name mod="line"` directly in the summary of
`More mod="row"`. The name fits one line while closed and wraps in full when
open. See [entity context menus](../ux/README.md#entity-context-menus) for
actions on the row.

Put `Rows.Open` inside `Rows.Name` to make the whole row a link. Buttons in
`Rows.Actions` stay independently clickable. Use `mod="compact"` on
`Rows.Actions` to keep a menu beside the name even on narrow screens. For
feedback beside a control, put `ErrorNotice.Slot mod="side"` inside
`Rows.Actions mod="feedback"`.

When a count loads separately, render `Rows.Status mod="count"` from the start
to reserve its space. Wrap the unit in `Rows.Unit` to hide it on narrow screens
and give the control an accessible label that includes the unit. `Rows.Signal`
reserves space for one icon beside the actions.

## Motion

Motion is the kit's, not a page's: a few timings and easings as tokens, and
every part that opens, arrives, leaves or completes moves by them. They are in
derived.css, which every composition wears whatever its skin, so a skin that
replaces a part's sheet keeps the timings.

| Token              | Value                          | For                                               |
| ------------------ | ------------------------------ | ------------------------------------------------- |
| `--motion-fast`    | 120ms                          | a press, a check, a chevron turning               |
| `--motion`         | 200ms                          | a fold, a menu, a row arriving or leaving         |
| `--motion-slow`    | 280ms                          | a dialog or a panel coming over the page          |
| `--motion-stagger` | 24ms                           | the beat between rows arriving                    |
| `--ease-out`       | `cubic-bezier(.2,.8,.2,1)`     | what arrives                                      |
| `--ease-in`        | `cubic-bezier(.8,0,.8,.2)`     | what leaves                                       |
| `--ease-spring`    | `cubic-bezier(.34,1.56,.64,1)` | a little past and back: menu buttons, done checks |

Under `prefers-reduced-motion: reduce` every duration is `0s`, so a part that
times its motion by the tokens holds still with no rule of its own. A new
transition or animation reads these; a number of its own is a second timing.

Opening and closing surfaces set the inherited `--scrollbar-ink` token to `0%`
while they move. Scrollbars become visible again when the surface settles. The
scrollport keeps its dimensions and scroll position. Set the token in the motion
keyframes, as `Pop` does, or restore the inherited value at the end of a
transition with `step-end`.

What moves:

- **Folds:** every `details` (`More`, `Setup`, `Disclosure`) opens to its height
  and closes back with clipping during motion. Floating menus use their own
  opening animation. Chevrons turn with the spring.
- **Lists:** a list marked `data-arrive` draws each row in a beat after the one
  before. A row marked `data-leaving` fades and closes its gap. Both motions
  stay inside the row's layout bounds. `morph` (@yaks/ui/navigate) plays a row's
  way out by itself when a redraw drops it from a `data-arrive` list; elsewhere
  `leave(el)` from @yaks/ui/motion plays it and answers when to take it away.
  Menu items and the Friends list are `data-arrive`.
- **What floats:** a floating `Menu`, a `Popover`'s body and a `Toast` come out
  of where they were asked for (`Pop`, its distance `--pop-rise`); a `Modal`
  dims the page and rises, and plays it backwards to close; the `Dock` panel
  grows out of its launcher with a spring. At a phone's width a `Layer` slides
  from its edge instead.
- A `Shell.Aside` opens and closes at the same pace as the left navigation.
  Where space is tight it slides over the page from the right. Only the panel
  casts a shadow. The document underneath stays at full brightness. Add
  `Shell.Pane` for a third column that needs the aside to fold away sooner. Use
  `AsideFold` for the desktop toggle and `AsideOpen` and `AsideClose` for the
  overlay links.
- In every skin, `:hover` brightens pressable surfaces. `:active` darkens them
  even while the pointer remains over them. Raised controls change shadow depth
  so the clickable area stays still. Use `transition: var(--press-transition)`
  on the resting control so its colour, edge and shadow blend through a click
  into selection. Over a textured face, keep one gradient and change its
  `--press-tint` between `--hover` and `--pressed`. Swapping gradients flickers.
- Page tabs and sidebar entries share `navigationTab` for selection, hover and
  press feedback. Keep link colors and underlines off tabs even with an `href`.
- Use the inset `Surface.Well` for text inputs and textareas. Focus draws one
  ring over the edge of the well. For a composite field, put a bare input inside
  the well so the outer edge alone shows focus. Selects and menu buttons share
  the raised `Surface.Press` with other buttons.
- The menu list sets its own type and spacing so a menu opened from a caption
  looks the same as one opened from a card.
- The menu icon turns ⋯ to ⋮ as its menu opens. Check marks spring in when a
  check is selected or a copy succeeds (`Done`).

The style guide shows each: the timings and a list arriving and leaving under
base, a fold to open, the menu button, a dialog and the Friends panel to open,
and a toast to replay. Each plays with no script, so it is judged there.

## Base kit

| component     | parts                                                                                                                                                                                  | variants                                                                                                                                                                                               |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Dot`         | the pip                                                                                                                                                                                | shapes `ring` `dashed` `half` `pulse` `check` `cross` `alert`; tones `info` `active` `positive` `negative` `caution` `accent` `special`                                                                |
| `Id`          | an identifier                                                                                                                                                                          | `hover`, `retired`                                                                                                                                                                                     |
| `Stamp`       | a moment, said in words                                                                                                                                                                |                                                                                                                                                                                                        |
| `Tabs`        | `Tab`, `Badge`; `TabSet` holds their panels: `Legend`, `Item` (an `Input` radio, its `Tab`, its `Panel`)                                                                               | `Tab-on`, `Tab-hover`, `Tab-line` (one terminal line per control); a set's checked radio lights its tab                                                                                                |
| `Menu`        | `Item`, `Rule`                                                                                                                                                                         | `Item-hover`, `Item-danger`                                                                                                                                                                            |
| `Tip`         | a tooltip                                                                                                                                                                              |                                                                                                                                                                                                        |
| `Field`       | a text field                                                                                                                                                                           | `bare`; `lines` makes it a textarea, `choose` a `Select`, `caret` shows the caret in a terminal                                                                                                        |
| `Select`      | one choice among several at the control height, its caret at the end: a native select inside; `Button`, `List`, `Option`, `Value` for a fold of links (the space switcher)             | `bare`; the list it opens is @yaks/ux/select's                                                                                                                                                         |
| `At`          | `End`: a field with a fixed ending beside it                                                                                                                                           |                                                                                                                                                                                                        |
| `Check`       | `Input`: a check box or a radio and its words                                                                                                                                          |                                                                                                                                                                                                        |
| `Pills`       | `Item` (the label of its `Input`, a radio or a check box): a few choices side by side                                                                                                  | `Item-on`; a checked input lights its pill                                                                                                                                                             |
| `Form`        | `Field`, `Label`, `Optional`, `Hint`, `Line`, `Actions`: a form, its fields and what sends it                                                                                          |                                                                                                                                                                                                        |
| `Drop`        | `Zone`, `File`, `Say`, `Choose`, `Hint`, `Chosen`, `Item`, `Picture`, `Kind`, `Name`, `Size`, `Note`, `Said`                                                                           | `gather` (takes a drop anywhere on it), `over`; `Zone-over`, `Item-unread`                                                                                                                             |
| `DropField`   | `Zone`, `Pick`, `Or`, over `Drop`'s `File`, `Choose`, `Chosen`, `Said`                                                                                                                 | `Value-secret` (masked)                                                                                                                                                                                |
| `Notice`      | a line the page says back                                                                                                                                                              | `negative`                                                                                                                                                                                             |
| `ErrorNotice` | A page banner or a notice in `ErrorNotice.Slot` beside the failed action                                                                                                               | `Slot-above`, `Slot-end`, `Slot-reserved`, `Slot-side`                                                                                                                                                 |
| `Choices`     | A raised surface around a scrolling `List`. Each `Item` holds `Text`, a `Note` and an optional `Subtitle` on its own line.                                                             | `List-inline` (on an existing surface), `code` (code face), `Item-on` (picked), `Item-hover`                                                                                                           |
| `Button`      | a press                                                                                                                                                                                | `add`, `danger`, `go` (the one to press), `quiet`                                                                                                                                                      |
| `Copy`        | words to paste elsewhere, in the mono face, and a `Button` wearing `Copy_Go`, a copy glyph, that copies them (`what` names them)                                                       | `copied` (a check in the glyph's place)                                                                                                                                                                |
| `Chip`        | `Tag`: a short label (a name set as a token in a hue), and what it is a kind of                                                                                                        | hues `0` to `5`, `ghost`, `quiet`, `code`, `suggestion` (a link with an optional `Pills.Remove`)                                                                                                       |
| `Chips`       | a row of chips that wraps                                                                                                                                                              |                                                                                                                                                                                                        |
| `Address`     | `Name`: a web address, the name in it set apart                                                                                                                                        |                                                                                                                                                                                                        |
| `Icon`        | a glyph in lines, drawn from a Lucide icon's nodes (`of`)                                                                                                                              |                                                                                                                                                                                                        |
| `Logo`        | an integration's name with its logo in front (`src`), a plug where it has none; `Mark`, the logo alone                                                                                 |                                                                                                                                                                                                        |
| `Match`       | words that match what was sought, marked in place; `marked(text)` marks the runs @yaks/fts sets between `\x01` and `\x02`                                                              |                                                                                                                                                                                                        |
| `Value`       | a stored value                                                                                                                                                                         | shapes `text` `num` `bool` `id` `time` `json` `nil`                                                                                                                                                    |
| `Reason`      | `Item`, `Key`, `Value`, `Access`: why a person is asked to do something                                                                                                                |                                                                                                                                                                                                        |
| `Pairs`       | `Key`, `Value`                                                                                                                                                                         |                                                                                                                                                                                                        |
| `Tile`        | `Icon`, `Id`, `Kind`, `Title`, `Note`, `Count`, `Sub`, `End`                                                                                                                           | `on` (the one picked), `hover`, `dim`; `Sub-negative`; `Icon` tones `info` `active` `positive` `negative` `caution` `accent` `special`                                                                 |
| `Rows`        | `Item`, `Mark`, `Main`, `Name`, `Open`, `Meta`, `Status`, `Unit`, `Signal`, `Actions`, `Form`, `Detail`, `Link`, `Line`, `Toggle`, `Kind`, `More`, `Note`                              | `held`, `nested`, `ordered`, `quiet`, `ruled`, `Status-count`, `Actions-compact`, `Actions-feedback`, `Item-split`, `Detail-inset`, `Detail-plain`                                                     |
| `Card`        | `TitleBar`, `Action`, `Form`, `Mark`, `Link`, `Head`, `Name`, `Title`, `Status`, `Actions`, `Sub`                                                                                      |                                                                                                                                                                                                        |
| `Report`      | `Total`, `Unit`, `Plot`, `Span`, `Tops`, `Column`, `Heading`, `List`, `Item`, `Label`, `Value`: a card that counts something                                                           |                                                                                                                                                                                                        |
| `Group`       | a heading over a run of cards                                                                                                                                                          |                                                                                                                                                                                                        |
| `Empty`       | `Title`: nothing here yet, what will be, and how to start                                                                                                                              |                                                                                                                                                                                                        |
| `State`       | how something stands, in a word beside a `Dot`                                                                                                                                         | tones as `Dot`'s                                                                                                                                                                                       |
| `Loading`     | `Mark`: a read in progress, and what is at work on it                                                                                                                                  |                                                                                                                                                                                                        |
| `Chart`       | `Plot`, `Line`, `End`, `Bar`, `Mark` (a day something changed), `Tip`: a series over time                                                                                              | `line`, `bars`                                                                                                                                                                                         |
| `Funnel`      | `Step` (`share`, 0 to 1), `Label`, `Bar`, `Value`, `Note`: how many got how far, a bar a step narrowing as a funnel                                                                    |                                                                                                                                                                                                        |
| `Section`     | `Title`, `Count`, `Note`, `Sub`                                                                                                                                                        | `compact`, `Title-compact`, `Note-refused`                                                                                                                                                             |
| `Timeline`    | `Item`, `When`, `Who`, `What`                                                                                                                                                          |                                                                                                                                                                                                        |
| `Turns`       | `Turn`, `Who`, `Text`, `More`                                                                                                                                                          | `Turn-on` (the one a page is about), `Turn-quiet` (a tool's)                                                                                                                                           |
| `Passage`     | `By`, `Title`, `Who`, `Text`: a passage of a longer text in a list, who said it, when, where, and the words cut to two lines                                                           |                                                                                                                                                                                                        |
| `Body`        | the text of a thing, to be read, at its measure                                                                                                                                        | `short`; `typed` (a press types into it)                                                                                                                                                               |
| `More`        | `Summary`, `Body`, `Mark` (opens a `More` that is not a `details`), `Label`, `Value`: what most people never need, folded under one line                                               | `quiet` (a step in a conversation), `on` (running), `no` (did not work)                                                                                                                                |
| `Doc`         | `Title`: a document read and typed into, its title over its text                                                                                                                       | `typed` (a press types into it)                                                                                                                                                                        |
| `Quote`       | `Text`, `By`, `Note`: words somebody said, who said them, when, where                                                                                                                  |                                                                                                                                                                                                        |
| `Diff`        | `Line`, `Skip`: two versions of a text line by line; given `before` and `after` it lays them out                                                                                       | `Line-gone`, `Line-added`                                                                                                                                                                              |
| `Printed`     | `Sheet`, `Part`, `Text`, `Margin`, `Rule`, `Proposal`, `Line`, `Peek`, `Label`: a text as a model is given it, in parts on one sheet, each with a margin                               | `Part-pending`, `Part-gone`, `Line-open`                                                                                                                                                               |
| `Shares`      | `Share` (`share`, 0 to 1): a whole split into its shares as one bar, each a link to its part                                                                                           | `Share-pending`, `Share-gone`                                                                                                                                                                          |
| `Edit`        | a value typed over where it stands, or a control that reads as a value                                                                                                                 | `fit`                                                                                                                                                                                                  |
| `Prop`        | `Val`, `Hand`, `Pop`, `Tab`, `Row`, `Find`, `Query`                                                                                                                                    | `live`; `Val-nil`, `Hand-empty`, `Pop-list`, `Tab-on`, `Row-none`                                                                                                                                      |
| `Overlay`     | a position floating above the page                                                                                                                                                     |                                                                                                                                                                                                        |
| `Peek`        | `Head`, `Body`, `Grip`: a card floating over the page, showing one thing whole without leaving it                                                                                      | `sized` (sized by hand)                                                                                                                                                                                |
| `Palette`     | `Box`, `Line`, `Head`, `Hit`, `Page`, `Message`: a query and its choices above the page. `Search` holds an inline `Combobox` and its `Notice` inside a card, on one left edge          | `drag`, `Hit-sel` (picked), `Head-demoted`                                                                                                                                                             |
| `Table`       | `Head`, `Body`, `Row`, `Heading`, `Cell`, `Toggle`, `Indent`                                                                                                                           | `Row-picks`, `Row-focus`, `Row-hover`; `Heading-sorts`, `Heading-asc`, `Heading-desc`, `Heading-num`; `Cell-num`, `Cell-key`, `Cell-prose`; `Toggle-open`                                              |
| `Pager`       | `Span`, `Step`                                                                                                                                                                         | a `Step` is `disabled` with nowhere to go                                                                                                                                                              |
| `Shell`       | `Side`, `Brand`, `Find`, `Item`, `Icon`, `Glyph`, `Label`, `Count`, `Shade`, `Main`, `Bar`, `Menu`, `Title`, `Tools`, `Body`, `Content`, `Grip`, `Aside`, `Pane`                       | `open` shows the left sidebar, `shut` folds the right aside, `sheet` puts the page on a card, `float` floats the bar over a full-height body at a phone's width, and `Item-on` marks the current place |
| `Panes`       | `Pane`, `Top`, `Body`                                                                                                                                                                  | `Pane-nav`, `Pane-main`, `Pane-on`; `Pane-aside` (a nav that goes after the page where the panes stack); `Pane-side` (beside the page, a chat's width)                                                 |
| `Head`        | `Title`, `Id`, `Kind`, `Sub`, `Facts`                                                                                                                                                  | `Sub-refused`                                                                                                                                                                                          |
| `Notes`       | `Item`, `Text`, `Who`, `When`, `Children`                                                                                                                                              | `Item-done`                                                                                                                                                                                            |
| `Composer`    | `Field`, `Well`, `Choice`, `Tools`, `Send`, `Attach`, `File`, `Voice`, `Stop`, `Name`, `To`, `Figure`, `Status`, `Form`: one row to write and send in, the field growing from one line | `Form-inline`; `data-busy` shows `Stop` in `Send`'s place                                                                                                                                              |
| `Index`       | `Group`, `Head`, `Item`                                                                                                                                                                | `Head-on`, `Item-on`, `Item-hover`                                                                                                                                                                     |
| `SideNav`     | `Link`, `Mark`, `Label`, `Note`, `Rule`, `Edge`, `Group`, `Toggle`, `Tree`                                                                                                             | `Link-on` (the page you are on), `Link-within` (its tree holds that page), `Link-hover`; `column` (a column at every width), `alone`, `rail`                                                           |
| `Contents`    | `Label`, `List`, `Item`, `Link`, `Menu`, `Summary`; `contents(entries)` draws it                                                                                                       | `Link-on` (the section in view), `Item-sub`                                                                                                                                                            |
| `Catalog`     | `Group`, `Heading`, `Entry`, `Title`, `Sub`                                                                                                                                            |                                                                                                                                                                                                        |
| `Gallery`     | `Figure`, `Caption`, `Stage`                                                                                                                                                           |                                                                                                                                                                                                        |

`markdown(text)` from `@yaks/ui/prose` draws Markdown (@yaks/markdown) in a
flowing `Body`: what an Operator's replies and a yaks app's chat replies are
drawn with.

A `hover` variant lets specimens show a pseudo-class without a pointer. Every
piece supplies specimens; use them to see the parts and their variants without
inventing application behavior.

A `Tile` is one thing in a list. Its pieces are written flat, in any order: the
tile sets its `Icon`, its words (the title line over the `Sub`) and its `End`
side by side on a row that never wraps, so the icon keeps its title's line. A
tile given an `onClick` is a button, picked from its list: `aria-current` says
whether it is the one `on`.

```ts
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { Tile } from '@yaks/ui'
import { equal } from '@yaks/testing'

const pick = () => {}
equal(
  renderToString(
    h(
      Tile,
      { mod: 'on', onClick: pick },
      h(Tile.End, {}, 'Lv 3'),
      h(Tile.Sub, {}, 'Under way'),
      h(Tile.Title, {}, 'Wolves at the mill'),
      h(Tile.Icon, {}, '◆'),
    ),
  ),
  '<button type="button" aria-current="true" class="Tile Tile-on">' +
    '<span class="Tile_Icon">◆</span><span class="Tile_Text">' +
    '<span class="Tile_Line"><span class="Tile_Title">Wolves at the mill</span></span>' +
    '<span class="Tile_Sub">Under way</span></span>' +
    '<span class="Tile_End">Lv 3</span></button>',
)
```

```ts
import { kit } from '@yaks/ui'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { equal } from '@yaks/testing'

for (const piece of Object.values(kit)) {
  const samples = piece.specimens()
  equal(samples.length > 0, true)
  for (const [label, tree] of samples) {
    equal(label.length > 0, true)
    equal(renderToString(tree).length > 0, true)
  }
}
```

`Field` uses an input or, with `lines`, a textarea. `caret` supplies the
terminal's `data-caret`; a browser uses its own caret. `Stamp` displays words
supplied by its caller; `relative` can produce those words from a time.

```ts
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { Field, relative, Stamp } from '@yaks/ui'
import { equal } from '@yaks/testing'

const now = Date.parse('2026-09-29T12:00:00Z')
equal(
  renderToString(h(Stamp, {}, relative('2026-09-29T11:55:00Z', now))),
  '<span class="Stamp">5 minutes ago</span>',
)
equal(
  renderToString(h(Field, { lines: true, caret: 0, placeholder: 'Notes' })),
  '<textarea placeholder="Notes" data-caret="0" class="Surface_Well Field"></textarea>',
)
```

`Table` uses a CSS grid with subgrid rows and accessibility roles. `cols` names
the column tracks; apply matching variants to cells. Text cuts short with an
ellipsis, `num` sets right, and `prose` wraps. The table owns its `style` prop
to carry those tracks. A table wider than its place scrolls sideways inside
itself, so the page never does; put a border on the surface around it. Sorting
and selection belong to its caller. `Table.Sort` is a native button for a
heading; `@yaks/ux` supplies controlled sorting with raw values.

A table can be a tree. A row holding rows starts its first cell with a `Toggle`,
`Toggle-open` while the rows it holds show under it; a row sits one `Indent`
deep for each row it is under, and an `Indent` stands where a row holds none. An
`Indent` is as wide as a `Toggle`, so every row's words line up under its
parent's, in a browser and in a terminal. What a `Toggle` opens is its caller's.

```ts
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { Table } from '@yaks/ui'
import { parseHTML } from 'linkedom'
import { equal } from '@yaks/testing'

const tree = h(
  Table,
  { cols: ['num'] },
  h(
    Table.Head,
    {},
    h(Table.Row, {}, h(Table.Heading, { mod: ['num', 'desc'] }, 'Pages')),
  ),
  h(Table.Body, {}, h(Table.Row, {}, h(Table.Cell, { mod: 'num' }, '412'))),
)
const html = renderToString(tree)
equal(html.includes('role="table"'), true)
equal(
  parseHTML(html).document.querySelector('[role=columnheader]')?.textContent,
  'Pages ↓',
)
equal(html.includes('class="Table_Cell Table_Cell-num">412'), true)
```

Place page actions after `Toolbar.Text`. Search, icon buttons and page tabs
share one row and one control height. Put `Search` first in the actions of a
toolbar or card title bar. Its icon button expands to the standard search field.
Escape clears the query and returns to the button. Leaving an empty field also
collapses it. If the title needs its own line, the actions stay together. An
overflowing action row scrolls horizontally. `Toolbar-plain` wraps controls
without a background or edge.

A list a person may add to has `Toolbar.New` last in its title bar, in a
`Toolbar` or in `Shell.Tools`: `label` says what it makes (`New task`) and
`href` is where it is made. A narrow bar shows only its plus, the label still
its name and its tip.

`Rows.Note` is a full-size muted line for an empty list or a count of items left
out.

## Themes and skins

A **theme** supplies a stylesheet defining custom properties and the same colors
as values for terminal sheets (`Theme`). `Colors` names color roles: background,
ink, links, headings, states, stored values and code syntax; `hues` holds six
colors for `Chip`. The themes are `gouache`, `everforest`, `rosepine`, `linen`
and `clover`. Gouache is the default and Clover is yaks.app’s product theme.
Browser themes offer light and dark schemes selected by `color-scheme`; terminal
colors use the dark scheme. Gouache's light scheme is yak.sh's paper and ink,
its dark scheme yak.sh's terminal windows, so a page that sets
`color-scheme: dark` on one element paints that element dark. Themes also set
fonts, spacing, reading measure, radius and shadow.

The CSS custom properties use the same names as `Colors`:

- Background and ink: `--bg`, `--surface`, `--card`, `--border`, `--border2`,
  `--text` (what a thing says), `--muted` (what describes it: keys, facts,
  stamps, ids), `--dim` (only what is not there: a nil, a placeholder, a
  separator). A theme's colours are its palette's own; `--text` and `--muted`
  come from the palette's darker greys so they read on the three floors, and the
  hues are as the palette gives them.
- Fills: `--bg-fill`, `--surface-fill`, `--card-fill`, and a Shell's
  `--floor-fill` for the paper its page lies on. Each is its colour under the
  skin's `--texture`, as one `background`. A surface paints its fill, never its
  colour alone, and whatever opens into a surface (a sidebar's current tab, a
  lit tab) paints that surface's fill, so the two cannot differ in tone. Pencil
  sets `--texture` to its grain inside a Shell, where panes scroll apart and the
  grain cannot lie over the whole page; each fill is attached to what it paints
  (`local`), so it scrolls with that pane. Two panes' tiles then do not line up
  where they meet, which the grain's noise hides; a flat colour beside a grained
  one does not hide, which is what this rule prevents.
- Selection and the primary action: `--accent`; links: `--link`; section titles:
  `--heading`, the text's own ink in both themes: a heading is set apart by size
  and weight, never a hue.
- Dot tones: `--info`, `--active`, `--positive`, `--negative`, `--caution`,
  `--special`.
- Values: `--number`, `--literal` (true, false, null), `--time`, `--who`; code
  syntax: `--keyword`, `--string`, `--fn`, `--type`, `--attr`.
- Chip hues: `--hue-0` through `--hue-5`.

Fonts use `--font` and `--mono` (what is copied or typed: ids, shas, code); type
uses `--size` and `--small`, defaulting to 14px and 12px; spacing uses `--gap`,
`--radius` and `--measure`; raised boxes use `--shadow`. The base CSS derives
`--half-gap`, `--soft` and the touch target floor `--tap`.

Put page sections in a `Stack` or grid and space siblings with the parent’s
`gap`. Keep components free of outer margins. Plain parents of sibling cards
also get the default stack layout.

A **skin** supplies CSS by piece name and optional terminal sheet and native
replacements (`Skin`). An entry's `css` replaces the piece's own; its `over` is
laid on top of whichever the piece wears, so a skin adds to a piece without
copying it. A missing entry uses the kit's rendering. `paper`, the default, lays
yak.sh's paper grain, fine link underlines and medium headings over the
document's defaults (`base`); `ledger` replaces Head and Tile with printed
labels and ruled records, and lays its labels over Button and Tabs. Other pieces
retain the kit's rendering.

### Offering a choice of skins

Build each composition separately with `stylesheet`. Link the chosen sheet
before your own CSS. Only its URL belongs in `href`. Put the other URLs in
`data-skins` so a change in settings can reuse that link.

```html
<link rel="stylesheet" href="dawn.css"
  data-skins='{"dawn":"dawn.css","dusk":"dusk.css"}'>
```

Import `skinChoice` and `wearSkin` from `@yaks/ui/skins`. The first takes a
nonempty list of choices with a `name` and a saved name, returning the match or
the first choice. Use it to pick the initial sheet. When a person changes their
preference, call `wearSkin(name)`. The link stays in place, and the page keeps
forms and focus. Neither helper imports the kit registry.

### Clover

The [Clover guide](/ui?theme=clover&skin=clover) shows the `clover` theme and
`cloverSkin` together. The skin paints linen behind smooth cards and raised
buttons. Static cards have a softer edge and shadow than clickable cards. The
current sidebar tab joins the panel, continuing its texture. The native host
uses the same skin with `cloverLight` or `clover.colors` (dark). `--bubble` and
`Colors.bubble` give the reader’s messages a distinct background.

### Pencil and fine line

The [Pencil guide](/ui?theme=linen&skin=pencil) shows `pencil` with `linen`. The
native host uses the same skin with `linenLight` or `linen.colors` (dark).
Native controls use graphite outlines and offset shadows in place of the
browser’s filters and hatching.

`pencil`, worn with `linen` on yaks.app's home page, draws some lines by hand
and leaves others fine. Which is which depends on what the line does, never on
which page it is on:

- **Pencil draws a thing.** That covers the outline of anything a person sees as
  one object: a card, a panel, a popover, a menu, a dialog, a toast, a tip, a
  list of suggestions, a bar of pending changes. It covers the outline of every
  control: a press, a field, a tab, a chip that acts. It also covers the rule
  that splits one thing into its parts: a head from its body, a foot, the
  sections of a card, the groups of a menu or a nav.
- **What floats or can be pressed stands on its hatch**, the pencil's shadow,
  never a soft one.
- **A fine line sits between like things.** That is one pixel of `--border`
  between the rows of a list, the lines of a table, the days of a transcript, or
  under a chart's columns, and the frame round a picture, a swatch or a meter's
  track.

To tell which one a line needs, ask whether it bounds a thing or splits one
thing into parts (pencil), or separates many things of one kind (a fine line).
The friends panel is the example: its frame and the rules under its head and
over its foot are pencil, and the hairlines between friends are fine.

A part gets the pencil by composing `Surface`, not by drawing a border of its
own. `Surface` is a flat thing, `Surface.Raised` floats over the page,
`Surface.Press` is pressed, and `Surface.Well` is typed in. `Surface.Head` and
`Surface.Foot` are ruled off from what the surface holds. `tagged(look, tag)`
puts one of them in another element. In any other skin the same parts draw plain
lines: `--edge-color` for an outline and `--border2` for a rule.

A **composition** supplies `{ kits, theme, skin?, ux? }` to render a page and
its guide (`Composition`). `composition` is the base kits in `gouache` and
`paper`; a host that names no theme wears it. `parts` flattens its kits, keeping
unique names bare and qualifying shared names as `kit/name`. A skin can target
one kit with `kit/name`; a bare skin key matches every kit, with scoped entries
taking precedence. `stylesheet` loads the theme, then one CSS rendering per
piece in kit order; it resolves relative CSS `url()` and quoted `@import`
addresses against each stylesheet's URL. `sheet` combines the selected terminal
entries, including the base entries for [@yaks/tui](../tui/README.md)'s widgets,
and `native` combines the native ones.

```ts
import { composition, ledger, native, sheet, stylesheet } from '@yaks/ui'
import { equal } from '@yaks/testing'

const dressed = { ...composition, skin: ledger }
const css = await stylesheet(dressed)
equal(css.includes('.Button'), true)
equal(sheet(dressed).Button.bold, true)
equal(sheet(dressed).Field.fg, dressed.theme.colors.text)
equal(
  native(dressed)['Button-go'].backgroundColor,
  dressed.theme.colors.accent,
)
```

## Contributions

**Contributions** are named kits, UX specimens, themes and skins from a
[plugin](../graph/README.md#data-model)'s browser-safe `./ui` facet
(`Contributions`). `gather` combines facets and refuses duplicate contribution
names. A kit's stylesheets travel with its pieces, so pieces can live in another
package. `ux` holds descriptions and specimens for controlled
[@yaks/ux](../ux/README.md) components; the guide does not load their behavior.

```ts
import { createElement as h } from 'react'
import { gather } from '@yaks/ui/contributions'
import { kits, skins, themes } from '@yaks/ui/ui'
import { type Composition, parts } from '@yaks/ui'
import { equal, throws } from '@yaks/testing'

const extra = { ...kits.base.Dot, Component: () => h('span', {}, 'extra') }
const all = gather([{ kits, themes, skins }, {
  kits: { extra: { Extra: extra } },
}])
const c: Composition = { kits: all.kits!, theme: all.themes!.rosepine }
equal(parts(c).Extra.Component, extra.Component)
await throws(() => gather([{ kits }, { kits }]))
const shared = parts({ ...c, kits: { first: kits.base, second: kits.base } })
equal(shared['first/Button'], kits.base.Button)
equal(shared['second/Button'], kits.base.Button)
```

## Style guide

`Guide` shows each piece's description and specimens, grouped by kit, and UX
specimens. `Specimens` shows one entry and, when a skin is selected, whether it
uses the skin or the kit. `Contents` links to each entry. A **stop** is the id
of the whole guide, a group or an entry (`stopsOf`); `Page` renders one stop.

```ts
import { createElement as h } from 'react'
import { renderToStaticMarkup as html } from 'react-dom/server'
import { composition, ledger } from '@yaks/ui'
import { Contents, Page, stopsOf } from '@yaks/ui/guide'
import { equal } from '@yaks/testing'

const c = { ...composition, skin: ledger }
equal(stopsOf(c).includes('Button'), true)
const page = html(h(Page, { stop: 'Button', composition: c }))
equal(page.includes('data-skin="skin"'), true)
equal(page.includes('skin rendering'), true)

const entry = (stop: string) => ({ href: `#${stop}` })
equal(
  html(h(Contents, { composition: c, entry })).includes('href="#Button"'),
  true,
)
```

The selected page's specimen carries its skin coverage in `data-skin` and
metadata. Its `Gallery` holds the examples; the caller supplies contents links.

A plugin's `beside` contribution draws the specimens as another platform does
(`Beside`), and the guide sets each one beside the browser's, with what the
platform says of the part. [@yaks/native](../native/README.md#in-a-browser)
contributes the iPhone's.

`routes(host?)` serves `/ui` as static HTML with inline CSS, contents and theme,
skin and scheme links, and `/ui/file` the files its CSS points at (pencil's line
and grain), only those. A host supplies gathered contributions as `host.ui`; the
default shows the base kit. Query parameters select the rendering, for example
`/ui?theme=rosepine&scheme=light&skin=ledger`.

```ts
import { routes } from '@yaks/ui/routes'
import { equal } from '@yaks/testing'

const [route] = routes()
const response = await route.handle(
  new Request(
    'https://example.com/ui?theme=rosepine&scheme=light&skin=ledger',
  ),
)
const html = await response.text()
equal(response.headers.get('content-type'), 'text/html; charset=utf-8')
equal(html.includes('color-scheme: light'), true)
equal(html.includes('skin rendering'), true)
```

Run `yak ui` to open the base guide in a terminal. Use j and k to walk its
contents, ↑ ↓ PgUp PgDn scroll, t changes theme, s changes skin, and q quits.
Clicking contents, theme or skin entries selects them. This interactive command
needs a terminal, so it is not run by this README's Deno examples.

```sh
yak ui
```

## Browser placement

`Float` renders its children into an `Overlay` fixed on `document.body`,
positioned on its anchor's live rectangle and carrying the originating tree's
React context. This avoids clipping and scaling by ancestors. `place` places a
fixed element above or below a rectangle, flipping and clamping to the viewport,
centered on it (`align` `'center'`, a tooltip) or from its start edge
(`'start'`, a field's suggestions, which `Combobox` floats that way and as wide
as the field, `--float-anchor-width`); `placeAt` positions it at a point,
optionally aligned right. `usePlaceAt` repeats placement when the element
resizes. `tips()` installs one delegated tooltip for `[data-tip]` per page.

This example needs a browser DOM, viewport measurements and `ResizeObserver`, so
the Deno example runner cannot run it. The supplied point is inside a viewport
larger than the overlay.

```ts ignore
import { createElement as h } from 'react'
import { render } from '@yaks/react/draw'
import { Float, placeAt, Tip, tips } from '@yaks/ui'
import { equal } from '@yaks/testing'

const anchor = document.createElement('button')
anchor.textContent = 'Details'
anchor.setAttribute('data-tip', 'Open details')
document.body.append(anchor)
const root = document.createElement('div')
document.body.append(root)
render(
  h(
    Float,
    { anchor: { current: anchor }, side: 'below' },
    h(Tip, {}, 'Details'),
  ),
  root,
)
equal(document.body.querySelector('.Overlay')?.textContent, 'Details')
const overlay = document.body.querySelector<HTMLElement>('.Overlay')!
placeAt(overlay, 100, 100)
equal(overlay.style.left, '100px')
tips()
render(null, root)
root.remove()
anchor.remove()
```

## Limits

Application meaning, state and press behavior belong to callers; reusable
interaction components belong to [@yaks/ux](../ux/README.md). Terminal rendering
belongs to [@yaks/tui](../tui/README.md). A terminal host supplies no `Float`;
`Float` itself returns no rendered children when there is no browser body.

## Highlights

`[data-yak-highlight]` outlines a target, revealing its containing sidebar while
the mark is present. The `Highlight` part is the optional note beside it.
[Pointing and deep links](../ux/README.md#point-to-a-region-entity-or-control)
in `@yaks/ux/highlight` handle placement, scrolling and dismissal. For a brief
highlight, include the `Highlight` stylesheet and call `flash(element)` from
`@yaks/ui/highlight-target`. It centers the element and clears the mark after
1.8 seconds. Call the returned function to clear it early.
