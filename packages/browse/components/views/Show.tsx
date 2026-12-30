/** @jsxImportSource react */
import { Decision } from '../Decision.tsx'
import { Keys } from '../Keys.tsx'
import { useReference, useRepoUrl, useRows } from '../subscriptions.ts'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import type { Bundle } from '@yaks/graph'
import { type Ent, statusOf, vocab } from '../../types.ts'
import { statusChanges } from '../../client.ts'
import { FLOOR, textOf } from '../../twin.ts'
import {
  acceptedOnly,
  base,
  commentCount,
  crewed,
  edgeTotal,
  ent,
  gated,
  mutate,
  parents,
  pending,
  settled,
  statuses,
  useHold,
} from '../../live.ts'
import { actionsAt } from '../nav.tsx'
import { Snoozing } from '../Snoozing.tsx'
import { pretty } from '../../time.ts'
import { useBoardsOver, useCut, useQueryEids } from '../useQuery.ts'
import { block, Composer, Drop, ErrorNotice, Loading, Notice } from '@yaks/ui'
import { Stamp } from '../Stamp.tsx'
import { Comments } from '@yaks/kernel/Comments'
import { Dot } from '../Dot.tsx'
import { Prio } from '../Prio.tsx'
import { Markdown } from '../Markdown.tsx'
import { TitleEdit } from '../title.tsx'
import { Edit, useEdit } from '@yaks/ux'
import { attached, useAttaching, useTaking } from '@yaks/ux/attaching'
import { uploader } from '../../upload.ts'
import { bundle } from '../registry.ts'
import { Relate } from './Relate.tsx'
import { up } from './Dependency.tsx'
import { Id } from './Inline.tsx'
import { decisionActions, Entity } from '../Entity.tsx'
import { Icon } from '../icons.tsx'
import { Chat } from '../Chat.tsx'

// The lego box. A SECTION is an internal view ('Full.Title', 'Meta',
// 'Full.Body', 'Dependencies', 'Runs', 'Comments' — registered in Entity.tsx
// like 'Id' and 'Dependency'): matched per entity through the registry door,
// and each renders NOTHING when its data is absent. Show serves the Full
// role for every entity — the one generic whole-entity view, just stacking
// the sections — so there is no Task-vs-Doc split to keep in sync: a bare
// doc simply has fewer sections with something to say, and a tool its name
// for a title and its description for a body. Specializing a section for an
// entity shape is a higher-scoring registry entry (a kind's own `Title`,
// `Body` or `Full.Body`), not an edit here.

let Frame = block('div', 'Show', {
  Main: 'div',
  Heading: 'h1',
  Title: 'span',
  Body: 'div',
  Acceptance: 'section',
  AcceptanceTitle: 'h2',
  AcceptanceBody: 'div',
  Claim: 'span',
  Domain: 'span',
  Meta: 'div',
  More: 'div',
  Proposal: 'span',
  Deps: 'span',
  Done: 's',
  Blocked: 'span',
  Due: 'span',
  Superseded: 'span',
  Mail: 'div',
  MailKey: 'span',
  MailVal: 'span',
  Comments: 'span',
  Runs: 'div',
  Boards: 'div',
  Tasks: 'div',
  Similar: 'div',
  Score: 'span',
})
let {
  Main,
  Heading,
  Title,
  Body: BodyEl,
  Acceptance: AcceptanceEl,
  AcceptanceTitle,
  AcceptanceBody,
  Claim,
  Domain,
  Meta: MetaEl,
  Proposal,
  Deps,
  Done,
  Blocked,
  Due,
  Superseded,
  Mail: MailEl,
  MailKey,
  MailVal,
  Comments: Talk,
  Runs: RunsEl,
  Boards: BoardsEl,
  Tasks: TasksEl,
  Similar: SimilarEl,
  Score,
} = Frame

