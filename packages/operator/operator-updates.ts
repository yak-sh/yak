import type { Eid, Entity, Was } from '@yaks/graph/bundle'
/**
 * A person's Updates from a space's Operator: @yaks/inbox read in the
 * Operator's store for them standing in the space (`readInbox`'s scope), in
 * its lanes Needs you and Updates. Their chats are the chat app's.
 *
 * They hold only what was written for them: what the Operator or the
 * platform tells them, a @yaks/notify `notification{to, about}` with its
 * subject and words in `doc{title, body}`, for whoever `to` names: the
 * person, or the space for everyone in it (`notification`), a task someone
 * else assigned them among it (@yaks/session `notices`); and what the
 * Operator asks them, a @yaks/task decision assigned to them (operator-runtime.ts
 * gives every session `decision_new`). How a task stands and what a run
 * reported stay in the chat it was done in, which each Update links to: the
 * conversation it came from, its `created.via`. An answer continues that
 * conversation. Words about an update go to the Operator on the `update`
 * channel (operator-framings.ts `framings`). A notice they
 * dismiss is archived (@yaks/inbox), and comes back when something happens
 * on it.
 *
 * @module
 */
import { cameThrough } from './operator-working.ts'
import { type Built, line, sub } from '@yaks/query'
import { and, eq, every, list, or, present, stringify } from '@yaks/query/core'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { derivedEid, minted } from '@yaks/graph/identity'
import { readInbox } from '@yaks/inbox/read'
import type { Thread } from '@yaks/inbox'
import { markAttention } from '@yaks/notify/attention'
import { isMade } from './operator-docs.ts'
import { type Choice, showing, shown as shownBy } from '@yaks/task'
import {
  type Place,
  type Shown,
  type UpdateFilter,
  updateSearch,
} from '@yaks/dashboard/update-rows'
import { SHOWN } from '@yaks/dashboard/update-rows'
import type { Update } from '@yaks/dashboard/offer-rows'

export type { Place, Shown, Update }
import { refuse } from '@yaks/tools/arguments'
import { type Approval, SETTLED } from './operator-approval-card.ts'
import { entryStatus, topOf } from '@yaks/session'
import type { OperatorStore } from './operator-store.ts'
import { integrationNamed } from '@yaks/session/conversation-data'
import type { Ask } from './operator-attachments.ts'
import { rootAt } from './operator-root.ts'
import { replyPreview } from './operator-replies.ts'
import { ASKED, askedOf } from './operator-arrival.ts'
import { type UpdateCounts } from '@yaks/dashboard/offer-rows'
import { type Telling } from '@yaks/platform/directory-types'

type Store = Pick<OperatorStore, 'g' | 'vocab' | 'marks'>
let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

/** The lanes a person's Updates show: what needs them, then what happened. */
export let LANES = ['Needs you', 'Updates']

/** A notification's row. A broadcast to its space stays in Updates. */
export let notification = (
  { to, words, subject, about, by, via, from, replies, id }: Telling,
  space?: string,
): Bundle => ({
  entity: {
    eid: id ? derivedEid('operator-told|' + id) : crypto.randomUUID(),
  },
  notification: {
    to,
    ...about ? { about } : {},
    ...from ? { from } : {},
    ...space && to == space ? { quiet: true } : {},
  },
  doc: subject ? { title: subject, body: words } : { body: words },
  ...replies ? { reply: { to: replies } } : {},
  ...by || via
    ? { $actor: { ...by ? { by } : {}, ...via ? { via } : {} } }
    : {},
})

let wordsOf = (row: Bundle | undefined) => {
  let decision = comp(row, 'decision')
  let doc = comp(row, 'doc')
  return {
    words: String(decision ? decision.question : doc?.body ?? ''),
    ...!decision && doc?.title ? { subject: String(doc.title) } : {},
  }
}

// The doc an update points to, where the Operator made it off the chat
// (@yaks/operator/operator-docs), among what `abouts` holds.
let madeFor = (
  row: Bundle | undefined,
  abouts: Map<string, Bundle>,
): Update['doc'] => {
  let about = abouts.get(String(comp(row, 'notification')?.about))
  let doc = about && isMade(about) ? comp(about, 'doc') : undefined
  return doc
    ? { title: String(doc.title ?? ''), body: String(doc.body ?? '') }
    : undefined
}

