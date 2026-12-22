/** @jsxImportSource react */
import { createContext, useContext } from 'react'
import '../domain-host.tsx'
import { views as commentViews } from '@yaks/kernel/component-views'
import { domainBundle } from '../domain-host.tsx'
import { inspectViews } from './inspect.tsx'
import { views as secretViews } from '@yaks/secrets/views'
import { views as connectionViews } from '@yaks/connections/views'
import { views as genericViews } from '@yaks/render/views'
// The curated views and verbs, with the app's quarantine, failure and memo
// boundaries.
// @yaks/render selects them and React mounts the selected component.
import { memo } from 'react'
import { and, parse } from '@yaks/query'
import { statusChanges, subChanges } from '../client.ts'
import { Fault } from './Fault.tsx'
import { ent, mutate, myActor, myMode, reveal, rows, shown } from '../live.ts'
import { type Ent, idOf, statusOf, vocab } from '../types.ts'
import { navigate } from './nav.tsx'
import { bringBack, setAside } from './Snoozing.tsx'
import { SNOOZES } from '@yaks/wake/snooze'
import { settled } from '@yaks/task'
import { type Action, define, defineActions, renderView } from './registry.ts'
import { useDerived } from './read.ts'
import {
  Acceptance,
  Boards,
  Body,
  CardFull,
  CommentDependencies,
  Dependencies,
  Failed,
  FullBody,
  FullTitle,
  Mail,
  Meta,
  Relate,
  Runs,
  Show,
  Similar,
  Talkback,
  Tasks,
} from './views/Show.tsx'
import {
  AnyTitle,
  BoardTitle,
  DocTitle,
  SessionBarTitle,
  SessionTitle,
  TaskTitle,
  WebTitle,
} from './views/Title.tsx'
import { Board } from './views/Board.tsx'
import { Split } from './views/Split.tsx'
import { SessionDot } from './session_status.tsx'
import { SearchTile } from './views/Search.tsx'
import { Layout } from './views/Layout.tsx'
import { Dashboard } from './views/Dashboard.tsx'
import { Conversation } from './Chat.tsx'
import { MemoryTile } from './views/Memory.tsx'
import { TaskTile } from './views/TaskTile.tsx'
import { BoardMeta, BoardTile } from './views/BoardTile.tsx'
import {
  BoardList,
  List,
  ListEntry,
  ListTile,
  QueryList,
} from './views/List.tsx'
import { BoardGrid, BoardTable, GridTile } from './views/Results.tsx'
import { Canvas } from './Canvas.tsx'
import { IdFace, Inline, SessionId, TaskInline } from './views/Inline.tsx'
import { Dependency } from './views/Dependency.tsx'
import { Gist } from './views/Gist.tsx'
import {
  Debug,
  DebugAnyItem,
  DebugTaskItem,
  ProjectDebug,
} from './views/Debug.tsx'
import { Json } from './views/Json.tsx'
import { Md, mdText } from './views/Md.tsx'
import { Web } from './views/Web.tsx'
import { Media } from './views/Media.tsx'
import { ShownImage, ShownPage, ShownProse } from './views/Shown.tsx'
import { Session, SessionRow } from './views/Session.tsx'
import {
  CheckpointSummary,
  CommandFull,
  CommandSummary,
  EntrySummary,
  MessageFull,
  MessageSummary,
  PendingSummary,
  PromptSummary,
  ResultFull,
  ResultSummary,
} from './views/Entry.tsx'
import { Wake, WakeTitle } from './views/Wake.tsx'
import { openRun } from './Run.tsx'
import { viaName } from '@yaks/kernel/Comments'
import { Button, el } from '@yaks/ui'
import { Ux } from '@yaks/ux'
import { favoriteChange, favoriteLabel, newPath } from '../navigation.ts'
import { TitleText } from './title.tsx'

// Convenience re-exports: Entity.tsx is the front door, registry.ts the
// engine room — importers of either get the same bindings.
export { applicable, extend, has, type Renderer, resolve } from './registry.ts'