// The status pip IS the status control: a click anchors the vocabulary's
// enum editor on the dot — every status one press away, and a slip is a
// closed menu, not a written status (the old cycle wrote on every click).
// The registry supplies the picker exactly as an Edit would — its popout
// wrapper owns the anchor dance; only the face differs — a bare Dot
// (kept out of the editor's hands), so the heading and titlebar flex
// rows keep their dot untouched by Edit's value chrome.
export let Pip = ({ e }: { e: Ent }) => {
  let anchor = useRef<HTMLElement>(null)
  let edit = useEdit(e.eid, 'task', 'status')
  let status = statusOf(e)
  // The vocabulary declares task.status as derived; its shared enum picker
  // translates a choice into completed/cancelled marks.
  return (
    <>
      <Dot
        elRef={anchor}
        status={status}
        gated={gated(e)}
        live={crewed(e)}
        className='Show_Pip'
        onClick={() => edit.open ? edit.end() : edit.begin()}
      />
      <Edit.Control
        e={{ entity: { eid: e.eid }, task: { status } }}
        comp='task'
        prop='status'
        onChange={(b) =>
          mutate(
            ...statusChanges(e.eid, String((b.task as Ent['task'])?.status))
              .filter((c) => vocab.comp(c.name)),
          )}
        anchor={anchor}
        side='below'
      />
    </>
  )
}

// The task fields, all through the registry door (@yaks/ux Edit):
// the faces stay the board grammar's chips — Prio badge, domain chip,
// project link — while the registry supplies each type's editor from the
// vocabulary (number box, domain well, project search).
let rank = (e: Bundle) => (
  <Edit
    e={e}
    comp='filed'
    prop='priority'
    editable
    name='priority'
    show={(_, v) => <Prio p={v} className='Show_Chip' />}
  />
)

let facet = (e: Bundle) => (
  <Edit
    e={e}
    comp='filed'
    prop='domain'
    editable
    name='domain'
    show={(face) => (face ? <Domain>{face}</Domain> : null)}
  />
)

// Who authored or edited this — the stamp supplies the sentence, while
// the prop registry supplies each actor's linked face.
let By = (
  { e, comp }: { e: Ent; comp: 'created' | 'updated' },
) =>
  e[comp]?.by
    ? (
      <Edit
        e={bundle(e)}
        comp={comp}
        prop='by'
        show={(face, v) => {
          if (!face || !v) return null
          let a = ent(String(v))
          return <Entity eid={a.eid} view='Meta.Author.Inline' />
        }}
      />
    )
    : null

// Whose plate: the assignee face is a LINK to the person (or the project
// standing in for its operator) — same grammar as the project. Claim (⚑, who's
// on it NOW) renders separately.
let plate = (e: Bundle) => (
  <Edit
    e={e}
    comp='filed'
    prop='assignee'
    editable
    handle
    name='assignee'
    show={(face, v) => {
      if (!face || !v) return null
      let a = ent(String(v))
      return <Entity eid={a.eid} view='Meta.Assignee.Inline' />
    }}
  />
)

let home = (e: Bundle) => (
  <Edit
    e={e}
    comp='filed'
    prop='project'
    editable
    handle
    name='project'
    show={(face, v) => {
      if (!face || !v) return null
      let p = ent(String(v))
      return <Entity eid={p.eid} view='Meta.Project.Inline' />
    }}
  />
)

let MailField = (
  { name, children }: { name: string; children: ReactNode },
) => (
  <>
    <MailKey>{name}</MailKey>
    <MailVal>{children}</MailVal>
  </>
)

// The files a letter carries, each drawn as any attached file is.
let MailFiles = ({ eid }: { eid: string }) => {
  let ids = useQueryEids(
    vocab.prop('attachment', 'message') ? `.attachment.message=${eid}` : '',
  )
  if (!ids.length) return null
  return (
    <MailField name='attached'>
      {ids.map((f) => <Entity key={f} eid={f} view='Media' />)}
    </MailField>
  )
}