let updateOf = (
  t: Thread,
  row: Bundle | undefined,
  shown: Shown[] = [],
  from?: Place,
  doc?: Update['doc'],
  about?: Bundle,
  rank?: number,
  quote?: string,
  names?: string,
): Update => {
  let decision = comp(row, 'decision')
  let note = comp(row, 'notification')
  let aboutKind: Update['aboutKind'] = about?.decision
    ? 'decision'
    : about?.task
    ? 'task'
    : about?.memory
    ? 'memory'
    : undefined
  return {
    eid: t.eid,
    ...rank != null ? { rank } : {},
    needs: t.lane == 'Needs you',
    at: t.at,
    unread: t.unread,
    dismissed: t.archived,
    ...t.snoozed ? { snoozed: t.snoozed } : {},
    ...t.resurfaced ? { resurfaced: true } : {},
    ...wordsOf(row),
    ...quote ? { quote } : {},
    ...names ? { names } : {},
    ...note?.about ? { about: String(note.about) } : {},
    ...aboutKind ? { aboutKind } : {},
    ...doc ? { doc } : {},
    ...from ? { from } : {},
    ...decision
      ? {
        choices: decision.choices as Choice[],
        ...decision.recommended
          ? { recommended: String(decision.recommended) }
          : {},
        ...shown.length ? { shown } : {},
      }
      : {},
  }
}

// The connection or integration each approval among `rows` acts on, by the
// row asking it: the approval's own, or the decision asking somebody else.
let actsOn = async (store: Store, rows: (Bundle | undefined)[]) => {
  let asks = rows.flatMap((b) => {
    let of = b?.operator_approval
      ? b.entity.eid
      : comp(b, 'approval_ask')?.approval
    return b && of ? [[b.entity.eid, String(of)] as const] : []
  })
  let held = new Map(
    (asks.length
      ? await store.g.get([...new Set(asks.map(([, of]) => of))])
      : [])
      .map((b) => [b.entity.eid, b.operator_approval as Approval | undefined]),
  )
  return new Map(
    asks.map(([eid, of]) => [eid, integrationNamed(held.get(of)?.args)]),
  )
}

/** What each decision's choices show (@yaks/task `showing`): the `shows`
 * edges from it, and the entities they reach, as the page draws them. */
export let shownOf = async (
  store: Store,
  rows: (Bundle | undefined)[],
): Promise<Map<string, Shown[]>> => {
  let asks = rows.filter((b): b is Bundle => !!b?.decision)
  let edges = await Promise.all(
    asks.map((b) => store.g.read(line`${sub(showing(b.entity.eid))}&*`)),
  )
  let eids = [...new Set(edges.flat().map((b) => String(comp(b, 'edge')!.to)))]
  let held = new Map(
    (eids.length ? await store.g.get(eids) : []).map((
      b,
    ) => [b.entity.eid, b]),
  )
  return new Map(asks.map((b, i) => [
    b.entity.eid,
    [...shownBy(edges[i])].flatMap(([choice, to]) =>
      to.map((eid): Shown => {
        let e = held.get(eid)
        let artifact = comp(e, 'artifact')
        let doc = comp(e, 'doc')
        return {
          choice,
          eid,
          ...artifact
            ? {
              artifact: {
                address: String(artifact.address ?? eid),
                media_type: String(artifact.media_type ?? ''),
              },
            }
            : {},
          ...doc
            ? {
              doc: {
                title: String(doc.title ?? ''),
                body: String(doc.body ?? ''),
              },
            }
            : {},
        }
      })
    ),
  ]))
}

// What its Updates show: what it asks them and what it tells them, and
// nothing else; how a task stands is the chat's. Their chats land in
// Replies, which is the chat app's, so they are never read here.
let WITHIN = ['decision', 'notification']
let MOST = SHOWN

// Their threads in Updates, the dismissed among them where `all`.
let threadsOf = async (
  store: Store,
  person: string,
  space: string,
  all = false,
  targets?: string[],
) =>
  (await readInbox(
    store.g,
    store.vocab,
    person,
    { within: WITHIN, all, targets },
    space,
  ))
    .filter((t) =>
      LANES.includes(t.lane) &&
      !!(t.row.comps.notification || t.row.comps.decision)
    )

/** The channels whose run's last words were once written into the person's
 * Updates as they stood, as notice `operator-told|<request>`: a run's report
 * for the chat, which their Updates leave out, as they leave out a scheduled
 * run's outcome, once written about its occurrence. A run now writes what it
 * means them to read itself (operator-alerting.ts `notificationSend`). */
let REPORTED = ['error', 'wake', 'subscription', 'escalated', 'fixed']

// How long before its report a run's request can have been made (ms).
let RAN = 24 * 60 * 60_000

// Whether each notice looked at was a run's report. Its request was made
// before it, so what was found holds, and each is looked for once.
let judged = new WeakMap<object, Map<string, boolean>>()

