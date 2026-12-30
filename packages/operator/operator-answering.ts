// How a turn's answer goes back: to each request it answers by the channel
// that request came by, to the conversation a fork left, and to the tracker
// where the turn could not finish. The host lends how a channel's reply is
// written and what a finished scheduled run does.
import type { Bundle, Comp } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { line } from '@yaks/query'
import {
  type Answer,
  answerEid,
  answerOf,
  children,
  forkAnswer,
  forkReceipt,
  inputOf,
  seqOf,
  textOf,
} from '@yaks/session'
import { passes } from '@yaks/session/turn'
import { filed } from '@yaks/workerd/defects'
import type { Directory } from '@yaks/directory/directory'
import type { Space } from '@yaks/platform/directory-types'
import { routeOf, taskOf, workingOf } from './operator-acting.ts'
import { askedOf } from './operator-arrival.ts'
import { cameBy } from './operator-source.ts'
import { waits } from './operator-event.ts'
import { HANDOFF, handoffNote } from './operator-handoff.ts'
import { replyNotice } from './operator-replies.ts'
import { rootAt } from './operator-root.ts'
import type { OperatorStore } from './operator-store.ts'
import { UNTOLD } from './operator-trust.ts'

/** What the host lends for an answer to go back. */
export type Lent = {
  store: OperatorStore
  dir: () => Pick<Directory, 'at' | 'role'>
  /** the deployment's address, which a part said in words links into */
  home?: string
  /** an app's rows as a person reads them, which a part naming it lists */
  appRows?: import('./operator-part-text.ts').AppRows
  /** what replies are said as from, where a turn failed */
  naming: Parameters<typeof answerOf>[2]
  /** the channels whose own rows carry a reply */
  taking: ReadonlySet<string>
  /** the rows that answer `item` by its channel, for its effect to send */
  replyRows: (
    space: Space,
    channel: string,
    item: Bundle,
    reply: { eid: string; text: string },
  ) => Promise<Bundle[]>
  /** a scheduled run ended, with what it said or why it failed */
  finished: (row: Bundle, text: string, fault?: string) => Promise<void>
  /** a session moved */
  tell?: (session: string) => void
  /** a turn answered these words and requests */
  ended: (
    session: string,
    space: string | undefined,
    words: Bundle[],
    requests: Bundle[],
  ) => void
}

/** Writes a session's answer: once its turn ends, while newer words wait
 * (`carrying`), or as a fork's progress (`draft`). */
export type Answered = (
  session: string,
  carrying?: boolean,
  draft?: Bundle,
) => Promise<void>

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

// What a subject quotes of the words a turn answered: their first line, cut
// short at a word.
let SUBJECT = 80
let quoted = (words: string) => {
  let first = words.trim().split('\n')[0].trim()
  if (first.length <= SUBJECT) return first
  let cut = first.slice(0, SUBJECT)
  return cut.slice(
    0,
    cut.lastIndexOf(' ') > 40 ? cut.lastIndexOf(' ') : SUBJECT,
  )
    .trimEnd() + '…'
}

// The words among `words` whose answer is still to come though the turn that
// read them passed: a fork took them and answers them itself, or a helper
// started since has not reported to `session` by `mark`, and its report wakes
// the turn that answers.
let awaited = async (
  g: OperatorStore['g'],
  session: string,
  words: Bundle[],
  mark: Bundle,
): Promise<Set<string>> => {
  let at = (b: Bundle) => String(comp(b, 'created')?.at ?? '')
  // Only what was started since the words came, never all a long conversation
  // ever did.
  let since = words.map(at).toSorted()[0]
  let started = (await children(g, session, since || undefined)).filter((b) =>
    comp(b, 'spawned')?.quiet == null
  )
  if (!started.length) return new Set()
  let told = new Set(
    (await g.read(
      line`.entry.session=${session}&.delivery.child=${
        started.map((b) => b.entity.eid)
      }&.fields=delivery.child,entry.seq,notice`,
    )).filter((b) => b.notice || seqOf(b) <= seqOf(mark))
      .map((b) => String(comp(b, 'delivery')!.child)),
  )
  return new Set(
    words.filter((w) =>
      started.some((b) => {
        let request = comp(b, 'fork')?.request
        return request
          ? request == w.entity.eid
          : at(b) >= at(w) && !told.has(b.entity.eid)
      })
    ).map((w) => w.entity.eid),
  )
}