// The CURATED registry — every view the app can render, one list, in
// priority order (a score tie goes to the earlier entry). The machinery
// lives in registry.ts, so this file is exactly: the list and the Entity
// component (the drag payload lives in drag.ts — views import it, so it
// must never live here where the whole list would ride along). Adding a
// view = a file under views/,
// an entry here, and — if it should appear as a card tab — a name in the
// tabs list plus an icon in Card.tsx. A package's views come from its
// `./views` facet instead (inspect.tsx `contribute`), its tabs ahead of these.
define([
  ...inspectViews,
  { view: 'Search.Tile', match: and(), Render: SearchTile },
  { view: 'Status', match: parse('.session'), Render: SessionDot },
  // Canvas and List render child entities through this registry. Defer their
  // bindings until render so either module can be imported first.
  {
    plugin: 'canvas',
    view: 'Canvas',
    match: parse('.canvas'),
    Render: ({ e }) => <Canvas eid={e.eid} />,
  },
  {
    plugin: 'canvas',
    view: 'List',
    match: parse('.canvas'),
    Render: (props) => <List {...props} />,
  },
  // A project lists its open tasks, ahead of everything else filed under it
  // (its board's query). `board` is the word an app's store is not lent, so a
  // `project` of an app's own draws as it did.
  {
    view: 'List',
    match: parse('.project .board'),
    Render: ({ e }) => (
      <QueryList
        eid={e.eid}
        query={`.task.status=open,wip&.filed.project->${e.eid}`}
      />
    ),
  },
  {
    view: 'List',
    match: parse('.board'),
    Render: (props) => <BoardList {...props} />,
  },
  // A board's results as a table and as a grid of cards (views/Results.tsx),
  // and the card any entity is in a grid. Deferred like List above.
  {
    view: 'Table',
    match: parse('.board'),
    Render: (props) => <BoardTable {...props} />,
  },
  {
    view: 'Grid',
    match: parse('.board'),
    Render: (props) => <BoardGrid {...props} />,
  },
  {
    view: 'Grid.Tile',
    match: and(),
    Render: (props) => <GridTile {...props} />,
  },
  ...secretViews.renderers,
  ...connectionViews.renderers,
  // A package's own Title (a bug's headline) wins: it is as specific or more,
  // and the views packages offer are overlaid ahead of these.
  { view: 'Title', match: parse('.doc.title'), Render: TitleText },
  ...genericViews.renderers.filter((r) => r.view == 'Title'),
  ...commentViews.renderers.map((r) => ({
    ...r,
    Render: ({ e, ...ctx }: { e: Ent }) => (
      <r.Render {...ctx} e={domainBundle(e)} />
    ),
  })),
  {
    view: 'Feed.List.Tile',
    match: and(),
    Render: (props) => <ListEntry {...props} />,
  },
  { view: 'Tile', match: parse('.memory'), Render: MemoryTile },
  // TaskTile walks back through Entity for its Meta row; defer the binding
  // for the same reason as Canvas above.
  {
    view: 'Tile',
    match: parse('.doc .task'),
    Render: (props) => <TaskTile {...props} />,
  },
  { view: 'Tile', match: parse('.doc .board'), Render: BoardTile },
  { view: 'Tile', match: parse('.session'), Render: SessionRow },
  {
    view: 'Tile',
    match: parse('.entry .content .tool_progress'),
    Render: PendingSummary,
  },
  // Words said in a transcript are a passage in a list (@yaks/session's
  // views), never the message whole.
  { view: 'Tile', match: and(), Render: (props) => <ListTile {...props} /> },
  { view: 'Wake', match: parse('.wake'), Render: Wake },
  { view: 'Session', match: parse('.session'), Render: Session },
  { view: 'Media', match: parse('.artifact'), Render: Media },
  // What a decision's choice shows (Decision.tsx), by what it is; anything
  // else is its gist.
  { view: 'Shown', match: parse('.artifact'), Render: ShownImage },
  { view: 'Shown', match: parse('.attachment'), Render: ShownImage },
  { view: 'Shown', match: parse('.web'), Render: ShownPage },
  { view: 'Shown', match: parse('.doc'), Render: ShownProse },
  { view: 'Shown', match: and(), Render: Gist },
  { view: 'Full', match: parse('.session'), Render: Session },
  { view: 'Full', match: parse('.decision'), Render: Show },
  { view: 'Full', match: parse('.doc'), Render: Show },
  { view: 'Card.Full', match: parse('.doc'), Render: CardFull },
  // Every entity has a Full page, the same one: its title, its meta, its
  // body, its relationships and its comments, each drawn by the entity's own
  // renderer (a tool's name and description, an effect's triggers), so the
  // inspector's generic page is a tab, never what a person lands on.
  { view: 'Full', match: and(), Render: Show },
  { view: 'Card.Full', match: and(), Render: CardFull },
  // A document's title and body on its Full page, typed over where they
  // stand. Here rather than as its `Title` and `Body`, which a configured
  // package's portable reading (@yaks/doc's) outranks: that one reads, and
  // Full is where a document is written. A kind that says its body its own
  // way registers its own `Full.Body` (a persona's, its documents).
  { view: 'Full.Title', match: parse('.doc'), Render: FullTitle },
  { view: 'Full.Body', match: parse('.doc'), Render: FullBody },
  { view: 'Board', match: parse('.doc .board'), Render: Board },
  // The two-pane view: list left, opened entity right. A view of anything
  // with a list face (a board/project, or a canvas), never a default face —
  // it sits after Board/List in the tabs list so it is a chosen tab.
  {
    view: 'Split',
    match: parse('.board'),
    Render: Split,
  },
  { plugin: 'canvas', view: 'Split', match: parse('.canvas'), Render: Split },
  // The tiling container (D-14718) — a layout's default face. Its leaves
  // walk back through Entity, so defer the binding like Canvas above.
  {
    plugin: 'canvas',
    view: 'Layout',
    match: parse('.doc .layout'),
    Render: (props) => <Layout {...props} />,
  },
  // The Project Cockpit (D-14587). One grouped clause ties with Full's
  // doc clause, so Full keeps the project's default face:
  // the cockpit is a chosen tab, never a changed default. Its facet rows
  // walk back through Entity; defer the binding like Canvas above.
  {
    view: 'Dashboard',
    match: and(parse('.doc .project')),
    Render: (props) => <Dashboard {...props} />,
  },
  { view: 'Web', match: parse('.web'), Render: Web },
  // An attachment shares the artifact's face. A doc carrying one still opens
  // on Full and offers Media as a tab.
  { view: 'Media', match: parse('.attachment'), Render: Media },
  // Entry faces use the same specificity rules as every entity view. The
  // generic entry is the floor; facets such as bash and result override it.
  {
    view: 'Summary',
    match: parse('.entry .call .bash'),
    Render: CommandSummary,
  },
  {
    view: 'Summary',
    match: parse('.entry .prompt .content'),
    Render: PromptSummary,
  },
  {
    view: 'Summary',
    match: parse('.entry .checkpoint .content'),
    Render: CheckpointSummary,
  },
  { view: 'Summary', match: parse('.entry .result'), Render: ResultSummary },
  {
    view: 'Summary',
    match: parse('.entry .content .tool_progress'),
    Render: PendingSummary,
  },
  { view: 'Summary', match: parse('.entry .content'), Render: MessageSummary },
  { view: 'Summary', match: parse('.entry'), Render: EntrySummary },
  { view: 'Full', match: parse('.entry .call .bash'), Render: CommandFull },
  { view: 'Full', match: parse('.entry .result'), Render: ResultFull },
  {
    view: 'Full',
    match: parse('.entry .content .tool_progress'),
    Render: PendingSummary,
  },
  { view: 'Full', match: parse('.entry .content'), Render: MessageFull },
  {
    view: 'Entry.Debug',
    match: parse('.entry'),
    Render: ({ e }) => <Debug e={e} tabs={false} />,
  },
  // The sections — Full's legos, internal views like Inline and Dependency.
  // Catch-all matchers on purpose: each renders nothing when its data is
  // absent, and a specialized look for an entity shape is a higher-
  // scoring entry above these, never an edit to Full.
  { view: 'Body', match: parse('.doc'), Render: Body },
  // What an entity with no text of its own says: the facts its components
  // state (@yaks/inspect's).
  {
    view: 'Body',
    match: and(),
    Render: ({ e }) => <Entity eid={e.eid} view='Inspect.Facts' />,
  },
  { view: 'Acceptance', match: and(), Render: Acceptance },
  { view: 'Failed', match: and(), Render: Failed },
  { view: 'Meta', match: parse('.board'), Render: BoardMeta },
  { view: 'Meta', match: and(), Render: Meta },
  { view: 'Mail', match: and(), Render: Mail },
  {
    view: 'Dependencies',
    match: parse('.comment'),
    Render: CommentDependencies,
  },
  { view: 'Dependencies', match: and(), Render: Dependencies },
  { view: 'Relate', match: and(), Render: Relate },
  { view: 'Boards', match: and(), Render: Boards },
  { view: 'Tasks', match: and(), Render: Tasks },
  { view: 'Runs', match: and(), Render: Runs },
  { view: 'Similar', match: and(), Render: Similar },
  { view: 'Comments', match: and(), Render: Talkback },
  // The conversation alone, which a topic's page asks for as its Ask part.
  // Named when it draws, not here: ./Chat.tsx imports this module, so when it
  // loads first, Conversation is not yet defined while this list is made.
  {
    view: 'Conversation',
    match: and(),
    Render: ({ e }) => <Conversation e={e} />,
  },
  { view: 'Card.Title', match: parse('.wake .deliver'), Render: WakeTitle },
  { view: 'Card.Title', match: parse('.doc .task'), Render: TaskTitle },
  { view: 'Card.Title', match: parse('.doc .board'), Render: BoardTitle },
  { view: 'Card.Title', match: parse('.web'), Render: WebTitle },
  { view: 'Card.Title', match: parse('.session'), Render: SessionTitle },
  { view: 'Bar.Title', match: parse('.session'), Render: SessionBarTitle },
  { view: 'Card.Title', match: parse('.doc'), Render: DocTitle },
  { view: 'Card.Title', match: and(), Render: AnyTitle },
  {
    view: 'Markdown',
    match: parse('.doc'),
    Render: Md,
    file: { ext: 'md', mime: 'text/markdown', text: mdText },
  },
  {
    view: 'JSON',
    match: and(),
    Render: Json,
    file: {
      ext: 'json',
      mime: 'application/json',
      text: (e) => JSON.stringify(e, null, 2),
    },
  },
  { view: 'Debug', match: parse('.project'), Render: ProjectDebug },
  { view: 'Debug', match: and(), Render: Debug },
  { view: 'Debug.Tile', match: parse('.task'), Render: DebugTaskItem },
  { view: 'Debug.Tile', match: and(), Render: DebugAnyItem },
  { view: 'Inline', match: parse('.doc .task'), Render: TaskInline },
  { view: 'Inline', match: and(), Render: Inline },
  { view: 'Id', match: and(), Render: IdFace },
  { view: 'Status.Session.Id', match: parse('.session'), Render: SessionId },
  { view: 'Dependency', match: and(), Render: Dependency },
  { view: 'Gist', match: and(), Render: Gist },
], [
  'Wake',
  'Canvas',
  'List',
  'Board',
  'Table',
  'Grid',
  'Split',
  'Layout',
  // After every view a package offers as a tab (./offers.ts), which come
  // first: the fullscreen bar opens a bare URL on tabs[0] (App.tsx), and the
  // cockpit is a chosen tab, never a changed default.
  'Dashboard',
  'Session',
  'Full',
  'Web',
  'Media',
  'Inspect.Page',
  // Its history, each moment opening the version it left (App.tsx `?at=`).
  'Inspect.History',
  'Debug',
])