// Of `rows`, the notices that were a run's report (`REPORTED`), or a
// scheduled run's outcome (`abouts`, what each tells of). Only a notice with
// no subject and no conversation can be one, and the requests are read only
// for such notices not yet judged, over the days those were written.
let reportsOf = async (
  store: Store,
  rows: (Bundle | undefined)[],
  abouts: Map<string, Bundle>,
) => {
  let unsure = rows.filter((b): b is Bundle =>
    !!b?.notification && !comp(b, 'doc')?.title && !comp(b, 'created')?.via
  )
  let known = judged.get(store.g) ?? new Map<string, boolean>()
  judged.set(store.g, known)
  let unknown = unsure.filter((b) => !known.has(b.entity.eid))
  if (unknown.length) {
    let ats = unknown.map((b) => String(comp(b, 'created')?.at ?? '')).sort()
    let since = new Date(Date.parse(ats[0]) - RAN).toISOString()
    let until = ats.at(-1)!
    let requests = await store.g.read(
      line`.operator_request.channel=${REPORTED} .created.at>=${since} .created.at<=${until}&.fields=entity.eid`,
    )
    let told = new Set(
      requests.map((r) => derivedEid('operator-told|' + r.entity.eid)),
    )
    for (let { entity: { eid } } of unknown) known.set(eid, told.has(eid))
  }
  return new Set(
    unsure.filter((b) =>
      known.get(b.entity.eid) ||
      !!abouts.get(String(comp(b, 'notification')?.about))?.occurrence
    ).map((b) => b.entity.eid),
  )
}

// What each of `rows` tells of, by eid.
let aboutsOf = async (store: Store, rows: (Bundle | undefined)[]) => {
  let abouts = [
    ...new Set(
      rows.map((b) => String(comp(b, 'notification')?.about ?? ''))
        .filter(Boolean),
    ),
  ]
  let held = abouts.length ? await store.g.get(abouts) : []
  return new Map(held.flatMap((b) => b ? [[b.entity.eid, b]] : []))
}

/** An entry's place: its session and seq, standing for the call it answers
 * where it is a result, which the chat draws as that call's line. */
export let placed = async (
  store: Store,
  b: Bundle | undefined,
): Promise<{ chat: string; entry: string; seq: number } | undefined> => {
  let call = comp(b, 'result')?.call
  if (call) [b] = await store.g.get([String(call)], ['entry'])
  let entry = comp(b, 'entry')
  return entry
    ? {
      chat: String(entry.session),
      entry: b!.entity.eid,
      seq: Number(entry.seq),
    }
    : undefined
}

let PLACE_FIELDS = ['entry.session', 'entry.seq', 'created.at', 'result.call']

// The newest entry of `session` at or before `seq`, by its (session, seq)
// index, one row read.
let before = async (store: Store, session: string, seq: number) =>
  (await store.g.read(
    line`.entry.session=${session}&.entry.seq<=${seq}&.order=-entry.seq&.limit=1&.fields=${PLACE_FIELDS}`,
  ))[0] as Bundle | undefined

/** The entry written last at or before `at`, given `newest(seq)`, a
 * conversation's newest entry at or before `seq`: a search by seq, whose
 * order is its entries' time, so a long conversation costs a few dozen
 * one-row reads rather than reading it through. Its seqs may skip, so a probe
 * at `mid` can answer an entry well below it; each probe still narrows the
 * search past `mid` or below the entry it found. */
export let entryAt = async (
  newest: (seq: number) => Promise<Bundle | undefined>,
  at: string,
): Promise<Bundle | undefined> => {
  let last = await newest(Number.MAX_SAFE_INTEGER)
  let when = (b?: Bundle) => String(comp(b, 'created')?.at ?? '')
  let seq = (b: Bundle) => Number(comp(b, 'entry')!.seq)
  if (!last || when(last) <= at) return last
  let [lo, hi] = [0, seq(last)]
  let found: Bundle | undefined
  while (lo <= hi) {
    let mid = Math.floor((lo + hi) / 2)
    let b = await newest(mid)
    if (b && when(b) <= at) found = b
    // None after `b` up to `mid`, so either way the answer is not in
    // (seq(b), mid]: early enough, it is `b` or past `mid`; too late, it is
    // below `b`.
    if (!b || when(b) <= at) lo = mid + 1
    else hi = seq(b) - 1
  }
  return found
}