/** How answers go back from the Operator whose store is lent. */
export let answeringOf = ({
  store,
  dir,
  home,
  appRows,
  naming,
  taking,
  replyRows,
  finished,
  tell,
  ended,
}: Lent): Answered => {
  let { g } = store
  // A conversation's report names its space as whose stopped work it is
  // (`rerun`), and the conversation keeps the fault it was filed under, so
  // the bug's resolution takes it up again (operator-rerun.ts); a fork's
  // ends in the session that started it.
  let unfinished = async (session: string, fault: string, request: string) => {
    let space = (await workingOf(store, session))?.space
    let active = space ? await dir().at(space) : null
    if (space && (!active || active.trashed)) return false
    let rerun = !!space && request == 'operator conversation'
    let sent = filed(Error(`Operator could not finish: ${fault}`), {
      request,
      session,
      space: active?.slug ?? null,
      ...rerun ? { rerun: space } : {},
    })
    if (!rerun || !sent) return true
    let { faultOf } = await import('@yaks/tracker')
    await g.apply([{
      entity: { eid: session },
      stalled: { fault: faultOf(sent) },
    }], {
      trusted: true,
    })
    return true
  }
  // The session's answer, once its turn ends: an answer to each request the
  // turn answers, which its channel delivers (operator_deliver). The runner
  // keeps it on the conversation's task after this (@yaks/session `answered`).
  // A request's words, and a helper's result standing for the words that
  // started it, are answered on the channel they came by: a quick word when
  // the conversation forks, and the outcome when the fork comes back. A
  // helper's end is told to the session
  // that started it, not to the person.
  // `carrying`: a reply said while newer words wait, whose turn goes on to
  // them; only the words it answers hear from it now.
  let answered = async (session: string, carrying = false, draft?: Bundle) => {
    let [row] = await g.get([session], [
      'spawned',
      'fork',
      'occurrence',
      'stalled',
    ])
    if (carrying && row?.occurrence) return
    let direct = row?.fork ? await forkAnswer(g, row, draft) : undefined
    if (draft && !direct) return
    let reply: Answer = draft
      ? { text: textOf(draft), given: [draft], mark: draft }
      : await answerOf(g, session, naming, carrying)
    if (row?.occurrence) {
      await finished(row, reply.text, reply.fault)
      return
    }
    // A fork or helper that could not finish reaches the tracker as it ends;
    // what it ended with goes to the session that started it (M-37965).
    if (!direct && row?.spawned && comp(row, 'spawned')?.quiet == null) {
      if (reply.fault) await unfinished(session, reply.fault, 'operator fork')
      return
    }
    // One answer for each time it was given words: the turn ended again
    // (stopped, then a step in flight finishing) says it anew.
    let mark = direct?.mark ?? reply.mark
    if (!mark) return
    let task = await taskOf(store, session)
    let { space, person } = await workingOf(store, session) ?? {}
    let words = direct ? [direct.input] : reply.given
    let given = new Set(words.map((b) => b.entity.eid))
    let givenRequests = new Set(words.flatMap((b) => {
      let item = comp(b, 'intake')?.item
      return typeof item == 'string' ? [item] : []
    }))
    let items = await g.get([...givenRequests])
    let requests = direct ? items.filter((b) => askedOf(b)) : [
      ...items.filter((b) => b.operator_arrival),
      // Taken in before every item kept its arrival.
      ...(await g.read(
        line`.operator_request.session=${session} .fields=entity.eid,operator_request,created.at .order=created.at`,
      ))
        .filter((r) =>
          !items.some((b) =>
            b.operator_arrival && b.entity.eid == r.entity.eid
          ) &&
          (givenRequests.has(r.entity.eid) ||
            given.has(inputOf(r.entity.eid)))
        ),
    ]
    let text = direct?.mark.stop ? '(listening)' : reply.text
    // A handoff takes one report, its outcome: neither a fork's progress nor
    // a turn that passed while the work goes on is one.
    let handed = requests.filter((r) => askedOf(r)?.channel == HANDOFF)
    if (handed.length && (draft || passes(text) && !mark.stop)) {
      let later = draft ? undefined : await awaited(g, session, words, mark)
      let items = new Set(
        words.filter((b) => later?.has(b.entity.eid))
          .map((b) => comp(b, 'intake')?.item ?? b.entity.eid),
      )
      requests = requests.filter((r) =>
        !handed.includes(r) ||
        !!later && !items.has(r.entity.eid) &&
          !later.has(inputOf(r.entity.eid))
      )
    }
    let threaded = direct &&
      requests.some((r) => askedOf(r)?.threaded === true)
    if (direct?.earlier && !threaded && !passes(text) && text.trim()) {
      let about = quoted(textOf(direct.input))
      if (about) text = `On “${about}”\n\n${text}`
    }
    let receipt = direct && space
      ? await forkReceipt(
        g,
        session,
        direct,
        passes(text) ? '' : text,
        space,
        draft
          ? undefined
          : mark.stop
          ? 'stopped'
          : reply.fault
          ? 'failed'
          : 'settled',
      )
      : undefined
    if (receipt && direct && threaded && !passes(text) && text.trim()) {
      receipt.entry = {
        session: direct.parent,
        from:
          `your work in conversation ${session} on message ${direct.input.entity.eid}`,
      }
      Object.assign(
        receipt,
        await replyNotice(
          g,
          direct.parent,
          session,
          direct.input.entity.eid,
          !draft,
        ),
      )
    }
    // The turn answers each request, and says so once each way it was asked
    // by: two calls' turns, or two texts, answered together hear it once.
    let carriers = new Map<string, string>()
    let answers = requests.map((r) => {
      let eid = derivedEid(
        `operator-answer|${r.entity.eid}|${mark.entity.eid}`,
      )
      let route = routeOf(askedOf(r))
      let handoff = askedOf(r)?.channel == HANDOFF
      let carrier = handoff ? undefined : carriers.get(route)
      if (!carrier && !handoff) carriers.set(route, eid)
      return {
        entity: { eid },
        ...reply.broke && (handoff || askedOf(r)?.resume)
          ? { failed: { reason: reply.text } }
          : {},
        operator_answer: {
          request: r.entity.eid,
          text,
          ...task ? { task } : {},
          ...carrier ? { with: carrier } : {},
        },
      }
    })
    // Words a channel's door took in itself name the item they arrived as
    // (@yaks/session `intake`), and are answered in its package's words
    // (`Lent.replyRows`). A queued request from before its
    // channel moved is answered by `operator_deliver` above.
    // A turn that passed (@yaks/session/turn) sends nothing, and one that
    // answers several messages said in one room answers there once, to the
    // newest.
    let heard = passes(text) ? [] : words.flatMap((b) => {
      let item = comp(b, 'intake')?.item
      let channel = String(comp(b, 'channel')?.name ?? '')
      return item && taking.has(channel)
        ? [{ item: String(item), channel }]
        : []
    })
    let from = heard.length && space ? await dir().at(space) : undefined
    let heldAt = new Map(items.map((b) => [b.entity.eid, b]))
    let came = heard.map((h) => heldAt.get(h.item))
    let room = (i: number) =>
      `${heard[i].channel}|${comp(came[i], 'chat_message')?.room ?? i}`
    let newest = new Map(heard.map((_, i) => [room(i), i]))
    // What goes out as words says each part the answer shows in words
    // (./operator-part-text.ts), read as the person it answers, or as nobody
    // where it is posted to a room others share (`heardBy`).
    let saying = heard.length && text.includes('```show')
      ? await import('./operator-part-text.ts')
      : undefined
    let worded = saying
      ? await saying.partsSaid(
        g,
        text,
        saying.heardBy(
          person,
          came,
          from && person ? await dir().role(from, person) : null,
        ),
        from && home ? saying.linkIn(home, from.slug) : undefined,
        appRows,
      )
      : text
    let sent = (await Promise.all(
      heard.map(({ channel }, i) =>
        came[i] && !askedOf(came[i]) && from &&
          newest.get(room(i)) == i
          ? replyRows(from, channel, came[i], {
            eid: derivedEid(
              `operator-reply|${came[i].entity.eid}|${mark.entity.eid}`,
            ),
            text: worded,
          })
          : []
      ),
    )).flat()
    let ids = [
      ...receipt ? [receipt.entity.eid] : [],
      ...task ? [answerEid(mark.entity.eid)] : [],
      derivedEid('operator-stopped|' + mark.entity.eid),
      ...answers.map((b) => b.entity.eid),
      ...sent.filter((b) => b.deliver).map((b) => b.entity.eid),
    ]
    let kept = (await g.get(ids)).some(Boolean)
    // A conversation that could not finish reaches the tracker once, when
    // its answer is first written (M-37965).
    if (
      reply.fault && !kept &&
      !await unfinished(session, reply.fault, 'operator conversation')
    ) return
    if (kept) return
    // A run whose answer alerts nobody (@yaks/operator/operator-trust `UNTOLD`) and
    // that could not finish leaves a line in its conversation, which its next
    // turn reads. A fork's end is told by its receipt.
    let untold = words.some((b) => UNTOLD.has(cameBy(b).name ?? ''))
    let stopped = reply.broke && space && person && !receipt && untold
      ? [waits(
        derivedEid('operator-stopped|' + mark.entity.eid),
        session,
        space,
        {
          to: person,
          words:
            'A problem on yaks.app stopped this work before it finished. yaks.app has the report, and the work starts again once the problem is fixed.',
        },
      )]
      : []
    let handoffs = space
      ? requests.filter((r) => askedOf(r)?.channel == HANDOFF)
      : []
    let recovered = row?.stalled && !reply.broke && !reply.fault &&
      requests.some((r) => askedOf(r)?.retry)
    await g.apply([
      ...recovered ? [{ entity: { eid: session }, stalled: null }] : [],
      ...await Promise.all(handoffs.map(async (r) => {
        let request = askedOf(r)!
        let root = await rootAt(store, space!, String(request.person))
        return handoffNote(
          root,
          mark.entity.eid,
          space!,
          `Replied to ${request.address}'s Operator.\n\n${reply.text}`,
        )
      })),
      ...stopped,
      ...answers,
      ...sent,
      ...receipt ? [receipt] : [],
    ], { trusted: true })
    if (!draft) ended(session, space, words, requests)
    if (direct) tell?.(direct.parent)
  }
  return answered
}
