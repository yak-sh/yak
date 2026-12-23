import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Time } from '@yaks/ui'
/** @jsxImportSource react */
import { domainBundle } from '../../domain-host.tsx'
import { useJob, useModel, useReference, useRepoUrl } from '../subscriptions.ts'
import {
  awake,
  EID,
  type Ent,
  idOf,
  kilo,
  type LogRow,
  vocab,
} from '../../types.ts'
import { ent, findEid, mutate, retrySubscription, uuid } from '../../live.ts'
import { graphLog } from '../../entry_log.ts'
import { doing as running } from '@yaks/tools/title'
import { slot, tileLink, type TileProps, tileTitle } from '../Tile.tsx'
import { linkProps, screenTarget } from '../nav.tsx'
import { Id } from './Inline.tsx'
import { block } from '@yaks/ui'
import { ago, Stamp } from '../Stamp.tsx'
import { Dot } from '../Dot.tsx'
import { Twig } from '@yaks/kernel/Comments'
import { branches, writers } from '@yaks/kernel/comments'
import { Entity, resolve } from '../Entity.tsx'
import { type Mention, mentions, parse } from '@yaks/markdown'
import { commitUrl } from '../Markdown.tsx'
import { useCitedComments, useCommentsOn, useQueryResult } from '../useQuery.ts'
import { UrlVal } from '@yaks/ux'
import { Ansi } from '../Ansi.tsx'
import { SessionDot, useSessionStanding } from '../session_status.tsx'
import { SessionInput, SessionRelated } from './SessionManage.tsx'
import {
  EntryBody,
  EntryLens,
  type EntryLine,
  EntrySummary,
  entryVisible,
  mergeTools,
} from './Entry.tsx'
import { entityUrl } from '../../url.ts'

// An agent session, watched — the console (W-3676 #5): a sticky slim bar
// (task, lifecycle summary, stop — server-owned columns riding
// the snapshot like any component, so the bar re-renders itself as the
// run moves), the log with the session's comments woven in by time, then
// the pinned composer (Comments.tsx), which is the way to talk TO the
// agent. The session never scrolls on its own: it takes its content's height,
// the frame a page boxes it in (its own page, a card, a chat's box) or the
// page around it scrolls, and the bar and composer stick to that scroller's
// edges while the session is in view.
//
// Every substrate normalizes to one renderer row: process-backed and
// graph-native Sessions alike subscribe to their ordered entry partition (a
// process run's JSONL is ingested into the same entries). The browser never
// learns a provider dialect, and there is no /logs file-poll (T-16798).

let Frame = block('div', 'Session', {
  Head: 'div',
  Summary: 'div',
  Context: 'span',
  Budget: 'details',
  BudgetText: 'p',
  Stop: 'button',
  Body: 'div',
  References: 'details',
  ReferencesGist: 'summary',
  ReferencesList: 'div',
  Reference: 'div',
  Facts: 'details',
  Diagnostics: 'details',
  Gist: 'summary',
  Kv: 'div',
  Key: 'span',
  Val: 'span',
  Think: 'div',
  Fault: 'p',
  EntryState: 'p',
  Retry: 'button',
  Log: 'div',
  Earlier: 'button',
  Line: 'div',
  Content: 'div',
  Seq: 'button',
  When: 'time',
  Err: 'pre',
  Json: 'pre',
  Unsent: 'div',
  Foot: 'div',
})
let {
  Head,
  Summary,
  Context,
  Budget,
  BudgetText,
  Stop,
  Body: Panel,
  References,
  ReferencesGist,
  ReferencesList,
  Reference,
  Facts,
  Diagnostics,
  Gist,
  Kv,
  Key,
  Val,
  Think,
  Fault,
  EntryState,
  Retry,
  Log,
  Earlier,
  Line,
  Content,
  Seq,
  When,
  Err,
  Json,
  Unsent,
  Foot,
} = Frame