// Where each of `rows` came from: the entry a notice was written from, else
// the entry written last before it in the run that wrote it, else the work
// it tells of where that is a session or a task, else the entry written
// beside it in the person's own conversation (`root`) where one was, as an
// app's word is. None opens their own conversation.
let placesOf = async (
  store: Store,
  rows: (Bundle | undefined)[],
  abouts: Map<string, Bundle>,
  root: string,
): Promise<(Place | undefined)[]> => {
  let fromOf = (b: Bundle | undefined) =>
    String(comp(b, 'notification')?.from ?? '')
  let viaOf = (b: Bundle | undefined) => String(comp(b, 'created')?.via ?? '')
  let atOf = (b: Bundle | undefined) => String(comp(b, 'created')?.at ?? '')
  // Repair sessions keep the error and the Operator's investigation. A
  // request for help opens the person's own chat instead, including notices
  // written before repair sessions became private.
  let sources = [
    ...new Set(rows.flatMap((b) => [fromOf(b), viaOf(b)]).filter(Boolean)),
  ]
  let bySource = new Map(
    (await store.g.get(sources, [
      'entry',
      'result',
      'session_authority',
      'operator_session',
    ]))
      .filter(Boolean).map((b) => [b.entity.eid, b]),
  )
  let beside = (b: Bundle | undefined) => {
    let about = abouts.get(String(comp(b, 'notification')?.about))
    return about?.session || about?.task ? about : undefined
  }
  // An old notice with no run only links to an entry written in the same
  // transaction. Seek all its exact timestamps through created.at at once.
  let times = [
    ...new Set(
      rows.flatMap((b) => viaOf(b) || beside(b) ? [] : [atOf(b)]).filter(
        Boolean,
      ),
    ),
  ]
  let byTime = new Map<string, Bundle>()
  if (times.length) {
    let entries = await store.g.read(
      line`.created.at=${times}&.entry&.fields=${PLACE_FIELDS}`,
    )
    for (let row of entries) {
      let entry = comp(row, 'entry')
      if (entry?.session != root) continue
      let at = atOf(row)
      if (
        Number(entry.seq) >
          Number(comp(byTime.get(at), 'entry')?.seq ?? -Infinity)
      ) {
        byTime.set(at, row)
      }
    }
  }
  return Promise.all(rows.map(async (b) => {
    let via = viaOf(b), at = atOf(b)
    if (cameThrough(bySource.get(via)) == 'error') return
    let source = await placed(store, bySource.get(fromOf(b)))
    if (source) return source
    if (via) {
      let found = await entryAt((seq) => before(store, via, seq), at)
      // An outside agent's writes come through no conversation here, so a
      // notice of its own opens the work it tells of.
      return await placed(store, found) ??
        { chat: beside(b)?.entity.eid ?? via }
    }
    let about = beside(b)
    if (about) return { chat: about.entity.eid }
    return await placed(store, byTime.get(at))
  }))
}

let uniqueIds = (values: unknown[]) => [
  ...new Set(values.filter((id): id is string => typeof id == 'string')),
]

// Only quote the viewer's own words. The request preserves what they wrote,
// without model context. A decision request can contain an internal report,
// so quote the choice they actually made instead.
let quotesOf = async (
  store: Store,
  rows: (Bundle | undefined)[],
  person: string,
  space: string,
) => {
  let targets = rows.map((b) => comp(b, 'reply')?.to)
  let originals = uniqueIds(targets)
  if (!originals.length) return []
  let inputs = new Map(
    (await store.g.get(originals, ['intake', 'archived'])).filter((b) =>
      !b.archived
    ).map((b) => [b.entity.eid, comp(b, 'intake')?.item]),
  )
  let requests = uniqueIds([...inputs.values()])
  if (!requests.length) return []
  let items = await store.g.get(requests, [
    ...ASKED,
    'doc',
    'decided',
  ])
  let held = items.flatMap(
    (b) => {
      let asked = askedOf(b)
      return asked?.person == person && (asked.space ?? space) == space
        ? [{ b, asked }]
        : []
    },
  )
  let decisions = uniqueIds(
    held.map(({ asked }) =>
      asked.channel == 'decision' ? asked.about : undefined
    ),
  )
  let choices = new Map(
    (decisions.length ? await store.g.get(decisions, ['decided']) : [])
      .flatMap((b) => {
        let decided = comp(b, 'decided')
        return decided?.by == person
          ? [[b.entity.eid, decided.choice] as const]
          : []
      }),
  )
  let previews = new Map(held.map(({ b, asked }) => {
    let text = asked.channel == 'decision'
      ? choices.get(String(asked.about))
      : comp(b, 'doc')?.body
    return [b.entity.eid, typeof text == 'string' ? replyPreview(text) : '']
  }))
  // Words given for an answered decision name the decision itself.
  for (let b of items) {
    let decided = comp(b, 'decided')
    if (decided?.by == person && typeof decided.choice == 'string') {
      previews.set(b.entity.eid, replyPreview(decided.choice))
    }
  }
  return targets.map((id) => previews.get(String(inputs.get(String(id)))))
}