// The context-menu verbs, contributed per component (union — see
// registry.ts). A task offers its status moves and a session to run on
// it, a live claim offers release, and anything at all can be deleted
// (the red row at the end).
// The decision verbs a proposed, undecided thing offers: approve or decline,
// writing `decided {verdict}`. `by` is the server's to derive from the
// client's actor — a human clicking IS the person. Approving an OPEN task
// arms dispatch (the sweep may spawn a coder within seconds), so its label
// says so. Shared by the entity menu and the proposal icon (Show.tsx).
export let decisionActions = (e: Ent): Action[] => {
  if (!e.proposed || e.decided || statusOf(e) == 'cancelled') return []
  let decide = (verdict: string) => () =>
    mutate({ eid: e.eid, name: 'decided', comp: { verdict } })
  let dispatches = !!e.task && statusOf(e) == 'open'
  return [
    {
      label: dispatches ? 'approve · dispatches a coder' : 'approve',
      run: decide('approved'),
    },
    { label: 'decline', run: decide('declined') },
  ]
}

defineActions([
  {
    match: and(),
    acts: (e) =>
      vocab.comp('favorite')
        ? [{
          label: favoriteLabel(e),
          run: () => mutate(favoriteChange(e)),
        }]
        : [],
  },
  {
    match: parse('.proposed'),
    acts: decisionActions,
  },
  {
    match: parse('.task'),
    acts: (e) => {
      let s = statusOf(e)
      // Status is DERIVED (D-24102): a move mints/retracts the mark
      // (statusChanges), never a status column. 'start' with no session (the
      // web, a person's TUI) wears the `started` mark.
      let move = (label: string, status: string): Action => ({
        label,
        run: () =>
          mutate(
            ...statusChanges(e.eid, status).filter((c) => vocab.comp(c.name)),
          ),
      })
      // Cancelling wants a why: after the write, the cursor lands in the
      // entity's comment box — a nudge toward the convention, never a
      // gate (guarded: the TUI has no document).
      let cancel: Action = {
        label: 'cancel',
        run: () => {
          mutate(
            ...statusChanges(e.eid, 'cancelled').filter((c) =>
              vocab.comp(c.name)
            ),
          )
          if (typeof document != 'undefined') {
            setTimeout(() =>
              document.querySelector<HTMLElement>(
                `.Field[data-eid="${e.eid}"]`,
              )?.focus(), 0)
          }
        },
      }
      return [
        ...(s != 'wip' ? [move('start', 'wip')] : []),
        ...(s != 'done' ? [move('done', 'done')] : []),
        ...(s != 'open' ? [move('reopen', 'open')] : []),
        ...(s != 'cancelled' ? [cancel] : []),
        ...(vocab.comp('claim') && vocab.comp('session') &&
            vocab.comp('using') && vocab.comp('entry')
          ? [{ label: 'run agent…', run: () => openRun(e.eid) }]
          : []),
      ]
    },
  },
  {
    match: parse('.task'),
    acts: (e) =>
      !vocab.comp('snoozed') || settled(statusOf(e))
        ? []
        : e.snoozed
        ? [{ label: 'unsnooze', run: () => bringBack(e.eid) }]
        : (['later', 'tomorrow', 'week', 'date'] as const).map((choice) => ({
          label: `snooze: ${SNOOZES[choice].toLowerCase()}`,
          run: () =>
            setAside(
              e.eid,
              choice,
              choice == 'date'
                ? globalThis.prompt?.('Snooze until (YYYY-MM-DD)')?.trim()
                : undefined,
            ),
        })),
  },
  {
    // The external-block facet (D-17094): unblock is trivial everywhere;
    // block needs a free-text reason, so it's offered only where a prompt
    // exists (the browser) — the TUI blocks via `task block`. This is what
    // reddens the Dot, orthogonal to the status moves above.
    match: parse('.task'),
    acts: (e) =>
      !vocab.comp('blocked') ? [] : e.blocked
        ? [{
          label: 'unblock',
          run: () => mutate({ eid: e.eid, name: 'blocked', comp: null }),
        }]
        : typeof globalThis.prompt == 'function'
        ? [{
          label: 'block…',
          run: () => {
            let on = globalThis.prompt('Blocked on? (external reason)')?.trim()
            if (on) mutate({ eid: e.eid, name: 'blocked', comp: { on } })
          },
        }]
        : [],
  },
  {
    // Watch and mute, on ANYTHING — a standing instruction is about a
    // thread, and a thread can be a task, a venture, a session. Offered
    // only to a viewer whose client names an actor: without one there is
    // nobody for the instruction to belong to.
    match: and(),
    acts: (e) => {
      if (!myActor() || !vocab.comp('subscription')) return []
      let mode = myMode(e.eid)
      let set = (to: 'watch' | 'mute' | null) => () =>
        mutate(...subChanges(rows(), myActor()!, e.eid, to))
      return [
        mode == 'watch'
          ? { label: 'unwatch', run: set(null) }
          : { label: 'watch', run: set('watch') },
        mode == 'mute'
          ? { label: 'unmute', run: set(null) }
          : { label: 'mute', run: set('mute') },
      ]
    },
  },
  {
    match: parse('.claim'),
    acts: (e) => [{
      label: `release ${viaName(e.claim!.session)}`,
      run: () => mutate({ eid: e.eid, name: 'claim', comp: null }),
    }],
  },
  {
    // Retiring stamps the moment; unretiring clears it. Everything filed
    // under the project stays — it just stops coming up first.
    match: parse('.project'),
    acts: (e) => [
      e.archived
        ? {
          label: 'unretire',
          run: () => mutate({ eid: e.eid, name: 'archived', comp: null }),
        }
        : {
          label: 'retire',
          run: () =>
            mutate({
              eid: e.eid,
              name: 'archived',
              comp: {},
            }),
        },
    ],
  },
  {
    match: and(),
    acts: (e) =>
      vocab.comp('quarantined')
        ? [
          e.quarantined
            ? {
              label: 'unquarantine',
              run: () =>
                mutate({ eid: e.eid, name: 'quarantined', comp: null }),
            }
            : {
              label: 'quarantine',
              run: () => mutate({ eid: e.eid, name: 'quarantined', comp: {} }),
            },
        ]
        : [],
  },
  {
    // New, started from here: a blank one made of the same components, or
    // one made inside this (`contains`), so a tree is that, repeated.
    match: and(),
    acts: (e) => [
      {
        label: 'new like this',
        run: () => navigate(newPath({ like: idOf(e) })),
      },
      ...vocab.comp('contains')
        ? [{
          label: 'add child',
          run: () => navigate(newPath({ in: idOf(e) })),
        }]
        : [],
    ],
  },
  {
    match: and(),
    acts: (e) => [{
      label: 'delete',
      mod: 'danger',
      run: () => mutate({ eid: e.eid, name: 'entity', comp: null }),
    }],
  },
])

