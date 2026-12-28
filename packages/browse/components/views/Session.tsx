/** @jsxImportSource react */
import { type ReactNode, useMemo, useState } from 'react'
import type { Bundle } from '@yaks/graph'
import { contextTokens, type Usage } from '@yaks/model/vocab'
import { block, Time } from '@yaks/ui'
import { type Mention, mentions, parse } from '@yaks/markdown'
import { UrlVal } from '@yaks/ux'
import { useEntries } from '@yaks/session/talk'
import { theirs } from '@yaks/session/views'
import { Twig } from '@yaks/kernel/Comments'
import { branches, writers } from '@yaks/kernel/comments'
import { domainBundle } from '../../domain-host.tsx'
import { useJob, useModel, useReference, useRepoUrl } from '../subscriptions.ts'
import { awake, EID, type Ent, idOf, kilo, vocab } from '../../types.ts'
import { ent, findEid } from '../../live.ts'
import { slot, tileLink, type TileProps, tileTitle } from '../Tile.tsx'
import { screenTarget } from '../nav.tsx'
import { Id } from './Inline.tsx'
import { ago, Stamp } from '../Stamp.tsx'
import { Dot } from '../Dot.tsx'
import { Entity } from '../Entity.tsx'
import { useInspectIo } from '../inspect.tsx'
import { commitUrl, MarkdownHost } from '../Markdown.tsx'
import { useCitedComments, useCommentsOn, useQueryResult } from '../useQuery.ts'
import { Ansi } from '../Ansi.tsx'
import { graphStanding, SessionDot } from '../session_status.tsx'
import { SessionInput, SessionRelated, stopSession } from './SessionManage.tsx'
import { entityUrl } from '../../url.ts'
import { eventFrame } from './SessionEvent.tsx'

// A session's page: its conversation, drawn by the registry (@yaks/session's
// `Conversation`), and what is the page's own around it: a sticky bar (task,
// lifecycle summary, stop), related sessions, what the words mention, the
// session's comments among the lines by time, and the pinned box, which is the
// way to talk to the agent. The session never scrolls on its own: the frame a
// page boxes it in (its own page, a card, a chat's box) or the page around it
// does, and the bar and box stick to that scroller's edges.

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
  Fault: 'p',
  Err: 'pre',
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
  Fault,
  Err,
  Unsent,
  Foot,
} = Frame

type Mentioned =
  | { kind: 'entity'; id: string; eid?: string }
  | { kind: 'link'; href: string }

// ISO in the db; a local clock is what a human reads.
let when = (at?: string | null) => <Time at={at} />

let lineLabel = (text: string) => {
  let n = text.replace(/\n$/, '').split('\n').length
  return `${n} ${n == 1 ? 'line' : 'lines'}`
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

/** The words of a transcript a mention counts in: what a person said and what
 * the model answered, never a tool's output or the host's context. */
export let spokenOf = (rows: Bundle[]): string[] =>
  rows.flatMap((b) =>
    theirs(b) && !b.system || b.output && !b.reasoning && !b.notice
      ? [String((b.content as { body?: string } | undefined)?.body ?? '')]
      : []
  )

// The scan parses every text. On a long transcript that is milliseconds, so
// the page memoizes it (keyed on mentionSig) and never runs it per render.
export let threadMentions = (texts: string[], repo?: string): Mention[] =>
  texts.flatMap((text) => mentions(parse(text)).flatMap((m) => commit(m, repo)))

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
  texts: string[],
  repo?: string,
): Mentioned[] => resolveMentions(threadMentions(texts, repo))

// A cheap content signature for the mention scan: everything that changes the
// parsed mentions, read as ids/seqs/stamps — no markdown parse, no walk of the
// thread text — so useMemo reruns the scan once per content change, never per
// render. Entries are append-only (seq + count cover growth);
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

/** Whether a session is drawn inside another page (a document's chat, a
 * persona's): there it names itself by its id, a link to its own page; on its
 * own page the titlebar names it. */
export let embedded = (e: Ent): boolean => screenTarget()?.eid != e.eid

/** `flow` is a session standing among a page's other parts, which scrolls
 * with them. */
export let Session = (
  { e, talkback = true, flow }: { e: Ent; talkback?: boolean; flow?: boolean },
) => {
  let repo = useRepoUrl(e)
  // Where nothing scrolls (a terminal), earlier lines come on a press.
  let frame = { flow: flow || typeof getComputedStyle != 'function' }
  let { rows } = useEntries(useInspectIo(), e.eid, frame)
  let live = awake(e)
  let status = graphStanding(e)
  let fault = e.exception?.value ?? e.failed?.reason
  let context = contextTokens(
    rows.findLast((b) => contextTokens(b.usage as Usage | undefined))
      ?.usage as Usage | undefined,
  )
  // The facts fold behind the one lifecycle fact worth keeping in the bar.
  let started = e.created?.at
  let gist = started ? `started ${ago(started)}` : 'not started'
  // A comment, on the session or on anything else, joins the thread once the
  // transcript cites it. A managed resume prints `C-id: words` as its own
  // input, so that copy hides.
  let inputs = new Set(
    rows.filter(theirs).map((b) => (b.content as { body: string }).body),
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
  let isHeard = (node: typeof trees[number]) => heard(ent(node.row.entity.eid))
  let unsent = trees.filter((node) => !isHeard(node))
  let notes = trees.filter(isHeard).map((node) => ({
    id: node.row.entity.eid,
    at: ent(node.row.entity.eid).created?.at ?? undefined,
    node: <Twig node={node} />,
  }))
  // A 14 MB log once stalled first paint on this scan: it runs once per change
  // of content, and only resolving ids stays per render, so an entity that
  // loads in late still links.
  let sig = mentionSig({
    count: rows.length,
    seq: Number((rows.at(-1)?.entry as { seq?: number } | undefined)?.seq ?? 0),
    heard: heardCs,
    repo,
  })
  let raw = useMemo(
    () =>
      threadMentions(
        [...spokenOf(rows), ...heardCs.map((c) => c.doc?.body ?? '')],
        repo,
      ),
    [sig],
  )
  return (
    <Frame>
      <Head>
        <Dot status={status} />
        {embedded(e) && <Id e={e} />}
        <SessionSummary e={e} gist={gist} />
        <SessionContext tokens={context} />
        {live && (
          <Stop type='button' onClick={() => stopSession(e.eid)}>
            ■ stop
          </Stop>
        )}
      </Head>
      {!embedded(e) && <SessionBudget eid={e.eid} />}
      <SessionRelated eid={e.eid} />
      <Panel>
        {fault && <Fault mod='error'>{fault}</Fault>}
        <MarkdownHost repo={repo}>
          <Entity
            eid={e.eid}
            view='Conversation'
            notes={notes}
            entryFrame={eventFrame}
            {...frame}
          />
        </MarkdownHost>
        <SessionDiagnostics exit={e.exit?.code} open={status == 'failed'} />
        {unsent.length > 0 && (
          <Unsent>
            {unsent.map((node) => (
              <Twig key={node.row.entity.eid} node={node} />
            ))}
          </Unsent>
        )}
      </Panel>
      <SessionReferences items={resolveMentions(raw)} />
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