/** A person's Updates in a space, newest first with what needs them ahead,
 * at most `most` of them, and how many wait on them: what needs them, and
 * what they have not read. A history read applies its filter before
 * selecting any cards to draw. */
export let updatesOf = async (
  store: Store,
  person: string,
  space: string,
  most = MOST,
  filter: UpdateFilter = {},
): Promise<{ updates: Update[]; waiting: number }> => {
  let { kept, abouts } = filter.archived && !filter.q
    ? await archiveOf(store, person, space, most)
    : await keptOf(store, person, space, filter)
  let shown = kept.slice(0, most)
  let held = shown.map((s) => s.row)
  let [shows, acts, quotes, places] = await Promise.all([
    shownOf(store, held),
    actsOn(store, held),
    quotesOf(store, held, person, space),
    rootAt(store, space, person).then((root) =>
      placesOf(store, held, abouts, root)
    ),
  ])
  return {
    updates: shown.map(({ t, row, rank }, i) =>
      updateOf(
        t,
        row,
        shows.get(t.eid),
        places[i],
        madeFor(row, abouts),
        abouts.get(String(comp(row, 'notification')?.about)),
        rank,
        quotes[i],
        acts.get(t.eid),
      )
    ),
    waiting: waitingIn(kept),
  }
}

// When approvals stopped lapsing: a row whose `expires` passed before
// this had lapsed unanswered, and asks nothing now.
let LAPSING = '2026-12-05T04:02:41Z'

/** Why approval `a`, which nobody answered, is settled though nothing
 * marked it (`SETTLED`), if it is: it lapsed while approvals did, or the
 * run that asked it, a run of its own (a helper's, not the conversation it
 * works for), stopped or failed first. A run that finished after asking
 * waits on the person, as it asked. */
export let settledBy = async (
  g: Graph,
  a: Approval,
): Promise<string | undefined> =>
  a.expires && a.expires < LAPSING
    ? SETTLED.lapsed
    : await topOf(g, a.session) != a.session &&
        ['stopped', 'failed'].includes(await entryStatus(g, a.session))
    ? SETTLED.ended
    : undefined

// Of `rows`, the approvals, and the decisions asking others about one, that
// nobody answered and that are settled though nothing marked them: lapsed
// while approvals did, or their run stopped first
// (./operator-approval-card.ts `settledBy`). They ask nothing now, and a press marks them for good.
let endedOf = async (store: Store, rows: (Bundle | undefined)[]) => {
  let asked = rows.filter((b): b is Bundle =>
    !!b && !b.decided && !b.cancelled &&
    !!(b.operator_approval || b.approval_ask)
  )
  if (!asked.length) return new Set<string>()
  let of = (b: Bundle) =>
    String(comp(b, 'approval_ask')?.approval ?? b.entity.eid)
  let approvals = new Map(
    (await store.g.get([...new Set(asked.map(of))])).map((b) => [
      b.entity.eid,
      b,
    ]),
  )
  let ended = await Promise.all(asked.map(async (b) => {
    let a = approvals.get(of(b))
    return !!a?.operator_approval && !a.verified && !a.declined &&
      !!await settledBy(store.g, a.operator_approval as Approval)
  }))
  return new Set(asked.filter((_, i) => ended[i]).map((b) => b.entity.eid))
}

// The person's Updates as their page lists them, newest first with what
// needs them ahead, and what each tells of. Reports and settled approvals
// stay out of Updates, including the archive and search.
let keptOf = async (
  store: Store,
  person: string,
  space: string,
  { archived = false, snoozed = false, q }: UpdateFilter,
) => {
  // What is snoozed is found by its marks, not by reading every thread.
  let targets = snoozed && !q ? await snoozedOf(store, person) : undefined
  if (targets && !targets.length) return await keptThreads(store, [])
  let all = archived || snoozed || !!q
  let threads = (await threadsOf(store, person, space, all, targets))
    .filter((t) =>
      q || (snoozed ? !!t.snoozed : t.archived == archived && !t.snoozed)
    )
  return await keptThreads(store, threads, q)
}