// A letter says its envelope and receipt before its prose. Transport ids
// remain in the inspector; Full carries the fields used to read and trust it.
export let Mail = ({ e }: { e: Ent }) => {
  let m = e.mail
  if (!m) return null
  let inbound = !!m.message_id && !e.deliver
  // What became of a letter we sent is its own component, never a column of
  // `mail`: it arrived, it did not, or its sender has it and will say.
  let sent = e.delivered?.at
  return (
    <MailEl>
      <MailField name='from'>{m.from || '?'}</MailField>
      {!inbound && e.deliver?.to && e.deliver.to != m.to &&
        <MailField name='requested'>{e.deliver.to}</MailField>}
      <MailField name='to'>{m.to || e.deliver?.to || ''}</MailField>
      {inbound
        ? (
          <>
            <MailField name='received'>
              <Stamp at={m.at} />
            </MailField>
            <MailKey>verified</MailKey>
            <MailVal mod={m.verified ? 'verified' : 'unverified'}>
              {m.verified ? 'yes' : 'no'}
            </MailVal>
          </>
        )
        : sent
        ? (
          <MailField name='sent'>
            <Stamp at={sent} />
          </MailField>
        )
        : e.bounced
        ? (
          <>
            <MailField name='not delivered'>
              <Stamp at={e.bounced.at} />
            </MailField>
            <MailField name='why'>{e.bounced.reason || 'unknown'}</MailField>
          </>
        )
        : e.failed
        ? (
          <MailField name='attempted'>
            <Stamp at={e.failed.at} />
          </MailField>
        )
        : (
          <MailField name='status'>
            {e.deliver?.waiting ||
              (e.deliver?.accepted ? 'sent, not yet delivered' : 'pending')}
          </MailField>
        )}
      <MailFiles eid={e.eid} />
    </MailEl>
  )
}

// ---- the sections ----

// Why it failed, in the words of whatever refused: a build, a letter or
// anything else wearing `failed{reason}`.
export let Failed = ({ e }: { e: Ent }) =>
  e.failed?.reason ? <ErrorNotice>{e.failed.reason}</ErrorNotice> : null

// The body is markdown, drawn by @yaks/markdown, where markup a body wrote
// stays words (a body can come from anyone who mails the fleet); double-click opens its Edit, which swaps in the raw
// source, and the Edit closing on the blur that commits swaps the
// rendered view back. An empty body keeps a line of height to give the
// double-click somewhere to land.
export let Body = ({ e, mod }: { e: Ent; mod?: string }) => {
  let repo = useRepoUrl(e)
  let edit = useEdit(e.eid, 'doc', 'body', { value: e.doc?.body })
  if (!e.doc) return null
  // A body this client was never shipped is not an empty one: paint the
  // wait and offer no editor until it lands (pending() is the ask).
  if (pending(e)) return <BodyEl mod={mod}>…</BodyEl>
  return edit.open
    ? (
      <BodyEl mod={mod}>
        <Edit.Text e={bundle(e)} comp='doc' prop='body' multi />
      </BodyEl>
    )
    : (
      <Markdown
        as={BodyEl}
        mod={mod}
        onDoubleClick={edit.begin}
        text={e.doc?.body ?? ''}
        repo={repo}
      />
    )
}

// A body on its own page takes files, dropped, pasted or picked: each is kept
// (../../upload.ts) and linked at the end of the body, into the draft while
// one is being typed.
export let FullBody = ({ e, mod }: { e: Ent; mod?: string }) => {
  let edit = useEdit(e.eid, 'doc', 'body', { value: e.doc?.body })
  let files = useAttaching(
    e.doc && !pending(e) ? uploader() : undefined,
    e.eid,
    (link) => {
      let body = String(ent(e.eid).doc?.body ?? '')
      if (edit.now()?.open || edit.text) {
        edit.type(attached(edit.text || body, link))
      } else {
        mutate({
          eid: e.eid,
          name: 'doc',
          comp: { body: attached(body, link) },
        })
      }
    },
  )
  let { over, ...taking } = useTaking(files.take)
  if (!files.take) return <Body e={e} mod={mod} />
  return (
    <Drop {...taking} mod={['gather', over ? 'over' : '']}>
      <Body e={e} mod={mod} />
      {files.error && (
        <ErrorNotice onDismiss={files.dismiss}>{files.error}</ErrorNotice>
      )}
      <Composer.Attach data-tip='Add files: choose, paste, or drop'>
        <Composer.Name>Add files</Composer.Name>
        <Composer.File
          type='file'
          multiple
          onChange={(ev: Event) => {
            let input = ev.currentTarget as HTMLInputElement
            files.take!([...input.files ?? []])
            input.value = ''
          }}
        />
      </Composer.Attach>
      <Drop.Said role='status'>{files.sending ? 'Uploading…' : ''}</Drop.Said>
    </Drop>
  )
}