type Entry = EntryLine
type Mentioned =
  | { kind: 'entity'; id: string; eid?: string }
  | { kind: 'link'; href: string }

// A run of same-tag sys frames is one fact told many times (the
// thinking-token stream grows an estimate frame by frame): keep the
// LAST of the run — its text is the current count, carried forward when
// the newest frame has none — and remember how many frames it speaks
// for. Distinct texts (a hook start, a task notification) never
// squeeze: each is its own news.
let squeeze = (entries: Entry[]) => {
  let out: Entry[] = []
  for (let x of entries) {
    let p = out.at(-1)
    if (
      x.row?.kind == 'sys' && p?.row?.kind == 'sys' &&
      x.row.tag == p.row.tag &&
      (x.row.tag == 'thinking' || x.row.text == p.row.text)
    ) {
      out[out.length - 1] = {
        ...x,
        row: x.row.text ? x.row : p.row,
        n: (p.n ?? 1) + 1,
      }
    } else out.push(x)
  }
  return out
}

// ISO in the db; a local clock is what a human reads.
let when = (at?: string | null) => <Time at={at} />

let lineLabel = (text: string) => {
  let n = text.replace(/\n$/, '').split('\n').length
  return `${n} ${n == 1 ? 'line' : 'lines'}`
}

// Weave the heard comments into the log by time: only says wear a
// clock, so each line carries the last one seen forward, and a comment
// slots in after everything said before it. Comments the log can't
// place yet (no timestamped line reached) flush before the first one
// that can; leftovers land at the end.
let weave = (rows: Entry[], cs: Ent[]) => {
  let out: (Entry | Ent)[] = []
  let i = 0, t = ''
  for (let x of rows) {
    if (x.row?.kind == 'say' && x.row.at) t = x.row.at
    while (i < cs.length && t && String(cs[i].created?.at ?? '') <= t) {
      out.push(cs[i++])
    }
    out.push(x)
  }
  return [...out, ...cs.slice(i)]
}

type MentionLine = Partial<Entry>
let mentionLine = (x: MentionLine | Ent): x is MentionLine => 'row' in x

// Ent carries an open index signature now (types.ts, D-18663 seam 2), so a bare
// `'seq' in x` no longer narrows a woven comment (an Ent) away from a log line.
// An explicit predicate keeps the transcript's two row kinds apart.
let logLine = (x: Entry | Ent): x is Entry => 'seq' in x

let mentionText = (x: MentionLine | Ent) => {
  if (mentionLine(x)) return x.row?.kind == 'say' ? [x.row.text] : []
  return [x.doc?.body ?? '']
}

// A hex word quoted in code is a commit: a link to it in its project's
// repository, or nothing where the project names none. A whole SHA is the
// commit's own entity.
let commit = (m: Mention, repo?: string): Mention[] => {
  if (m.kind != 'entity' || !/^[0-9a-f]+$/i.test(m.id) || EID.test(m.id)) {
    return [m]
  }
  let href = commitUrl(repo, m.id)
  return href ? [{ kind: 'link', href }] : []
}

// The SCAN — the expensive half: mentions parses every text in the thread.
// On a large log this is milliseconds, so the render path memoizes it (keyed on
// mentionSig) and never runs it per render.
export let threadMentions = (
  thread: (MentionLine | Ent)[],
  repo?: string,
): Mention[] =>
  thread.flatMap(mentionText).flatMap((text) =>
    mentions(parse(text)).flatMap((m) => commit(m, repo))
  )

// Resolve entity ids to eids and dedupe — the CHEAP half over the already-parsed
// mentions, so it stays per render and an eid that loads in late still links.
// The first mention wins its place; entity spellings dedupe by the entity they
// resolve to, so a labeled link and a later bare id still make one row.
export let resolveMentions = (raw: Mention[]): Mentioned[] => {
  let out: Mentioned[] = []
  let seen = new Set<string>()
  for (let mention of raw) {
    let item: Mentioned
    if (mention.kind == 'entity') {
      let eid = findEid(mention.id)
      item = { kind: 'entity', id: mention.id, ...(eid ? { eid } : {}) }
    } else item = mention
    let key = item.kind == 'entity'
      ? `entity:${item.eid ?? item.id}`
      : `link:${item.href}`
    if (!seen.has(key)) {
      seen.add(key)
      out.push(item)
    }
  }
  return out
}