let snoozedOf = async (store: Store, person: string) => {
  // A store with no @yaks/wake holds nothing snoozed.
  if (!store.vocab.comp('snoozed')) return []
  let [mine, roots] = await Promise.all([
    store.g.read(
      line`.subscription.actor=${person}&.snoozed&.fields=subscription.target`,
    ),
    store.g.read(line`(.notification|.decision)&.snoozed&.fields=entity.eid`),
  ])
  return [
    ...new Set([
      ...mine.map((b) => String(comp(b, 'subscription')!.target)),
      ...roots.map((b) => b.entity.eid),
    ]),
  ]
}

let keptThreads = async (store: Store, threads: Thread[], q?: string) => {
  let rows = await store.g.get(threads.map((t) => t.eid))
  let abouts = await aboutsOf(store, rows)
  // A search reads the doc an update points to as well as its own words.
  let search = q ? updateSearch(q) : undefined
  let matching = threads.flatMap((t, i) => {
    let row = rows[i]
    let rank = search?.({ ...wordsOf(row), doc: madeFor(row, abouts) })
    return rank == 3 ? [] : [{ t, row, rank }]
  })
  let held = matching.map(({ row }) => row)
  let [reports, ended] = await Promise.all([
    reportsOf(store, held, abouts),
    endedOf(store, held),
  ])
  let kept = matching.filter(({ t }) =>
    !reports.has(t.eid) && !ended.has(t.eid)
  )
  kept.sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0) || updateOrder(a, b))
  return { kept, abouts }
}

let updateOrder = ({ t: a }: { t: Thread }, { t: b }: { t: Thread }) =>
  +(b.lane == 'Needs you') - +(a.lane == 'Needs you') ||
  b.at.localeCompare(a.at) || +b.blocking - +a.blocking ||
  a.eid.localeCompare(b.eid)

// The activity of a personally archived thread cannot be later than the
// timestamp of its mark. Read those marks newest first and stop once an
// older mark could not add a card. Undated marks, root-marked notifications,
// and threads that could rank in Needs you go through the same inbox policy
// first, since their rank cannot be bounded by the ordinary marks' times.
let archiveOf = async (
  store: Store,
  person: string,
  space: string,
  most: number,
) => {
  type Kept = Awaited<ReturnType<typeof keptThreads>>['kept']
  let kept: Kept = []
  let abouts = new Map<string, Bundle>()
  let seen = new Set<string>()
  let take = async (page: Bundle[]) => {
    let targets = page.flatMap((b) => {
      let eid = String(comp(b, 'subscription')?.target ?? b.entity.eid)
      if (seen.has(eid)) return []
      seen.add(eid)
      return [eid]
    })
    if (!targets.length) return
    let threads = (await threadsOf(store, person, space, true, targets))
      .filter((t) => t.archived && !t.snoozed)
    let next = await keptThreads(store, threads)
    kept = [...kept, ...next.kept].sort(updateOrder).slice(0, most)
    let prior = abouts
    abouts = new Map(kept.flatMap(({ row }) => {
      let eid = String(comp(row, 'notification')?.about ?? '')
      let about = next.abouts.get(eid) ?? prior.get(eid)
      return about ? [[eid, about]] : []
    }))
  }
  let pages = async function* (query: Built, floor?: () => Built) {
    let after = line``
    while (true) {
      let page = await store.g.read(
        line`${sub(query)}${sub(floor?.() ?? line``)}${
          sub(after)
        }&.order=-archived.at&.limit=${SHOWN}&.fields=subscription.target,archived.at`,
      )
      if (!page.length) return
      yield page
      if (page.length < SHOWN) return
      after = line`&.after=${page.at(-1)!.entity.eid}`
    }
  }
  if (most <= 0) return { kept, abouts }
  let marks =
    line`.subscription.actor=${person}&.archived&(.subscription.target.notification|.subscription.target.decision)`
  let knock = store.vocab.assoc('knocks_target')
    ? line`|.subscription.target.knocks_target`
    : line``
  let canNeed =
    line`!subscription.target.archived&!subscription.target.completed&!subscription.target.cancelled&!subscription.target.decided&(.subscription.target.task|.subscription.target.decision${
      sub(knock)
    })`
  for await (
    let page of pages(
      line`(.notification&.archived)|(${sub(marks)}&(!archived.at|(${
        sub(canNeed)
      })))`,
    )
  ) await take(page)
  for await (
    let page of pages(
      line`${sub(marks)}&.archived.at`,
      () => {
        let last = kept.at(-1)?.t
        return last?.at && kept.length == most
          ? line`&.archived.at>=${last.at}`
          : line``
      },
    )
  ) {
    await take(page)
    let last = kept.at(-1)?.t
    if (
      last && kept.length == most &&
      (last.lane == 'Needs you' ||
        String(comp(page.at(-1), 'archived')?.at) < last.at)
    ) break
  }
  return { kept, abouts }
}