// Acceptance criteria are a second document-shaped facet, not part of the
// task narrative. Whole-entity views carry bodies, so the same Markdown/source
// editing seam as doc.body keeps the criteria legible and editable.
export let Acceptance = ({ e }: { e: Ent }) => {
  let repo = useRepoUrl(e)
  let edit = useEdit(e.eid, 'accept', 'body', { value: e.accept?.body })
  if (!e.accept) return null
  return (
    <AcceptanceEl>
      <AcceptanceTitle>Acceptance</AcceptanceTitle>
      {pending(e, 'accept', 'body')
        ? <AcceptanceBody>…</AcceptanceBody>
        : edit.open
        ? (
          <AcceptanceBody>
            <Edit.Text e={bundle(e)} comp='accept' prop='body' multi />
          </AcceptanceBody>
        )
        : (
          <Markdown
            as={AcceptanceBody}
            onDoubleClick={edit.begin}
            text={e.accept.body ?? ''}
            repo={repo}
          />
        )}
    </AcceptanceEl>
  )
}

// Every edge sentence an entity speaks, top-down: what holds it (reversed
// — 'contained by X', 'required by Y'), then what it holds — its contains
// children (ent() splits those out of refs into kids, so they'd
// otherwise only show as board tallies) and its requires/reads.
export let Dependencies = ({ e }: { e: Ent }) => {
  // A hub's edges arrive BOUNDED (live.ts routeSub): the newest hundred at
  // each end. Say what is missing rather than letting a page read as the whole
  // neighbourhood — the same statement a windowed list owes (M-16612).
  let total = edgeTotal(e.eid)
  let shown = parents(e.eid).length + e.kids.length + e.refs.length
  // The far end of each sentence is its own row: held here, beside the list.
  useRows([
    ...parents(e.eid).map((d) => d.parent),
    ...e.kids.map((k) => k.eid),
    ...e.refs.map((r) => r.child),
  ])
  let more = total == null ? 0 : total - shown
  return (
    <>
      {parents(e.eid).map((d) => (
        <Entity
          key={d.parent + d.type}
          eid={d.parent}
          view='Dependency'
          type={d.type}
          label={up(d.type)}
        />
      ))}
      {e.kids.map((k) => (
        <Entity key={k.eid} eid={k.eid} view='Dependency' type='contains' />
      ))}
      {e.refs.map((r) => (
        <Entity key={r.child} eid={r.child} view='Dependency' type={r.type} />
      ))}
      {more > 0 && <Frame.More>and {more} more</Frame.More>}
    </>
  )
}

// A comment's target is its first relationship sentence. Compose the
// ordinary edge rows too: comments remain entities and may carry edges of
// their own.
export let CommentDependencies = ({ e }: { e: Ent }) => (
  <>
    <Entity
      eid={e.comment!.target}
      view='Dependency'
      type='comment'
      label='on'
    />
    <Dependencies e={e} />
  </>
)

// The entity's session: the claim's holder, so a task is the door to the
// agent working it.
export let Runs = ({ e }: { e: Ent }) =>
  e.claim
    ? (
      <RunsEl>
        <Entity eid={e.claim.session} view='List.Tile' />
      </RunsEl>
    )
    : null

// The saved boards that watch this entity — a project's boards, found by
// boardsOver's query scan, since a query string is where a board names
// its subject.
export let Boards = ({ e }: { e: Ent }) => {
  let ids = useBoardsOver(e.eid)
  if (!ids.length) return null
  return (
    <BoardsEl>
      {ids.map((b) => <Entity key={b} eid={b} view='List.Tile' />)}
    </BoardsEl>
  )
}