// Parse then resolve. Non-render callers use this directly; the render path
// splits the two so it can memoize the scan (threadMentions) alone.
export let sessionMentions = (
  thread: (MentionLine | Ent)[],
  repo?: string,
): Mentioned[] => resolveMentions(threadMentions(thread, repo))

// A cheap content signature for the mention scan: everything that changes the
// parsed mentions, read as ids/seqs/stamps — no markdown parse, no walk of the
// thread text — so useMemo reruns the scan once per content change, never per
// render. Log rows are append-only (seq + count cover growth);
// a heard comment set is keyed by its size and newest edit (add/remove/edit/
// heard-flip all move one of the two).
export let mentionSig = (a: {
  count: number
  seq: number
  heard: Ent[]
  repo?: string
}): string =>
  [
    a.count,
    a.seq,
    a.heard.length,
    a.heard.reduce((m, c) => {
      let t = String(c.updated?.at ?? c.created?.at ?? '')
      return t > m ? t : m
    }, ''),
    a.repo ?? '',
  ].join('|')

export let SessionReferences = ({ items }: { items: Mentioned[] }) => {
  let [open, setOpen] = useState(
    () => !globalThis.matchMedia?.('(max-width: 700px)').matches,
  )
  if (!items.length) return null
  return (
    <References
      open={open}
      onToggle={(ev: Event) =>
        setOpen((ev.currentTarget as HTMLDetailsElement).open)}
    >
      <ReferencesGist>references · {items.length}</ReferencesGist>
      <ReferencesList>
        {items.map((item) => (
          <Reference
            key={item.kind == 'entity' ? item.eid ?? item.id : item.href}
          >
            {item.kind == 'entity'
              ? item.eid
                ? <Entity eid={item.eid} view='Inline' />
                : (
                  <a href={entityUrl(item.id)} data-ref={item.id}>
                    {item.id}
                  </a>
                )
              : UrlVal(item.href)}
          </Reference>
        ))}
      </ReferencesList>
    </References>
  )
}

// The tail thinks out loud: provider progress and unresolved graph work win;
// the newest durable row remains the fallback for process-backed sessions.
export let doing = (r?: LogRow, turn?: string | null, starting = false) =>
  r?.kind == 'reason'
    ? 'thinking…'
    : r?.kind == 'sys' && r.tag == 'thinking'
    ? (r.text ? `thinking · ${r.text}` : 'thinking…')
    : r?.kind == 'sys' && r.tag == 'generation'
    ? 'waiting for model…'
    : r?.kind == 'exec' && r.exit == null && !r.status
    ? 'running command…'
    : r?.kind == 'tool' && r.ok == null
    ? running(r.name)
    : turn == 'idle' || r?.kind == 'turn' ||
        (r?.kind == 'say' && r.role == 'agent')
    ? 'waiting for request…'
    : r?.kind == 'say' && r.role == 'user'
    ? 'waiting for response…'
    : starting
    ? 'starting…'
    : 'working…'

// A named fact, present only when there IS one — absence says enough.
let Fact = ({ k, v }: { k: string; v?: ReactNode }) =>
  v
    ? (
      <>
        <Key>{k}</Key>
        <Val>{v}</Val>
      </>
    )
    : null