// How many wait on the person: what needs them, and what they have not read.
// The one count every badge of their Updates says.
let waitingIn = (kept: { t: Thread }[]) =>
  kept.filter(({ t }) =>
    !t.archived && !t.snoozed && (t.unread || t.lane == 'Needs you')
  ).length

/** The updates counted by the installed icon, and the newest unread alert
 * that a Safari dismissal can re-show. */
export let alertUpdatesOf = async (
  store: Store,
  person: string,
  space: string,
): Promise<{ updates: { needs: boolean }[]; next: Bundle }> => {
  let { kept } = await keptOf(store, person, space, {})
  let waiting = kept.filter(({ t, row }) =>
    t.unread && !!row?.delivered &&
    (comp(row, 'delivered')?.channel ?? 'push') == 'push' &&
    (row.decision
      ? t.lane == 'Needs you' && comp(row, 'filed')?.assignee == person
      : comp(row, 'notification')?.to == person)
  ).toSorted((a, b) => b.t.at.localeCompare(a.t.at))
  return {
    updates: kept.slice(0, 50).map(({ t }) => ({
      needs: t.lane == 'Needs you',
    })),
    next: waiting[0]?.row,
  }
}

// What a commit writes that is an Update, someone's attention to one, or
// what settles an approval.
let TELLS = [
  ...WITHIN,
  'subscription',
  'opened',
  'archived',
  'snoozed',
  'resurfaced',
  'operator_approval',
  'approval_ask',
  'verified',
  'declined',
  'shows',
  'stop',
  'failed',
]
// What an Update is drawn from, on its own row or on what it tells of or
// shows: written on nearly every entity, so the entity says whether it counts.
let DRAWN = [
  'doc',
  'filed',
  'decided',
  'completed',
  'cancelled',
  'blocked',
  'broken',
  'resolved',
  'regressed',
  'exit',
  'task',
  'memory',
  'output',
  'occurrence',
  'artifact',
]
// What is said on a thread, by the component naming it as its `target`.
let SAID = ['comment', 'mail', 'knock', 'commit']

/** Whether a commit may move anyone's Updates: it writes one or a mark on
 * one, says something on one, or changes what one tells of or shows. A
 * conversation's own lines, helpers, topics and settings move none. */
export let movesUpdates = async (
  { g }: Pick<Store, 'g'>,
  bundles: Bundle[],
): Promise<boolean> => {
  // A row deleted by another's deletion comes bare, its tombstone alone,
  // saying nothing of what it was.
  let bare = (b: Bundle) =>
    ('$delete' in b || 'tombstone' in b) &&
    Object.keys(b).every((k) =>
      k == 'entity' || k == 'tombstone' || k[0] == '$'
    )
  if (
    bundles.some((b) => TELLS.some((name) => name in b) || bare(b))
  ) return true
  let drawn = uniqueIds(
    bundles.filter((b) => DRAWN.some((name) => name in b))
      .map((b) => b.entity.eid),
  )
  let said = bundles.flatMap((b) => SAID.map((name) => comp(b, name)?.target))
  let roots = uniqueIds([...drawn, ...said])
  if (!roots.length) return false
  let held = await g.get(roots, WITHIN)
  if (held.some((b) => b && WITHIN.some((name) => b[name]))) return true
  if (!drawn.length) return false
  let used = await Promise.all([
    g.read(
      line`.notification.about=${drawn}&.limit=1&.fields=entity.eid`,
    ),
    g.read(line`.edge.to=${drawn}&.shows&.limit=1&.fields=entity.eid`),
  ])
  return used.some((rows) => rows.length > 0)
}

/** How many of a person's Updates in a space wait on them, as `updatesOf`
 * counts them, without drawing any: the Operator switcher's badge. */
export let waitingOf = async (
  store: Store,
  person: string,
  space: string,
): Promise<number> => waitingIn((await keptOf(store, person, space, {})).kept)

/** One of the person's Updates, dismissed or not, or a refusal: nobody acts
 * on another's. */
export let theirs = async (
  store: Store,
  person: string,
  space: string,
  eid: string,
): Promise<Thread> => {
  let [found] = await threadsOf(store, person, space, true, [eid])
  if (!found) throw refuse('missing', 'That is not in your Updates.')
  return found
}