// The tasks homed here — every task filed under this project or one of its
// sub-projects. Open work only, board-ordered (status column, then rank): the
// project page is a working view; the full history lives on its boards.
export let Tasks = ({ e }: { e: Ent }) => {
  let query = vocab.prop('filed', 'project') && vocab.prop('task', 'status')
    ? acceptedOnly(`.filed.project->${e.eid}&.task&.task.status=open,wip`) +
      '&*'
    : ''
  let cut = useCut(query)
  // Sent as written: a query with alternatives has no re-serialized line.
  let ids = useQueryEids(query, true)
    .map(ent)
    .sort((a, b) =>
      statuses.findIndex((s) => s == statusOf(a)) -
        statuses.findIndex((s) => s == statusOf(b)) ||
      (a.filed?.priority ?? 0) - (b.filed?.priority ?? 0)
    )
  if (!ids.length && !cut) return null
  return (
    <TasksEl>
      {ids.map((t) => <Entity key={t.eid} eid={t.eid} view='List.Tile' />)}
      {cut && <Notice role='status'>{cut}</Notice>}
    </TasksEl>
  )
}

// Semantic kin — vector-neighbor rank through the generic /query door:
// what the graph already says like this doc, above the twin floor,
// score-stamped. Vectors are derived data the server holds, so this
// section asks over HTTP per doc text; a box without the embedder
// (503), a dead server, or a bare doc all render nothing — never an
// error. Each row is the Dependency sentence — similarity read as a
// derived edge — with the cosine riding as a quiet stamp.
export let Similar = ({ e }: { e: Ent }) => {
  let [kin, setKin] = useState<{ eid: string; score: number }[]>([])
  let seq = useRef(0)
  let text = textOf(e.doc?.title, e.doc?.body)
  useEffect(() => {
    let mine = ++seq.current // a newer text owns the list
    let abort = new AbortController()
    let got = (hits: { eid: string; score: number }[]) => {
      if (!abort.signal.aborted && mine == seq.current) {
        setKin(hits.filter((h) => h.eid != e.eid))
      }
    }
    if (!text) return got([])
    let q = encodeURIComponent(`.near=${e.eid}&.order=similar&.limit=5`)
    fetch(`${base()}/query?q=${q}`, { signal: abort.signal })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) =>
        got(
          (rows as Record<string, unknown>[]).map((row) => {
            let entity = row.entity as { eid?: string } | undefined
            let rank = row.rank as { score?: number } | undefined
            return {
              eid: String(entity?.eid ?? ''),
              score: Number(rank?.score ?? 0),
            }
          }).filter((h) => h.eid && h.score >= FLOOR),
        ), () => got([]))
    return () => abort.abort()
  }, [text, e.eid])
  // A neighbor can die between sweeps — the cache, not the vector
  // table, says who still exists.
  let live = kin.filter((h) => ent(h.eid).num)
  if (!live.length) return null
  return (
    <SimilarEl>
      {live.map((h) => (
        <Entity
          key={h.eid}
          eid={h.eid}
          view='Dependency'
          type='similar'
          note={<Score>{h.score.toFixed(2)}</Score>}
        />
      ))}
    </SimilarEl>
  )
}

// Each tally reads as a sentence, verb first — "requires ~2~ 1": two
// blockers already settled (struck — done or cancelled), one still open. A
// child that isn't a task can't be settled, so it counts as open. This is
// the CALM deps affordance (D-17094): open deps live here, never on the Dot
// — only the `blocked` facet reddens it (gated()).
let split = (kids: Ent[]): [number, number] => {
  let done = kids.filter((k) => k.task && settled(statusOf(k))).length
  return [kids.length - done, done]
}

let tallies = (e: Ent): [string, number, number][] => [
  [
    'requires',
    ...split(
      e.refs.filter((r) => r.type == 'requires').map((r) => ent(r.child)),
    ),
  ],
  ['contains', ...split(e.kids)],
  [
    'reads',
    ...split(
      e.refs.filter((r) => r.type == 'reads').map((r) => ent(r.child)),
    ),
  ],
]

let depIcons: Record<string, string> = {
  requires: 'workflow',
  contains: 'box',
  reads: 'book-open',
}

let tally = (type: string, open: number, done: number) =>
  `${type} ${
    [
      done && `${done} done`,
      open && `${open}${done ? ' open' : ''}`,
    ].filter(Boolean).join(' · ')
  }`