// Task, role and lifecycle are one summary lane. The timestamp sits below
// what the session serves instead of reserving a header column of its own.
export let SessionSummary = ({ e, gist }: { e: Ent; gist: string }) => {
  let s = e.session!
  let job = useJob(e)
  return (
    <Summary>
      {job && <Entity eid={job} view='Inline' />}
      <Facts>
        <Gist>{gist}</Gist>
        <Kv>
          <Fact k='id' v={s.id} />
          <Fact k='cwd' v={e.process?.cwd} />
          <Fact k='pid' v={e.process?.pid ? `${e.process.pid}` : null} />
          <Fact k='started' v={when(e.created?.at)} />
        </Kv>
        <Stamp e={e} />
      </Facts>
    </Summary>
  )
}

export let SessionContext = ({ tokens }: { tokens?: number }) =>
  tokens ? <Context>{kilo(tokens)} context</Context> : null

/** The newest budget snapshot, exactly as the turn received it. */
export let SessionBudget = ({ eid }: { eid: string }) => {
  let read = useQueryResult(
    `.entry.session=${eid}&.turn_meter&.order=-entry.seq&.limit=1&.fields=turn_meter.text`,
    !!vocab.prop('turn_meter', 'text'),
    true,
  )
  let row = read.ready && read.eids.length ? ent(read.eids[0]) : undefined
  let text = (row?.turn_meter as { text?: string } | undefined)?.text
  return text
    ? (
      <Budget>
        <Gist>Budget at latest request</Gist>
        <BudgetText>{text}</BudgetText>
      </Budget>
    )
    : null
}

export let SessionDiagnostics = ({
  stderr,
  exit,
  open,
}: {
  stderr?: string
  exit?: number | null
  open?: boolean
}) =>
  stderr
    ? (
      <Diagnostics open={open}>
        <Gist>diagnostics · {lineLabel(stderr)}</Gist>
        <Err mod={exit != null && exit != 0 && 'fail'}>
          <Ansi text={stderr} />
        </Err>
      </Diagnostics>
    )
    : null

// The raw event, pretty when it parses — the whole line, nothing elided.
// (ui's `pretty` is the locale timestamp; the suffix keeps them apart.)
let prettyJson = (line: string) => {
  try {
    return JSON.stringify(JSON.parse(line), null, 2)
  } catch {
    return line
  }
}

// Process logs have only bytes, while graph-native entries have an eid and
// therefore take every face through the renderer registry.
export let SessionEntry = (
  { x, repo, open, onOpen }: {
    x: Entry
    repo?: string
    open?: boolean
    onOpen?: () => void
  },
) => {
  if (!x.eid) return <EntryBody x={x} repo={repo} />
  let e = ent(x.eid)
  let face = resolve(e, 'Entry.Summary')
  return x.row && (face.Render == EntrySummary || face.view == 'JSON')
    ? <EntryBody x={x} repo={repo} />
    : <face.Render e={e} open={open} onOpen={onOpen} />
}

export let SessionTime = ({ x }: { x: Entry }) => {
  let at = x.row?.at
  if (!at) return null
  return (
    <When {...(x.eid ? linkProps(ent(x.eid)) : {})}>
      <Time at={at} />
    </When>
  )
}

// Two independent reveals, both in place: the `…` control grows the entry's
// own content where it sits (full command, full output) so nothing above it
// moves; the seq gutter opens the raw event beneath it for inspection. A row is
// "open" (its seq pinned visible) while either is showing.
let Row = ({ x, repo }: { x: Entry; repo?: string }) => {
  let [full, setFull] = useState(false)
  let [raw, setRaw] = useState(false)
  return (
    <Line mod={(full || raw) && 'open'}>
      <Seq
        type='button'
        aria-label={`${raw ? 'hide' : 'show'} event ${x.seq} details`}
        data-tip={raw ? undefined : 'the raw event'}
        onClick={() => setRaw(!raw)}
      >
        {x.seq}
      </Seq>
      <Content>
        <SessionTime x={x} />
        <SessionEntry
          x={x}
          repo={repo}
          open={full}
          onOpen={() => setFull(!full)}
        />
      </Content>
      {raw &&
        (x.eid ? <EntryLens eid={x.eid} /> : <Json>{prettyJson(x.line)}</Json>)}
    </Line>
  )
}

