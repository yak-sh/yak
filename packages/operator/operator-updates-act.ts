// A person's Updates in their space's Operator store, as its `/query` and
// `/apply` answer them (operator-api.ts): the reads are operator-updates.ts's,
// and a press answers an approval or takes words into the conversation.
import { markAttention, onSubscription } from '@yaks/notify/attention'
import { snooze, unsnooze } from '@yaks/wake/snooze'
import { answerAs } from '@yaks/task'
import { refuse } from '@yaks/tools/arguments'
import { CallError } from '@yaks/tools/errors'
import type { Acted, Acting } from '@yaks/dashboard/updates-act'
import type { Role } from '@yaks/platform/directory-types'
import type { Needed } from './operator-approval-policy.ts'
import { rootAt } from './operator-root.ts'
import type { OperatorStore as Store } from './operator-store.ts'
import {
  filtered,
  opening,
  shownFile,
  theirs,
  updateCounts,
  updatesOf,
  waitingOf,
} from './operator-updates.ts'

/** An act on an update (@yaks/dashboard/updates-act), done as theirs, and what
 * came of it. */
export let acting = async (
  store: Store,
  held: Parameters<typeof updating>[1],
  { update, act, seen, ...said }: Acting,
  needed: () => Promise<Needed>,
): Promise<Acted> => {
  if (act == 'opened') {
    let { person, space } = held
    let root = await rootAt(store, space, person)
    return { counts: await updateCounts(store, person, space, root, update) }
  }
  try {
    let done = await updating(
      store,
      held,
      act == 'seen' ? { seen: seen ?? [] } : { ...said, [act]: update },
      needed,
    )
    return 'request' in done ? { request: String(done.request) } : {}
  } catch (e) {
    // A refusal is for the person to read, so the row says it.
    if (!(e instanceof CallError)) throw e
    return { refused: { code: e.code, message: e.message } }
  }
}

/** What {@link updating} answers, by what was asked of it. */
export type Updated =
  | Awaited<ReturnType<typeof updatesOf>>
  | Awaited<ReturnType<typeof filtered>>
  | Awaited<ReturnType<typeof shownFile>>
  | { waiting: Awaited<ReturnType<typeof waitingOf>> }
  | { dismissed: string }
  | { snoozed: string }
  | { unsnoozed: string }
  | { opened: string }
  | { answered: string }
  | { request: string }

/**
 * What a person does in their Updates: reads them (`{}`, or `{seen}` to
 * mark what they read now as read, `{seen: [eid…]}` to mark only those of
 * them, the ones a page drew, or `{dismissed}` for the notices they
 * dismissed, or `{count}` for how many wait on them alone), reads one (`{open}`), dismisses a notice (`{dismiss}`), reads
 * a file one of their questions shows (`{shown, eid}`: its address and
 * media type), answers a question with a choice (`{choose, choice}`), or
 * sends words about one (`{reply, say}`), which opens the chat; words on
 * what a stranger's conversation raised answer it. `needed` loads what each
 * tool asks of a role, which only a press on an approval reads.
 */
export let updating = async (
  store: Store,
  held: {
    person: string
    space: string
    role?: Role | null
    administrative?: boolean
  },
  args: Record<string, unknown>,
  needed: () => Promise<Needed>,
): Promise<Updated> => {
  let { person, space } = held
  let str = (k: string) => typeof args[k] == 'string' ? args[k] as string : ''
  // A file one of their questions shows, by its address in the space.
  if (str('shown')) {
    return await shownFile(store, person, space, str('shown'), str('eid'))
  }
  if (str('dismiss')) {
    let found = await theirs(store, person, space, str('dismiss'))
    if (found.lane == 'Needs you') {
      throw refuse('arguments', 'A question leaves once you answer it.')
    }
    await store.g.apply(
      (await markAttention(store.g, person, found.eid, 'archived'))
        .map((b) => ({ ...b, $actor: { by: person } })),
    )
    return { dismissed: found.eid }
  }
  // Set aside until a time, for this person alone, or brought back.
  let aside = str('snooze') || str('unsnooze')
  if (aside) {
    let found = await theirs(store, person, space, aside)
    let until = str('until')
    if (str('snooze') && !(Date.parse(until) > Date.now())) {
      throw refuse('arguments', 'Pick a time that has not passed.')
    }
    await store.g.apply(
      (await onSubscription(store.g, person, found.eid, (eid) => [
        str('snooze') ? snooze(eid, until) : unsnooze(eid),
      ])).map((b) => ({ ...b, $actor: { by: person } })),
    )
    return str('snooze') ? { snoozed: found.eid } : { unsnoozed: found.eid }
  }
  let filter = {
    q: str('q').trim(),
    archived: args.archived === true || args.dismissed === true,
    snoozed: args.snoozed === true,
  }
  if (filter.q || filter.archived || filter.snoozed) {
    return await filtered(store, person, space, filter)
  }
  if (args.count === true) {
    return { waiting: await waitingOf(store, person, space) }
  }
  if (str('open')) {
    await theirs(store, person, space, str('open'))
    await store.g.apply(await opening(store, person, str('open')))
    return { opened: str('open') }
  }
  let about = str('choose') || str('reply')
  if (!about) {
    let read = await updatesOf(store, person, space)
    let drawn = Array.isArray(args.seen) ? new Set(args.seen) : null
    let unread = read.updates.filter((u) =>
      u.unread && (args.seen === true || !!drawn?.has(u.eid))
    )
    if (unread.length) {
      await store.g.apply(
        (await Promise.all(unread.map((u) => opening(store, person, u.eid))))
          .flat(),
      )
    }
    return read
  }
  let found = await theirs(store, person, space, about)
  let say = (str('choose') ? str('choice') : str('say')).trim()
  if (str('choose')) {
    let decided = found.row.comps.decided
    if (decided?.by == person && decided.choice == say) {
      return { answered: about }
    }
    if (!found.row.comps.decision || found.lane != 'Needs you') {
      throw refuse('arguments', 'That asks nothing of you now.')
    }
    if (!say) throw refuse('arguments', 'Choose one.')
  }
  if (!say) throw refuse('arguments', 'Say something about it.')
  let opened = await opening(store, person, about)
  // Words on what a stranger's conversation raised answer it, in their own
  // words: only an answer starts their conversation on it
  // (operator-escalate.ts `taken`).
  let [row] = found.lane == 'Needs you'
    ? await store.g.get([about], [
      'escalation',
      'operator_approval',
      'approval_ask',
    ])
    : []
  if (str('choose') && (row?.operator_approval || row?.approval_ask)) {
    let { checkApproval } = await import('./operator-approval-answer.ts')
    await checkApproval(
      store,
      row,
      person,
      () => Promise.resolve(held.role ?? null),
      await needed(),
    )
  }
  let raised = !!row?.escalation
  if (str('choose') || raised) {
    // Their own press, signed in as themselves: the system writes it, as
    // only it answers what waits on a person (@yaks/operator/graph
    // `answering`).
    await store.g.apply([
      ...opened,
      ...answerAs(about, say, { by: person }),
    ], { trusted: true })
    return { answered: about }
  }
  // The channels load with the words a person sends, not with every read.
  let { receive } = await import('./operator-receive.ts')
  let request = await receive(
    store,
    {
      channel: 'update',
      person,
      space,
      about,
      ...held.administrative ? { administrative: true } : {},
    },
    say,
    { id: str('id') || undefined, also: opened },
  )
  return { request }
}