/** The rows marking `eid` opened by `person`, written as theirs. */
export let opening = async (
  store: Store,
  person: string,
  eid: string,
): Promise<
  {
    $actor: { by: string }
    entity: Entity
    $delete?: boolean
    $prune?: boolean
    $restore?: string
    $partial?: boolean
    $was?: Was
    $at?: string
    $alias?: Eid
    $quiet?: boolean
  }[]
> =>
  (await markAttention(store.g, person, eid, 'opened'))
    .map((b) => ({ ...b, $actor: { by: person } }))

let acknowledge = async (store: Store, person: string, seen: string[]) => {
  if (seen.length) {
    await store.g.apply(
      (await Promise.all(seen.map((eid) => opening(store, person, eid))))
        .flat(),
    )
  }
}

/** The Operator page's badge counts. Only unread notices need their chat
 * resolved when a person opens one, so the chat can mark those notices read. */
export let updateCounts = async (
  store: Store,
  person: string,
  space: string,
  root: string,
  chat?: string,
): Promise<UpdateCounts> => {
  let { kept, abouts } = await keptOf(store, person, space, {})
  let shown = kept.slice(0, MOST)
  let waiting = waitingIn(kept)
  let needs = shown.filter(({ t }) => t.lane == 'Needs you').length
  if (!chat) return { waiting, needs }
  let unread = shown.filter(({ t }) => t.unread && t.lane != 'Needs you')
  let places = await placesOf(store, unread.map(({ row }) => row), abouts, root)
  let seen = unread.flatMap(({ t }, i) =>
    places[i]?.chat == chat ? [t.eid] : []
  )
  await acknowledge(store, person, seen)
  return { waiting: waiting - seen.length, needs }
}

/** A person's Updates once they opened the conversation `chat`: what came
 * from it is read now, since they are reading it there, and counts no more. */
export let openedIn = async (
  store: Store,
  person: string,
  read: { updates: Update[]; waiting: number },
  chat: string,
): Promise<{ updates: Update[]; waiting: number }> => {
  let seen = read.updates.filter((u) =>
    u.unread && !u.needs && u.from?.chat == chat
  )
  if (!seen.length) return read
  let now = new Set(seen.map((u) => u.eid))
  await acknowledge(store, person, [...now])
  return {
    updates: read.updates.map((u) =>
      now.has(u.eid) ? { ...u, unread: false } : u
    ),
    waiting: read.waiting - seen.length,
  }
}

/** Of `tags`, the rows told or put to `person` that they have read,
 * dismissed or answered, or that were withdrawn: what a notification of
 * them no longer needs to say. Asked of the store's `/query` as them; rows
 * that are not theirs are left out. */
export let handledIn = async (
  ask: Ask,
  person: string,
  tags: unknown[],
): Promise<string[]> => {
  let eids = tags.filter((t): t is string => typeof t == 'string' && minted(t))
    .slice(0, 50)
  if (!eids.length) return []
  let theirs = and(
    eq('entity.eid', list(...eids)),
    or(eq('notification.to', person), eq('filed.assignee', person)),
  )
  let [told, settled, attended] = await ask(
    [
      and(theirs, every()),
      and(
        theirs,
        or(present('decided'), present('cancelled'), present('completed')),
        every(),
      ),
      and(
        eq('subscription.actor', person),
        eq('subscription.target', list(...eids)),
        or(present('opened'), present('archived')),
        every(),
      ),
    ].map((c) => stringify(c)).join('; '),
  ) as Bundle[][]
  let done = new Set([
    ...settled.map((b) => b.entity.eid),
    ...attended.map((b) => comp(b, 'subscription')?.target),
  ])
  return told.map((b) => b.entity.eid).filter((eid) => done.has(eid))
}

/** A person's Updates in the space, as `filter` narrows them. */
export let filtered = (
  store: Store,
  person: string,
  space: string,
  { q, archived, snoozed }: UpdateFilter = {},
): ReturnType<typeof updatesOf> =>
  snoozed
    ? updatesOf(store, person, space, SHOWN, { snoozed })
    : updatesOf(store, person, space, q ? Infinity : SHOWN, {
      ...q ? { q } : {},
      ...archived ? { archived } : {},
    })

/** The file `eid` that their question `shown` shows, by its address in the
 * space. */
export let shownFile = async (
  store: Store,
  person: string,
  space: string,
  shown: string,
  eid: string,
): Promise<NonNullable<Shown['artifact']>> => {
  let found = await theirs(store, person, space, shown)
  let [row] = await store.g.get([found.eid])
  let file = (await shownOf(store, [row])).get(found.eid)
    ?.find((s) => s.eid == eid)?.artifact
  if (!file) throw refuse('missing', 'That question shows no such file.')
  return file
}