// What scrolls the session: never the session itself, but the frame a page
// boxes it in or the page around it. Null in the TUI's fake DOM (no
// parentElement), which switches the feature off there.
let scrollerOf = (n: HTMLElement | null) => {
  // No getComputedStyle off the browser (TUI fake DOM, linkedom mounts): there
  // is no scroller to find, so tail-pin/auto-grow simply switch off.
  if (typeof getComputedStyle != 'function') return null
  for (let s = n; s; s = s.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(s).overflowY)) return s
  }
  return null
}

// How far the session's end (its composer, or its last row) sits below what
// its scroller shows: at most 0 while the reader can see it, and null once it
// has scrolled away above.
let below = (s: HTMLElement, session: HTMLElement) => {
  let end = session.getBoundingClientRect().bottom
  let top = s.getBoundingClientRect().top + s.clientTop
  return end > top ? end - (top + s.clientHeight) : null
}

// The transcript loads from its tail in pages. This window caps rendering
// while a page is held, and grows as the reader asks for older entries.
// Distance from the bottom anchors the view across a prepend.
//
// Follow the tail: while the reader can see the session's end, each new log
// row brings it back into view and the window slides (bounded); scroll up and
// it stays put — and a new tail row then widens the window instead of letting
// the start advance and unmount the row being read. Stickiness is sampled on
// scroll events (before new rows land — right after a render the end has
// already moved and measuring would always say "not at end"). The
// programmatic pin fires a scroll event too, re-arming itself.
//
// A session framed alone (its own page, a card, a chat's box) opens at its
// tail and loads older rows as the reader nears its top. One drawn among a
// page's other parts leaves the page where the reader put it: it follows its
// tail only once the reader has scrolled its end into view, and older rows
// come on a press.
//
// `enabled` is false in the TUI (no real scroller / getComputedStyle): there
// the whole log renders as before, since the terminal owns its own scrollback.
let WINDOW = 200
let useTranscript = (
  total: number,
  tail: string | number,
  enabled: boolean,
  session: string,
  more: boolean,
  pending: boolean,
  loaded: number,
  load: () => void,
) => {
  let root = useRef<HTMLDivElement>(null)
  // Find the host's scroll container while the transcript is still empty.
  // Re-reading computed style after every appended tail forces the browser
  // to lay out the whole transcript just to rediscover the same ancestor.
  let scroller = useRef<HTMLElement | null | undefined>(undefined)
  // Whether the scroller holds the session alone, and whether the reader can
  // see its end: a session framed alone starts there.
  let alone = useRef(false)
  let stuck = useRef(false)
  let scroll = () => {
    if (scroller.current === undefined) {
      let parent = root.current?.parentElement ?? null
      scroller.current = scrollerOf(parent)
      alone.current = stuck.current = !!parent && scroller.current == parent
    }
    return scroller.current
  }
  let [shown, setShown] = useState(WINDOW)
  let anchor = useRef<number | null>(null)
  let start = enabled ? Math.max(0, total - shown) : 0
  let page = useRef({ start, more, pending, load })
  page.current = { start, more, pending, load }
  // A new session starts back at its own tail.
  useEffect(() => setShown(WINDOW), [session])

  // Reveal older rows, holding the reader's place: distance from the bottom is
  // invariant across a prepend, so restoring it after the grow keeps the view.
  let older = () => {
    let { start, more, pending, load } = page.current
    if (anchor.current != null || pending) return
    if (!start && !more) return
    let s = scroll()
    anchor.current = s ? s.scrollHeight - s.scrollTop : 0
    setShown((n) => n + WINDOW)
    if (!start) load()
  }
  useLayoutEffect(() => {
    if (anchor.current == null || pending) return
    let s = scroll()
    if (s) s.scrollTop = s.scrollHeight - anchor.current
    anchor.current = null
  }, [shown, loaded, pending])

  // One scroll listener samples stickiness and auto-grows near the top.
  let startRef = useRef(start)
  startRef.current = start
  useEffect(() => {
    let s = scroll()
    if (!s) return
    let sample = () => {
      let gap = below(s, root.current!)
      // within a scrollbar-rounding of the end still counts as AT it
      stuck.current = gap != null && gap <= 4
      if (
        alone.current && (startRef.current > 0 || page.current.more) &&
        s.scrollTop < 400
      ) older()
    }
    s.addEventListener('scroll', sample)
    return () => s.removeEventListener('scroll', sample)
  }, [])

  // A new tail row: when the reader has scrolled up, widen the window by the
  // delta so `start` holds and no top row unmounts (in a layout effect, so the
  // corrected window is committed before paint — no flash). While stuck, let it
  // slide; the pin below keeps the bottom in view.
  let seen = useRef({ total, tail })
  useLayoutEffect(() => {
    let d = total - seen.current.total
    let newTail = tail != seen.current.tail
    seen.current = { total, tail }
    if (d > 0 && newTail && !stuck.current) setShown((n) => n + d)
  }, [total, tail])

  // Bring the end back into view while stuck (the tail moved).
  useLayoutEffect(() => {
    let s = scroll()
    if (!s || !stuck.current) return
    let gap = below(s, root.current!)
    if (gap != null && gap > 0) s.scrollTop += gap
  }, [tail])

  return { root, start, older }
}