// The one front door: render an entity (straight out of the live cache)
// through a view. Extra props flow through to the renderer.
//
// Every `<Entity>` is a slot, and a view that throws while it draws fails in
// its own slot: it is reported and painted as its failure, and the views
// beside it and the page around it paint. One bad view costs one slot, never
// the page.
let Veil = el('section', 'Quarantine')
type FaceProps = { eid: string; view?: string; [x: string]: unknown }
type Reading = { e: Ent; visible: boolean }
let Current = createContext<Reading | undefined>(undefined)

let draw = (
  { e, visible }: Reading,
  { eid, view, ...rest }: FaceProps,
) => {
  if (!visible) {
    return (
      <Veil>
        Quarantined content
        <Button type='button' onClick={() => reveal(eid)}>
          Reveal
        </Button>
      </Veil>
    )
  }
  // A view drawn is a consumer of its own: the title in a card's bar and the
  // same title in its body keep two states (@yaks/ux).
  return <Ux at={view ?? 'default'}>{renderView(e, view, rest)}</Ux>
}

let ReadEntity = (props: FaceProps) => {
  let { eid } = props
  let reading = useDerived(
    () => ({ e: ent(eid), visible: shown(eid) }),
    [eid],
  )
  return (
    <Current.Provider value={reading}>{draw(reading, props)}</Current.Provider>
  )
}

// A tile, its metadata and its id can all draw the same live entity.
// Share the snapshot while keeping each view's renderer and UX state.
let EntityBody = (props: FaceProps) => {
  let reading = useContext(Current)
  return reading?.e.eid == props.eid
    ? draw(reading, props)
    : <ReadEntity {...props} />
}

let EntityFace = (props: FaceProps) => (
  <Fault place={`the ${props.view ?? 'default'} view of ${props.eid}`}>
    <EntityBody {...props} />
  </Fault>
)

export let Entity = memo(EntityFace)
