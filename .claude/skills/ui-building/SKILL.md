---
name: ui-building
description: >
  Use for any visible or interactive change, even a copy, CSS, layout, or
  keyboard fix, and when deciding whether a feature needs a screen, setting or
  button at all or is an agent's tool. Covers pages, entity renderers, UI/UX
  components, and terminal views. Try to break the UI while building it, then
  look at it yourself in a browser before landing. For @yaks/ui or @yaks/ux,
  include the affected style guide specimens at phone and desktop widths.
  Hosted apps also use yaks-app.
---

# Building UI

## What belongs on a screen

Before how a control looks, ask whether a person needs it at all. On yaks.app
an agent does the work and the person says what they want, so most of what a
feature can do never needs a control. Jeff, on a connection's dialog full of
them: "even this is too complicated. *I* don't even know what to do with this
stuff. why would a user ever click this stuff?" (M-753), and on its technical
settings: "that's for agents. same for most of advanced" (M-752).

Picture someone who has never heard of an API opening the screen. They come to
see what this is and whether it works, to do the one thing they came for, or to
answer a question. Draw that, and give the rest to an agent as a tool.

- **The owner decides** means an approval, not a form. The agent asks when the
  need comes up, in one plain sentence naming the thing and what will happen,
  and the person approves it. Giving an app access, making something public and
  limiting a key are all approvals.
- **An Advanced fold** usually holds what nobody decided to leave out. A tool is
  the place for it.
- **What an agent wrote for the person** (instructions, a description) is there
  to be read, so it isn't a field.
- **One main action** is on the face. Rare or dangerous ones, such as
  Disconnect or Delete, are in the ⋯ menu in the head and ask before they act.
- **Each piece of text** says what it is by its place or its label, and parts
  that differ look divided. Two lines that seem to disagree are one line.

Something a person must still find is a sentence they can read, such as "Limited
to reading receipts", with no control beside it.

## Looking at it

Try to break the UI while building it. Make up fixtures with
very long titles and names, include older rows, and scroll through a crowded
view. Try each state the change can show, including empty, slow
loading, and failure. Look at those states yourself in each changed browser
page from your checkout before landing, on a narrow 390 px phone and at
1280 px. Fix what looks wrong and look again.