/** Whether a session is drawn inside another page (a document's chat, a
 * persona's): there it names itself by its id, a link to its own page; on its
 * own page the titlebar names it. */
export let embedded = (e: Ent): boolean => screenTarget()?.eid != e.eid

export let Session = (
  { e, talkback = true }: { e: Ent; talkback?: boolean },
) => {
  let s = e.session!
  let repo = useRepoUrl(e)
  // Its replies are said by the persona it wears (Entry.tsx), by name.
  useReference(s.persona)
  let web = typeof document != 'undefined' &&
    typeof document.querySelector == 'function'
  let [take, setTake] = useState(WINDOW)
  useEffect(() => setTake(WINDOW), [e.eid])
  // One predicate for every surface (types.ts): a session we spawned says
  // it's going in its status, one that only announced itself is going while
  // its door is open. `standing` is that answer as a word, so an external
  // run's pip and label read `running` instead of a blank lifecycle.
  let state = useSessionStanding(e, web ? take : undefined)
  let entries = state.entries
  let ready = entries.status == 'ready' ? entries.log : undefined
  let [retried, setRetried] = useState(false)
  useEffect(() => {
    if (entries.status == 'ready') setRetried(false)
  }, [entries.status])
  let live = awake(e)
  let status = state.status
  let fault = e.exception?.value ?? e.failed?.reason
  // Every substrate reads graph entries. The web asks for a bounded tail;
  // the TUI keeps its own scrollback. The fallback log is only for internal
  // derivations while the explicit read state paints below.
  let log = ready ?? graphLog([])
  // Context: derived from the transcript's usage entries.
  let context = log.context ??
    log.entries.findLast((x) => x.row?.context)?.row?.context
  let rows = squeeze(mergeTools(log.entries.filter(entryVisible)))
  // The facts fold behind the one lifecycle fact worth keeping in the bar.
  let started = e.created?.at
  let gist = started ? `started ${ago(started)}` : 'not started'
  // A comment, on the session or on anything else, joins the thread once the
  // transcript cites it. A managed resume
  // prints `C-id: words` as its own user row, so that copy hides; graph-native
  // context/tool delivery has a reference without a duplicate say row.
  let inputs = new Set(
    log.entries.flatMap((x) =>
      x.row?.kind == 'say' && x.row.role == 'user' ? [x.row.text] : []
    ),
  )
  let citing = useCitedComments(e.eid)
  let cited = new Set(citing.map((c) => c.eid))
  let all = [...useCommentsOn(e.eid), ...citing]
  let cs = [...new Map(all.map((c) => [c.eid, c])).values()]
    .sort((a, b) => a.num - b.num)
    .filter((c) => {
      let body = c.doc?.body ?? ''
      return !inputs.has(body) && !inputs.has(`${idOf(c)}: ${body}`)
    })
  let heard = (c: Ent) => c.created?.via == e.eid || cited.has(c.eid)
  let heardCs = cs.filter(heard)
  let said = cs.map(domainBundle)
  // Each byline names its writer and instrument, so their rows are held.
  let named = writers(said)
  useQueryResult(named.length ? `.entity.eid=${named.join(',')}` : '')
  let trees = branches(said)
  let nodes = new Map(trees.map((node) => [node.row.entity.eid, node]))
  let thread = weave(
    rows,
    trees.map((node) => ent(node.row.entity.eid)).filter(heard),
  )
  // Windowed from the tail on the web; the whole thread in the TUI.
  let { root, start, older } = useTranscript(
    thread.length,
    `${log.entries.at(-1)?.seq ?? 0}`,
    web,
    e.eid,
    entries.status == 'ready' && entries.more,
    entries.status == 'ready' && entries.pending,
    log.entries.length,
    () => setTake((n) => n + WINDOW),
  )
  let windowed = start > 0 ? thread.slice(start) : thread
  let unsent = trees.filter((node) => !heard(ent(node.row.entity.eid)))
  // The mention scan (mentions over the whole thread) is a per-render scan we
  // can't pay — a 14M-log session stalled first paint on it. Parse once,
  // memoized on the cheap content signature; resolve+dedup stays per render so a
  // late-loading eid still links.
  let sig = mentionSig({
    count: log.entries.length,
    seq: log.entries.at(-1)?.seq ?? 0,
    heard: heardCs,
    repo,
  })
  let raw = useMemo(
    () => threadMentions(thread, repo),
    [sig],
  )
  let mentions = resolveMentions(raw)
  let graphActivity = ready?.activity
  let activity = graphActivity?.kind == 'tool'
    ? graphActivity.label
    : graphActivity?.label ??
      doing(
        rows.at(-1)?.row,
        s.standing == 'idle' || status == 'idle' ? 'idle' : undefined,
        !started,
      )
  let showActivity = live || status == 'idle'
  return (
    <Frame elRef={root}>
      <Head>
        <Dot status={status} />
        {embedded(e) && <Id e={e} />}
        <SessionSummary e={e} gist={gist} />
        <SessionContext tokens={context} />
        {live && (
          <Stop
            type='button'
            onClick={() => {
              // The brake is data: a `stop` entry appended to the transcript,
              // after which the host runs nothing more in it.
              let stop = uuid()
              mutate(
                { eid: stop, name: 'entry', comp: { session: e.eid } },
                { eid: stop, name: 'stop', comp: {} },
              )
            }}
          >
            ■ stop
          </Stop>
        )}
      </Head>
      {web && !embedded(e) && <SessionBudget eid={e.eid} />}
      <SessionRelated eid={e.eid} />
      <Panel>
        {/* markdown, its markup kept as words by @yaks/markdown — as with a task body */}
        {fault && <Fault mod='error'>{fault}</Fault>}
        <Log>
          {entries.status == 'loading' && (
            <EntryState>Loading entries for {idOf(e)}…</EntryState>
          )}
          {(entries.status == 'failed' ||
            entries.status == 'ready' && entries.fault) && (
            <EntryState>
              Entries could not be loaded: {entries.status == 'failed'
                ? entries.reason
                : entries.fault!.reason} [{entries.status == 'failed'
                ? entries.reference
                : entries.fault!.reference}]{' '}
              <Retry
                type='button'
                onClick={() => {
                  setRetried(true)
                  retrySubscription(
                    entries.status == 'failed'
                      ? entries.sub
                      : entries.fault!.sub,
                  )
                }}
              >
                {retried ? 'retry again' : 'retry'}
              </Retry>
              {retried && ' Retry requested.'}
            </EntryState>
          )}
          {entries.status == 'ready' && !log.entries.length && (
            <EntryState>
              {live ? 'No entries yet' : 'No entries recorded'}
            </EntryState>
          )}
          {(start > 0 || entries.status == 'ready' && entries.more) && (
            <Earlier type='button' onClick={older}>
              {entries.status == 'ready' && entries.pending
                ? 'Loading earlier entries…'
                : start > 0
                ? `↑ ${start} earlier ${start == 1 ? 'line' : 'lines'}`
                : '↑ Earlier entries'}
            </Earlier>
          )}
          {windowed.map((x) =>
            logLine(x)
              ? <Row key={x.seq} x={x} repo={repo} />
              : <Twig key={x.eid} node={nodes.get(x.eid)!} />
          )}
          {showActivity && <Think>✳ {activity}</Think>}
        </Log>
        <SessionDiagnostics exit={e.exit?.code} open={status == 'failed'} />
        {unsent.length > 0 && (
          <Unsent>
            {unsent.map((node) => (
              <Twig key={node.row.entity.eid} node={node} />
            ))}
          </Unsent>
        )}
      </Panel>
      <SessionReferences items={mentions} />
      {
        /* the one composer, pinned like the bar: comment about it, or say
          TO it (Comments.tsx knows which sessions can take words) */
      }
      {talkback && (
        <Foot>
          <SessionInput e={e} />
        </Foot>
      )}
    </Frame>
  )
}