// The day a task is due by, in red once it has passed and the task is open.
let Deadline = ({ e }: { e: Ent }) => {
  let on = e.deadline?.on
  if (!on) return null
  let day = new Date(`${on}T00:00:00`)
  let late = !settled(statusOf(e)) && day.getTime() + 86_400_000 <= Date.now()
  return (
    <Due mod={late && 'late'}>
      due {day.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
      })}
    </Due>
  )
}

let ProposalState = ({ e }: { e: Ent }) => {
  if (!e.proposed) return null
  let declined = e.decided?.verdict == 'declined'
  let approved = !!e.decided && !declined
  let cancelled = !e.decided && statusOf(e) == 'cancelled'
  let state = approved
    ? 'approved'
    : declined
    ? 'declined'
    : cancelled
    ? 'cancelled'
    : 'proposed'
  // Undecided, the icon IS the control: a click opens approve / decline.
  let acts = decisionActions(e)
  let open = acts.length ? actionsAt(acts) : undefined
  return (
    <Proposal
      mod={state}
      aria-label={state}
      data-tip={open ? 'proposed — approve or decline' : state}
      role={open && 'button'}
      tabIndex={open && 0}
      onClick={open}
    >
      <Icon
        name={approved
          ? 'stamp'
          : declined || cancelled
          ? 'circle-x'
          : 'lightbulb'}
      />
    </Proposal>
  )
}

let ClaimLine = ({ session }: { session: string }) => {
  let claimant = useReference(session)
  return (
    <Claim>
      ⚑ {claimant.value
        ? <Entity eid={session} view='Meta.Claim.Inline' />
        : claimant.state?.status == 'failed'
        ? 'could not load'
        : claimant.ready
        ? 'unavailable'
        : <Loading as='span' state='claim' />}
    </Claim>
  )
}

// The meta line — the union of the board row and Full's facts: prio · project
// · domain · edge tallies · comments · assignee · claim · age. Every field
// uses the same face everywhere and renders nothing when absent. In a card
// frame the titlebar carries title, pip, and id, so an empty line renders
// nothing; the document face and dense tile pass `id` to keep its chip here.
export let Meta = (
  { e, chip, row, before, children }: {
    e: Ent
    /** draw the id chip. Not `id`: every view is handed an `id` formatter */
    chip?: boolean
    /** a list's row: what a task needs, never its filing, hands or ids */
    row?: boolean
    before?: ReactNode
    children?: ReactNode
  },
) => {
  useHold(!!vocab.prop('comment', 'target') && { comments: e.eid })
  let talk = commentCount(e.eid).value
  // A row holds no edges of its own, so it tallies none.
  let edges = row ? [] : tallies(e)
  let hasEdges = edges.some(([, open, done]) => open > 0 || done > 0)
  // What replaced this — the incoming supersedes edges. A superseded entity
  // is marked on its own face (never hidden), pointing to the current one.
  let replacedBy = parents(e.eid).filter((d) => d.type == 'supersedes')
  if (
    !chip && !before && !children && !e.task && !e.proposed && !talk &&
    !e.claim &&
    !e.created?.at &&
    !hasEdges && !replacedBy.length && !e.snoozed && !e.resurfaced
  ) {
    return null
  }
  let task = e.task && bundle(e)
  return (
    <MetaEl>
      {before}
      <ProposalState e={e} />
      {task && !row && (
        <>
          {rank(task)}
          {home(task)}
          {facet(task)}
        </>
      )}
      {edges.map(([t, open, done]) =>
        (open > 0 || done > 0) && (
          <Deps
            key={t}
            mod={t}
            aria-label={tally(t, open, done)}
            data-tip={tally(t, open, done)}
          >
            <Icon name={depIcons[t]} size={12} />
            {done > 0 && <Done>{done}</Done>}
            {open > 0 && <span>{open}</span>}
          </Deps>
        )
      )}
      <Deadline e={e} />
      {e.blocked && row && (
        <Blocked data-tip={e.blocked.on ?? 'blocked on an external reason'}>
          blocked{e.blocked.on ? ` — ${e.blocked.on}` : ''}
        </Blocked>
      )}
      {e.blocked && !row && (
        <Blocked data-tip='blocked on an external reason'>
          <Icon name='circle-alert' />{' '}
          <Edit
            e={bundle(e)}
            comp='blocked'
            prop='on'
            editable
            name='blocked'
            show={(face) => <>blocked{face ? ` — ${face}` : ''}</>}
          />
        </Blocked>
      )}
      {e.snoozed && (
        <Deps>
          snoozed until {pretty(String(e.snoozed.until))}
        </Deps>
      )}
      {e.resurfaced && !e.snoozed && <Deps mod='back'>back from snooze</Deps>}
      {replacedBy.map((d) => (
        <Superseded
          key={d.parent}
          data-tip='superseded — a newer entity replaced this'
        >
          <Icon name='history' /> superseded by{' '}
          <Entity eid={d.parent} view='Inline' />
        </Superseded>
      ))}
      {talk > 0 && (
        <Talk
          aria-label={`${talk} ${talk == 1 ? 'comment' : 'comments'}`}
          data-tip={`${talk} ${talk == 1 ? 'comment' : 'comments'}`}
        >
          <Icon name='message-circle' size={12} />
          {talk}
        </Talk>
      )}
      {!row && task && plate(task)}
      {!row && e.claim && <ClaimLine session={e.claim.session} />}
      {!row && <Stamp e={e} by={(comp) => <By e={e} comp={comp} />} />}
      {chip && <Id e={e} />}
      {children}
    </MetaEl>
  )
}