- For a yaks.app checkout, use `stillPage` and `admin_browse` with `html: ".scratch/page.html"`.
  The default is a 390 px phone. Use `--width 1280 --height 800 --touch=false`
  for desktop and distinct `--to` directories for the screenshots. Open the
  images yourself. The [browser recipe](../end-to-end-checks/SKILL.md#a-live-page-in-a-browser)
  shows the scratch code and how to drive a page with `--steps`.
  A still drops scripts. For behavior that needs interaction, visit a fixture
  built with your checkout's scripts and assets using `--mockup`, then use
  `--steps` to drive it. For a hosted app, open its draft with `app_preview`
  at both widths.
- For @yaks/ui and @yaks/ux, also draw the kit's style guide from this checkout
  (`/style-guide/ui` on yaks.app, `/ui` on the standalone host). At both widths,
  look at each changed component in a page that uses it and scroll to its
  variants in the guide. Use light and dark schemes and the affected themes
  and skins. Add a specimen for any changed state the guide needs to show.
  On yaks.app's guide each specimen has an iPhone column beside it, drawn from
  the part's `native` entry. It says where a part has no entry, is left out, or
  is drawn by iOS's own control. Look at it when you change a part, and fix its
  `native` entry with its CSS.
- Read the changed terminal view with `lay`. In `yak ui`, `t` cycles the theme,
  `s` the skin, and `j`/`k` walk the guide. Exercise behavior in process with
  linkedom or `lay` ([end-to-end-checks](../end-to-end-checks/SKILL.md)).

The browser runs on Cloudflare. Looking is part of building the screen
(#15ce9bf9a5). Keep screenshots in `.scratch/` for your own review
(#302292486b). Reread task feedback before landing. Once a platform change
is live, revisit the changed state at both widths with `admin_browse`
using fixtures in `checks` and fix forward.

## Start with the kit

Use the [component lookup](../../../packages/ui/README.md#component-lookup)
and style guide specimens for how a screen looks, and the
[behavior lookup](../../../packages/ux/README.md#behavior-lookup) for what it
does. For a floating panel use `Float` or the kit's `overlay` prop on a part
such as `Choices` or `Menu`.

For a hosted app's UI, start with the space's Operator (`yaks-app`) and open the
app's `style-guide` before editing its theme or controls.

Everything a person sees here is drawn twice: once in a browser, once in a
terminal, from the same Preact tree. That only works because interface is three
kinds of component, each owning one thing (M-39550, D-336):

- **UI components** are how it looks: display-only parts in a kit. @yaks/ui
  holds the base kit.
- **UX components** are how it behaves: stateless, controlled by bundles, in
  @yaks/ux.
- **Domain components** are what it means: they own the data names, ask for
  their rows as queries, and send edits as patches. They live in the package
  that owns the data.

Kept apart, one tree paints in both places, a theme or a skin changes the look
without touching behavior, and the style guide can show every part on its own.
Let them blur and each screen grows its own look and its own behavior, and the
terminal quietly falls behind. Most of what follows is that one idea, met again
at each layer.

The words a domain component owns are `vocabulary`'s, and where a kit or a
`/views` facet is wired is `packages-and-plugins`. Proving what a screen does,
in your own process, is `end-to-end-checks`; its tests are `testing`.

Words a person reads say "click" with a mouse and "tap" on a touch screen
(`(pointer: coarse)`), never "press", which is for a key, and end with a period.

Name the thing in UI text. Jeff's words in T-5185: "try not to use pronouns in
UI; they're ambiguous". Use "Role" for an invitation's role field and name the
space in the option for access to the whole space. Labels, empty states and
refusals should make sense when read on their own.

On yaks.app, the space's Operator handles app failures. A person who runs
into one should see the Operator's progress in the app and on its card.
Use `repairStatus` (see `yaks-app`) so the message follows the work. Keep
diagnostics, code, test output, counts and IDs out of member views and
messages. When the person needs to act, ask in one plain sentence.

## Feel

We want screens that feel instant and light, the way a great native app does.
Build with the instincts of a frontend engineer who cares how it feels in the
hand: curious about what renders and why, quick to reach for the profiler rather
than a guess, happy when an update touches only what it must. @preact/signals is
there when a value moves fast.

## Two shelves

Start by looking at what's built, on both shelves.

The kit is how it looks. packages/ui/kit.ts lists the parts by group (Prose,
Marks, Controls, Navigation, Lists, Page). A text box is `Field`, picking one
of many (a sort, a space, a person, an app) is `Select`, suggestions as someone
types are `Combobox`, and a box and its send button on one line is `Composer`.
Both pickers float their lists over the page, so picking never moves what's
under them. `Choices` paints the rows inside those floating lists, and a few
choices shown in full on the page are `Pills`.

@yaks/ux is how it behaves, and its behavior lookup lists it. A list or table a
person filters and orders takes `Refine` (`RefineForm` on a server-drawn page). A chat or log that
stays at the newest line is `Conversation`, the box under it that keeps its
words through a reload is `Conversation.Box`, Enter sending a `Composer`'s
words is `sends` from `@yaks/ux/composer`, a form kept as a draft until its
save is answered is `Submit`, an edit shown at once and put back if refused is
`useStoreEdit`, a value changed in place is `Edit`, and an upload is
`bindUploads` drawing @yaks/ui's `Drop` (its `image` option for an icon or photo
replaced by a click, a drop or a paste).

When a screen needs a part the kit lacks or a behavior @yaks/ux lacks, it goes
into that package, where every screen and both hosts get it, rather than into
the screen. Behavior is the easier one to miss, because it is a few lines of
script: `pane.scrollTop = pane.scrollHeight`, a keydown listening for Enter, a
`localStorage.setItem` per keystroke. Each looks too small to deserve a
component, and that is how a dozen screens came to follow the newest line, send
on Enter and keep a draft each in their own way, each with its own bugs. Jeff,
2026-12-04: "if we're overemphasizing @yaks/ui and not also talking about (and
building) @yaks/ux, that's probably a gap" (M-108).

The pull the other way comes from packages/browse. The browsing app has parts
from before the kits: `block` parts in its components, styled in
packages/browse/styles.css (`Row`, `Tray` and more). One of
them sits beside the screen you're changing, already imported, and reusing it
feels like looking first. But it isn't a kit part, and two copies of one part
give two looks and two behaviors for one thing. Where the kit has the part, the
kit's wins and browse's goes; where it doesn't, port it. A port is a refactor,
not a copy: its look into a kit, its behavior into @yaks/ux, its data access
behind the host's interface, its meaning into the domain package, and browse
moves onto it in the same change. packages/kernel/Comments.tsx is one that made
the trip: its composer is the kit's `Composer` holding a `Field`, its words are
@yaks/draft drafts, and it lives with the comments it draws.

## Cards

Pass `title`, `subtitle`, `mark`, `status` and `actions` as needed to `Card`.
Use `titleAs` and `titleId` for the document outline. Use `Card.Action` for
each action in the title bar, including links and submit buttons. Give
`MoreMenu` the available actions and `as={Card.Action}`. The kit owns wrapping,
baseline, spacing and hover, shown in the Card specimens.

## Empty containers

Use the kit's composed containers for sections of content that can be empty.
Pass the body and give `empty` when the container should show an empty state.
Header titles and actions describe the body. An empty body can collapse the
container and the enclosing container with it. See Jeff's wording under
Composed UI containers in M-39550.

## Error messages

Keep the working parts of a page usable. Distinguish an unavailable list
from an empty one. Show progress beside the affected item, including when
the page reopens. From the saved work and its outstanding effect
(`effects-and-rules`), say what was kept, which step is waiting on what,
and who acts next. `progress` from `@yaks/effects/progress` selects the
message from those facts. Offer Unsend while delivery can still be stopped,
or a retry when the person can safely try again. A scheduled retry, a
reported problem and a repair in progress are different promises. Send
diagnostics to the tracker with `caught` from `@yaks/client/caught`.

Use `ErrorNotice` from `@yaks/ui/parts` for a page failure. Put the same notice
in `ErrorNotice.Slot` beside the action or inside its dialog to keep the page
still when the action fails. Place the slot in a full-width row, or use
`mod="reserved"` when an overlay would cover nearby controls. Leave the person's
edits available and tell them what failed and how to proceed. The kit guide
shows both placements.

## Control hints

Use the kit's Tip for a control's hover and keyboard focus hint. Give an
icon-only button an `IconButton` with a `label`. When a specialized control
draws its own icon, give it an accessible name and use `data-tip` for its
hint. Never use a native `title` attribute on a control.

## Forms

Build every form with `Form` from `@yaks/ui`. Put each field in `Form.Field`,
give it a `Form.Label` associated with the control by `htmlFor` and `id`, and
put any help in `Form.Hint` below the control. Connect the hint with
`aria-describedby` so it is read when the field gets focus. The field group
gives the label, control and help the same left edge and enough space to read at
phone width.

Use the kit controls wherever they exist: `Field` for text, `Select` for a
dropdown, `Check` with `Check.Input` for checkboxes and radios, `Form.Hidden`
for hidden values, and `Button` for submit. Use `Form.Field as="fieldset"` and
`Form.Label as="legend"` for a named group of radios or checkboxes. Use
`Form.Line` when controls belong on one line and `Form.Actions` for the submit
buttons. The kit owns spacing and styling within the form. Use page classes to
place the form in its surrounding layout. Add a missing treatment to the kit so
every form gets it.

```tsx
<Form method='post'>
  <Form.Field>
    <Form.Label htmlFor='mode'>Payment mode</Form.Label>
    <Select
      id='mode'
      name='mode'
      defaultValue='test'
      aria-describedby='mode-hint'
    >
      <option value='test'>Test</option>
      <option value='live'>Live</option>
    </Select>
    <Form.Hint id='mode-hint'>Test payments move no money.</Form.Hint>
  </Form.Field>
  <Form.Actions>
    <Button type='submit' mod='go'>Save</Button>
  </Form.Actions>
</Form>
```

## A UI part

A part lives in its author's kit as two files and a `Piece`
`{Component, css, sheet, description, specimens}` (packages/ui/theme.ts):

- `Name.ts`: the Preact part, made with `el` or `block` (packages/ui/el.ts),
  with semantic variants through `mod` (`Block_Element-modifier` class names).
  It also exports a one-line `description`, `sheet(colors)` (its terminal
  entries) and `specimens()` (its samples in the style guide).
  packages/ui/Tabs.ts is a small one to read first.
- `Name.css`: its look, reading only theme tokens.

Put page sections in a `Stack` or grid and space siblings with the parent’s
`gap`. Keep components free of outer margins.

A part is paint. It holds no state, reads no graph, imports no app, sets no
outer layout (margins, widths), and leaves the parts nested in it to style
themselves. That's what lets it sit anywhere and look the same. Nor does it
scroll itself: it takes its content's height, and only a frame a page puts
around it gets a scroll area. The one exception is `Table`, which scrolls
sideways inside itself when it is wider than its place, so no page wraps it.
In Chrome a box with `overflow: auto` and
`overscroll-behavior: contain` holds the wheel even when nothing in it
overflows, so a page drawing that part stops scrolling under the pointer. A part
made of other parts holds them, the way `Composer` holds a `Field` and a `Button`: an
`input` a part styles itself is a second text box beside `Field`, with its own
look in both hosts. A part that is another part is drawn as it, never by writing
its class: a report is a card (`block(Card, 'Report', …)`), copy's button a
`Button` (`Copy_Go`), and a caller makes a tab's panel a card with
`<TabSet.Panel as={Card}>` (packages/ui/el.ts).

A textarea is as tall as what is typed in it: `field-sizing: content`, set once
for every textarea in packages/ui/base.css and for yaks.app's `textarea.Field`
in packages/ui/pencil/Field.css, under a ceiling past which it scrolls. Never
size one with `rows` or grow it from script; a part sets a floor where an empty
one would be a sliver, and only a textarea sized on purpose, like an editor that
fills its pane, sets its own height. Jeff, 2026-10-30: "can all typical
textareas be made `field-sizing: content;`? put this in the ui skill or
something; i always have to ask."

Every input with an action (a chat, a reply, a comment, an answer, a line to
add by) is the kit's `Composer`: the field one line tall and growing, the
choice or the paperclip that adds files before it if any (`[+] [input]
[Send]`), its button (or icon tools and the button) to its right, all one
height so they line up. Files held to send sit inside the field's edge along
its bottom (`Composer.Well`), never in a band above it. Its keys (Enter sends, Shift+Enter
starts a line) are @yaks/ux/composer's; a page drawn on the server gets them
from `composer-browser`. Never lay out a field and its button by hand. Jeff,
2026-12-04: "in general, throughout the ui, multi-line inputs can always be a
single line textarea with the action button to the right. auto-growing with
newlines. just like the friend chat"

Colors are **roles**, not hues: `--positive`, `--negative`, `--number`,
`--time`, `--link`, `--accent`, `--heading` and the rest of `Colors` in
packages/ui/theme.ts. A part that says `--green` because it means "done" breaks
under the second theme. That's why Rosé Pine sits beside Everforest: its palette
has no green and two pinks, so a hue posing as a role shows at once.

- A **theme** is custom properties only: a CSS file of `--` names and the same
  colors for the terminal (packages/ui/gouache.css and .ts, the default and
  yak.sh's own; linen, yaks.app's; everforest and rosepine beside them; `themes`
  in kit.ts).
- A **skin** replaces (`css`) or lays CSS over (`over`) the parts it names, with
  optional terminal entries; the rest fall back to their kit.
  packages/ui/paper.ts, the default, lays yak.sh's grain over `base`;
  packages/ui/ledger.ts replaces four parts, deliberately partial so the guide
  shows both; packages/ui/pencil.ts is yaks.app's pencil on paper, setting the
  shared surface paint and the details of its named parts.
- A tool or app that has no look of its own wears `composition` (the defaults),
  never a theme by name; naming one pins it.
- A **kit** is a set of parts. A plugin contributes kits, themes, skins and UX
  specimens through its `./ui` facet (`Contributions` in theme.ts).

A new part gets its paint by composing `Surface`, `Surface.Raised`,
`Surface.Press` or `Surface.Well` (`packages/ui/Surface.ts`), the way
`block(Surface, 'Example', { Title: 'h2' })` makes a flat surface. These
primitives own the edge, elevation, hover and pressed states; the part adds its
layout. `Surface` is included even in a host's subset of the kit, in browser and
terminal. The skin sets their tokens, so pencil reaches a part it has never
named. Use `--hover` for a selectable row's wash. When a treatment is missing,
add it to the shared primitive rather than copying a pencil recipe into the
part.

A fill is painted by a rule in a sheet, never by an inline `style`. A skin's
texture is a `url()` in a custom property (`--surface-fill: var(--texture), ...`).
A sheet rule resolves that url against the stylesheet that names the file. An
inline style resolves it against the document, so on `/style-guide/ui` it asks
for `/style-guide/_ui/...` and 404s (T-7899). Give a specimen's fill a class of
its own, as `SideNav_Panel` does in SideNav.css.

A consumer imports the parts and never learns which theme or skin paints them.

The terminal draws the same tree through each part's `sheet`, keyed by its class
names (@yaks/tui; packages/tui/theme.ts). Layout the terminal needs (grid,
ellipsis, alignment, wrapping) belongs in the sheet, so the browser's elements
stay free of terminal-only attributes.

## How text reads

Most of an entity's page isn't what the thing says. It's what describes it:
keys, column headings, facts, stamps, ids, counts. When you make one of those
step back, every lever is in reach at once (smaller, the mono face, the palest
ink), and each looks right alone. Stacked on every describing part, a page goes
faint: the information a person came for sits in 11px mono at 2:1, and only the
title reads.

So the kit keeps one register (packages/ui/base.css, at the top): `--text` for
what a thing says, `--muted` for what describes it, `--size` and `--small` and
nothing smaller. A part that steps back is muted, small or both. `--dim` is only
for what isn't there: a nil, a ghost, a placeholder, a separator. The mono face
is for what a person copies or types (an id, a sha, code, a raw value), never
for a label, a time said the human way, or a count.

A theme holds its side of it in its palette's own colours, each one a value the
palette publishes (Everforest's palette.md, rosepinetheme.com/palette). A light
palette's hues are soft on its floor, and a contrast ratio to reach pulls you to
darken a hex until it passes; the page then reads, and the theme is no longer
the palette it is named for. So the readable inks come from the palette's darker
greys: Everforest light's `--text` is Everforest dark's bg1 and its `--muted` is
light's fg, both 4.5:1 or better. The hues stay as the palette gives them. Where
a part's words still don't read in light, change which colour the part gives its
words and which its mark (an ink for the words, the hue on a dot, a rule or a
wash), never the theme's hex.

## A UX component

packages/ux/README.md has the model, with `Edit` and `Disclosure` as working
examples. The shape of it:

- It's controlled by a bundle and emits a bundle of the same shape, like
  `<input value onChange>`. Keys and clicks are how it reaches its output, not
  its interface.
- When it has something to say that isn't a new value, it emits an event bundle:
  a component with `durable: "0s"`, like `Refused`.
- Its own state is one CamelCase component named after it (`Edit{…}`,
  `Disclosure{open}`), declared in packages/ux/vocab.json. It's page-only, and
  it sits on an eid derived from its owner and the value it changes, so a
  remount finds it again. CamelCase is reserved for this
  (packages/vocab/README.md).
- It declares no rules; front-end rules belong to domain packages.

What a browser and a terminal do differently (a popover, focus, keys) is a
platform primitive with one interface: the browser's in @yaks/ui
(packages/ui/float.ts is the popover), the terminal's in @yaks/tui. What they do
alike stays one copy: vim's keys walking a page are one keymap and one cursor in
@yaks/ux/keys, heard in a terminal because @yaks/tui's document sends keydowns,
measures what it painted and focuses as a browser does. The cursor is its own
mark (`data-cursor`), never the focus; the focus is insert mode. Anything
floating over the page (a popover, a menu, a peek) is a layer by its role
(`dialog` or `menu`) and an `onCancel` that closes it: the keys walk only the
front layer, and Esc sends it `cancel`. A screen that wants a key adds it there
or listens for it beside the walk, never with a second walk of its own.

## Drawing an entity, anywhere

Every entity on screen is drawn by a shared renderer: a row in a list, a thread
in the inbox, a chip in prose, a cell, a panel, a page, an expanded detail
(M-39550). The screen asks the registry for a view by name, and the most
specific renderer for that entity draws it: `Inbox.List.Tile` tries
`Inbox.List.Tile`, then `List.Tile`, then `Tile`. Renderers are @yaks/render
registrations, `{view, match, Render}`, and the package that owns a kind
contributes them through its `/views` facet, so any screen draws a belief as a
belief without knowing what one is (packages/inspect/views.ts,
packages/render/views.ts, packages/browse/components/registry.ts).

A screen adds only what's its own around that renderer: the inbox's lane,
reason, unread dot and archive button, a board's drag handle.

The server's live data is owned the same way: a subscription belongs to the
component that draws its rows. In browse it is opened by `useHold`
(packages/browse/live.ts) when that component mounts and closed when it
unmounts; reads like `queryEids` only read what is held, so data nobody draws is
never asked for.

The nearest thing at hand is always `e.doc?.title` in a span. It looks right for
every kind that carries a `doc` and draws everything else as an empty row. A kit
part that lays out an entity's title, body and status is the same move one layer
down. When a renderer draws a kind poorly, fix the renderer, and every screen
gets the fix.

Draw for a person reading:

- what the thing says or is, first and in full;
- references by name, not a hash, and no id printed twice;
- provenance (who made it, which build, which call) as one muted line;
- editing when the reader asks for it.

A generic property table is a fallback, not a page.

What a view remembers (what's expanded, which pane is open) is data like
anything else, so it lives in the page's graph, where a remount finds it again
and the rest of the page can ask for it; `useState` keeps it where nothing else
can see it. A person's half-typed text is a draft in @yaks/draft, kept and
synced everywhere, so it's never lost (M-59093).

## yaks.app's own pages

The pages workers/yak serves (the dashboard at /manage, sign-in, the gallery,
integrations, pricing) are HTML strings rather than this Preact tree, but their
parts are this kit's: they wear the `linen` theme and the `pencil` skin,
composed for them at deploy into public/_ui.css (@yaks/site/sheet-assets,
`WORN` names the parts they wear), and write the kit's class names
(`Button Button-go`, `Card_Head`, `Rows_Item`, `Chip`). Their own CSS
(style.css, pages.css) is page layout, with site.css for the face and the paints
no theme names. yaks.app/style-guide shows every part they wear and its "One
design language" section is the rule every page follows. Jeff, 2026-10-27
(T-132742): "the style-guide should decide on one design language and stick to
it". Use `Rows` for like things. A field sits under its label
(`labeled()`). What few people change folds under Advanced options with its
default in place. A stamp is said with its `at` and its `by` through stamps.ts `said`,
the names coming from the directory's `writers`, so every page says a person, or
an agent for its person, the same way. A part a page lacks goes into the kit,
composed from the shared primitives, with an example in the style guide
(site_test checks every worn part has one), not into one page's stylesheet.

yaks.app's own pages (home, pricing, help and the legal pages) are the `home`
app in the `yak` space (apps/home, its README), drawn from the kit's parts in
one frame (@yaks/site pages/frame.tsx: head, nav, footer) by `deno task content`; the
deploy's build writes them and the style guide into public/ too, which answers
where the app has no page. A new page is a component in the @yaks/* package that
owns what it shows (@yaks/site for yaks.app's public pages), never another .tsx
in workers/yak/site/ (M-17) nor in plugins/yaks-app, the agent plugin;
packages/site/pages/mod.ts `FILES` only names it, and until T-163672 lands its path also goes
in kept-page.ts `STATICS`, so Site keeps it and the home app answers it. A part
takes `as` where the page's outline wants another element (`<Card as='li'>`,
`<Card titleAs='h3'>`); never write its class by hand. The style guide's prose
is yaks.app's, and the parts it wears are shown by the kit's own specimens
(@yaks/ui `Worn`), so a part's example lives with the part: a variant pencil
draws and no specimen shows is added to the part's `specimens()`.

A click between the signed-in pages (those in the frame, @yaks/dashboard/frame) never loads a
new document: @yaks/ui/navigate fetches the next page and lays it over the one
shown, so the sidebar, the header and every image keep their nodes. Jeff,
2026-11-23: "clicking things in yaks.app web ui often seems to re-render the
whole page. images reload in, etc. It feels quite glitchy. i expect it to be
snappy". So a page's script is written for swaps: a file a page names runs once
in the document's life and binds what each swap brings on `yak-page` (`arrived`
binds each element once); a script written into the page (@yaks/dashboard/page-presentation `run`) runs
again after every swap onto its page and adds its listeners with the `signal`
aborted on `yak-leave`. One that holds its page (the chat's socket) is marked
`data-stays`, and a link away from it loads the next page. So does a link to a
page another deploy drew (`DEPLOY`). An image the frame
shows has an address that changes only with its bytes (@yaks/platform/routes
`iconAt`, `logoPath`, updates.ts `bySha`), so even a new document keeps it.

What a person does to their own account (invite someone, take someone off,
choose the homepage, connect an agent) is a control on its dashboard page that
calls the tool their assistant would call (apps.ts `pressed`), never a line
telling them to ask their assistant. Building and fixing apps is still the
assistant's. Jeff, 2026-10-30: "i guess we do need more UI after all. stuff like
"Ask your assistant to invite someone by their email address, to one app or to
every app here." should be replaced with real UI".

## Motion

Quick motion keeps a screen connected as it changes and gives it character.
Jeff, 2026-12-06 (M-113): "satisfying animations and completions, etc etc are
always welcome in our designs. we aim to delight our users." The kit's motion is
one system (packages/ui/README.md#motion): time every transition and animation
by its tokens (`--motion-fast`, `--motion`, `--motion-slow`, `--ease-out`,
`--ease-in`, `--ease-spring`), never a number of your own, and reduced motion is
honored with no rule of yours. A list that changes as a person watches is
`data-arrive`; something taken away plays `leave` from @yaks/ui/motion first
(a `data-arrive` list redrawn through `morph` does this by itself). A part
that moves shows it in a specimen that plays with no script.

## An app's own look

Smooth-scroll to in-page links. The kit base supplies
`html { scroll-behavior: smooth }` with `scroll-behavior: auto` under
`@media (prefers-reduced-motion: reduce)`. Offset fixed headers with
`scroll-padding-top`, let the app router manage view scroll, and use
`behavior: 'instant'` for long programmatic jumps. See
[Visual Design](../../../plugins/yaks-app/public/docs/design.md#motion).

A yaks app with a design of its own (apps/crayonbloom) wears the kit the same
way: a theme of custom properties, a skin sheet laid over each kit part it
wears, and its own parts beside them, each a `Name.ts` and a `Name.css`. Its
worker draws pages from `@yaks/ui/parts` with preact-render-to-string and serves
the look as one stylesheet. Each sheet, the app's own and the kit's
(`@yaks/ui/<Part>.css`), is imported as text, `with { type: 'text' }`, so the
stylesheet is compiled into the worker (apps/crayonbloom/look/look.ts). Never
compose it from `env.FILES` reads: each is a trip through the gateway, about 30
ms, and a new isolate pays all of them again. A page script is found only
through a static `.html` file that names it, so a screen drawn in the browser
keeps one. For platform UI checks, use a fixture app in `checks` and pass
`--as checks --space checks`. The preview JSON carries the screenshot in base64.
See `end-to-end-checks` for account selection and production investigation.

## What a person reads and presses

Jeff reviewed the Operator's pages on 2026-11-20 and asked, "please ensure these
UX things are considered from now on" (M-28). Each rule carries what he said.

1. **Links:** a link has short link text, never a bare URL, and an external one
   opens in a new tab. "why is he just pasting in the full url without any
   markdown link text? a mess." Which links are external is decided once, in
   @yaks/markdown/away: a link to an http or https host other than the page's
   own site (its host, and the platform's apex for yaks.app's pages) gets
   `target="_blank" rel="noopener"`, a space's site under yaks.app included.
   Markdown applies it to every link it draws, the kit's `el` to every part
   given an `href`, and @yaks/web/away (every page shell's `away.js`) to anchors
   written by hand, when pressed. So draw a link with a kit part or Markdown and
   never write `target` for this; write one only to say something else, such as
   a same-site file opening in a tab of its own. A server drawing a page with no
   `location` gives its site once at the page's edge (`Site` from
   @yaks/markdown/site, or `site` in Markdown's options), as workers/yak
   @yaks/site/document `page` and docs.ts do; without one, every absolute address opens in
   a new tab. Jeff, 2026-11-26: "i'm still finding external links that don't
   open in a new tab. it clearly needs some kind of automation".
2. **Staying put:** an action never navigates away from where the person works;
   it acts in place, or in a modal or new tab, and shows its outcome there. "why
   would the approve link link me away from the conversation? it should be a
   modal or a new tab"
3. **Plain words:** a confirmation, approval or result says in plain words what
   happens, to whom and where, never an HTTP method, path or raw id; every
   approval has Approve and Decline, and every failure says why and links back.
   "approvals should render as a button", "oh and it gets better i clicked
   approve and this"
4. **Names over ids:** show the account's or person's name, never a raw id; Jeff
   flagged raw ids in his screenshots of the approval and connection pages.
5. **Logos:** an integration is shown with its logo (M-23). "integrations should
   almost always show their logo"
6. **Buttons:** a button looks like a button and says what it does in a word or
   two. "is this a button? what does it do?", "button is too wordy"
7. **Folds:** a fold opens and closes, shows loading while it loads, and is
   never empty. "i can't collapse this and it looks oddly empty"
8. **Work over workers:** show the work being done, live, in plain words;
   helpers and other internals are details you can open, never headline cards.
   "i want to see what's happening, i care less about _who_ is doing it", "they
   are implementation details, not some huge event to highlight"
9. **Labelled prose:** text about the thing in front of you (this connection,
   this request) is labelled apart from general text about a service. "it should
   be clear which prose is about the connect request and which is about discord"
10. **Modal actions:** a modal's actions go in a small card at the top-right of
    the main pane, not in the title bar. "add a little floated top-right
    action-card: Disconnect, Reconnect, the two links from the bottom, etc"
11. **Placeholders:** every text input and textarea shows a short hint saying
    what to enter.

## Porting a mockup

A mockup's motion and interaction are as much the design as its layout, and they
are what a port drops. Jeff, 2026-11-23: "those kinds of details often get lost
from mockup to prod, btw. idk why, probably they aren't recorded or the agent
doing the port just doesn't care enough". The home page's phone lost its
messages' scroll-driven ease-in and gained a scrollbar, a shrink and vanishing
controls on the way (T-2244).

The approved mockup's source is the reference. When Jeff approves one, link its
page (`https://shared.yak.sh/<name>/<file>.html`) from the design or task that
builds it, and leave that directory in ~/shared (`sharing`) for as long as the
port runs.

1. **Before building:** read the mockup's source (its stylesheets and scripts,
   not only its screenshots) and list on the task every motion and interaction
   it has, each with its numbers: transitions and their timing and easing, what
   moves with the scroll and how, what is sticky or fixed and where, what
   scrolls inside its own box and whether its scrollbar shows, what stays on
   screen at the end of the page, hover, press and focus states, what a click on
   each thing does, and what `prefers-reduced-motion` holds still.
   `grep -nE 'transition|animation|sticky|fixed|overflow|scroll|:hover|:active|:focus|reduced-motion|addEventListener'`
   over the source finds most of them.
2. **While building:** carry each item over, or say on the task why it changed.
   Jeff's notes on the mockup change what they name, and nothing else.
3. **After building:** open the mockup and the built page in the browser loop
   (`admin_browse`, see [Looking at it](#looking-at-it)) at the same widths and
   the same moments: the first screen, mid-scroll and mid-animation frames
   (`{"swipe": …}` then `{"shot": …}` with a short `{"wait": …}`), and the end
   of the page. Compare each listed item side by side and fix what differs. Open
   the approved mockup with
   `admin_browse`: `url: "<file>.html"`, `mockup` its directory, and
   `to: ".scratch/browse/mockup"`.
   The visit serves its stylesheets, scripts and images with the page. Open the
   built page at its yaks.app address and use a separate `to` directory so
   both sets of screenshots are available for comparison.

When this skill is wrong or missing something, fix it in the same change.