// A session row names the work behind it. The first human input is a small
// held query, so a list never loads every session's transcript.
let RowLine = block('div', 'SessionRow', {
  Head: 'div',
  Title: 'span',
  Meta: 'span',
  Brief: 'span',
})

let excerpt = (text?: string | null) => text?.trim().replace(/\s+/g, ' ')

export let SessionRow = ({ e, slots, onOpen }: TileProps) => {
  // The task it holds now, else the one it worked.
  let job = useJob(e)
  let task = job ?? e.refs.find((r) => r.type == 'worked')?.child
  let face = useReference(task)
  let first = useQueryResult(
    `.entry.session=${e.eid}&.content&!output&!notice&!prompt&` +
      '.order=entry.seq&.limit=1&.fields=content.body',
    true,
    true,
  ).eids[0]
  let ask = excerpt(first && ent(first).content?.body)
  let brief = excerpt(e.brief?.text)
  let latest = useQueryResult(
    `.entry.session=${e.eid}&.order=-entry.seq&.limit=1&.fields=entry.seq,created.at`,
    true,
    true,
  ).eids[0]
  let last = latest ? ent(latest) : undefined
  let model = useModel(e).name
  let title = excerpt(e.doc?.title) || ask ||
    brief || 'Session'
  let detail = face.value ? brief || ask : ask && brief
  return (
    <RowLine>
      <RowLine.Head {...tileLink(e, onOpen)}>
        {slot(slots, 'before')}
        <SessionDot e={e} />
        <RowLine.Title>
          {slots?.title ?? (face.value
            ? <Entity eid={face.value.eid} view='Session.Work.Inline' />
            : <span {...tileTitle(undefined, title)} />)}
        </RowLine.Title>
        {slot(slots, 'after')}
        {(last?.entry?.seq != null || model || last?.created?.at) && (
          <RowLine.Meta>
            {last?.entry?.seq != null && <>#{last.entry.seq}</>}
            {model && <>{last?.entry?.seq != null && ' · '}{model}</>}
            {last?.created?.at && (
              <>
                {(last?.entry?.seq != null || model) && ' · '}
                <Stamp at={last.created.at} label='active' />
              </>
            )}
          </RowLine.Meta>
        )}
      </RowLine.Head>
      {slot(slots, 'body')}
      {detail && <RowLine.Brief>{detail}</RowLine.Brief>}
    </RowLine>
  )
}