// Comments already speaks eid — a thin adapter gives it the section
// signature so it registers like the rest.
export let Talkback = ({ e }: { e: Ent }) => <Comments eid={e.eid} />

// ---- the one generic Full view: stack the sections ----

// The section stack, walked by both faces — change the order here,
// every doc-carrying entity follows.
let stack = [
  'Acceptance',
  'Dependencies',
  'Relate',
  'Boards',
  'Tasks',
  'Runs',
  'Similar',
  'Comments',
]

// A document's title on its Full page (`Full.Title`): its inline markdown,
// typed over in place on a double-click.
export let FullTitle = ({ e }: { e: Ent }) => <TitleEdit eid={e.eid} />

// The root Full face is the DOCUMENT: a real h1 owns the title at the
// column's measure — it wraps, never truncates — with the pip riding its
// first line and the meta chips in a quiet row beneath (id included; the
// App bar's compact title stays hidden until this h1 scrolls away — the
// view-timeline in styles.css). Its title and its body are the entity's own
// `Full.Title` and `Full.Body`: a document's typed over where they stand, and
// a kind's own wherever it registers one (a persona's body, its documents). A
// page that draws its own chat beside Full asks for none (`chat`).
export let Show = (
  { e, talkback = true, chat = talkback }: {
    e: Ent
    talkback?: boolean
    chat?: boolean
  },
) => (
  <Frame>
    <Main>
      <Heading>
        {e.task && <Pip e={e} />}
        <Title>
          <Entity eid={e.eid} view='Full.Title' />
        </Title>
      </Heading>
      <Entity eid={e.eid} view='Meta' chip />
      <Snoozing e={e} />
      <Entity eid={e.eid} view='Mail' />
      <Entity eid={e.eid} view='Failed' />
      <Decision e={e} />
      <Keys e={e} />
      <Entity eid={e.eid} view='Full.Body' />
      {stack.filter((v) => talkback || v != 'Comments').map((v) => (
        <Entity key={v} eid={e.eid} view={v} />
      ))}
    </Main>
    {chat && <Chat e={e} />}
  </Frame>
)

// The card face (Card.Full): the titlebar is the head — the meta line
// stands in.
export let CardFull = ({ e }: { e: Ent }) => (
  <>
    <Entity eid={e.eid} view='Meta' />
    <Snoozing e={e} />
    <Entity eid={e.eid} view='Mail' />
    <Entity eid={e.eid} view='Failed' />
    <Decision e={e} />
    <Keys e={e} />
    <Entity eid={e.eid} view='Full.Body' mod='bare' />
    {stack.map((v) => <Entity key={v} eid={e.eid} view={v} />)}
  </>
)

export { Relate }
