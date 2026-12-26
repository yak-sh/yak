// A person's schedules and subscriptions with their space's Operator: wakes
// (@yaks/wake) kept in its store beside their conversation, each set for them
// (`wake.for`), so it runs as them, with their permissions as they stand when
// it fires, and only they list and cancel it. The store's alarm fires them
// (operator-drain.ts). What a firing asks is @yaks/wake's `wake_run`,
// run here: the wake's note reaches the conversation that set
// it (`wake.target`, operator-channels.ts `hear`), a call
// runs with no model turn (@yaks/wake/run), and a brief starts a fresh helper
// given the call's outcome. A wake set in a turn someone else's words may
// have steered (./operator-steering.ts `steering`) is `heard`, and so is what
// it starts: the run of its call, its helper's turn and the turn its words
// begin, whose privileged acts then wait for the person's tap. A subscription
// is a wake that watches a query (`watch`): it fires only when the query's
// rows changed, and its note comes with what changed. It keeps no cadence:
// each commit to what it reads stirs it (@yaks/wake `stir`), the space's apps
// telling the Operator of theirs (graph.ts `#herald`, ./operator-kernel-door.ts `HEARD`) and
// this store hearing its own (`ownCommits`), so it looks a beat later and
// rests until the next. The tools that set, list
// and cancel them are @yaks/wake's, lent what is the turn's (operator-runtime.ts
// `Wakes`).
import { workingFrom, workingRow } from './operator-working.ts'
import { spaceOf } from './operator-root.ts'
import { line } from '@yaks/query'
import { type Bundle, derivedEid } from '@yaks/graph'
import { occurrenceOf, stir, type Wake, watchOf } from '@yaks/wake'
import { conclude, run } from '@yaks/wake/run'
import { type Runner } from '@yaks/tools'
import { defect } from '@yaks/workerd/defects'
import type { Ask } from './operator-working.ts'
import type { Give } from './operator-given.ts'
import { inputOf } from '@yaks/session/intake'
import type { OperatorStore } from './operator-store.ts'
import type { Withholds } from '@yaks/model'

type Store = Pick<OperatorStore, 'g'>

let wakeOf = (b: Bundle) => b.wake as Wake

/** Something the subscriptions of this store read committed: over the space
 * (an app told the Operator, ./operator-kernel-door.ts `HEARD`), or with `mine` over this store
 * itself (`ownCommits`). Each such subscription looks again a beat later
 * (@yaks/wake `stir`). Answers when the soonest looks, in epoch ms, or null
 * when none watches there. */
export let heard = (
  store: Store,
  mine: boolean,
  now: number = Date.now(),
): Promise<number | null> =>
  stir(
    {
      read: (q, o) => store.g.read(q, o),
      apply: (b, o) => store.g.apply(b, { ...o, trusted: true }),
    },
    now,
    { which: (b) => !!watchOf(b)?.local == mine },
  )

/** How many subscriptions one batch of `uncadenced` moves. */
let BATCH = 50

/** One batch of the pass that takes each subscription kept on a cadence
 * (`wake.every`, before they were live) off it, due now: its next look asks
 * each app it reads to tell this store of its commits, and it rests after.
 * Answers whether another batch has work; one run twice finds none. */
export let uncadenced = async (store: Store): Promise<boolean> => {
  let rows = await store.g.read(
    line`.watch&.wake.every&.limit=${BATCH}&.fields=entity.eid`,
  )
  let at = new Date().toISOString()
  if (rows.length) {
    await store.g.apply(
      rows.map((b) => ({ entity: b.entity, wake: { every: null, at } })),
      { trusted: true },
    )
  }
  return rows.length == BATCH
}

let failed = async (
  store: OperatorStore,
  row: Bundle,
  text: string,
  error: string,
  give: Give,
) => {
  let ask = workingFrom(row) as Ask
  let wake = (row.occurrence as { wake: string }).wake
  let id = derivedEid(`operator-work-failed|${row.entity.eid}`)
  if ((await store.g.get([inputOf(id)], ['entry']))[0]?.entry) return
  let [set] = await store.g.get([wake])
  defect(new Error(`Scheduled Operator work failed: ${error}`), {
    request: 'operator scheduled work',
    schedule: wake,
    run: row.entity.eid,
    space: await spaceOf(store),
  })
  await give(
    { person: ask.person, channel: 'wake', about: wake },
    `Scheduled work ${row.entity.eid} failed. Find the cause and recover it.\n\n${text}`,
    {
      entity: { eid: id },
      ...set?.heard ? { heard: {} } : {},
      ...ask.withholds ? { withholds: ask.withholds } : {},
    },
  )
}

/** Keep an occurrence's outcome in its own chat as it ends, before it is
 * marked ended (@yaks/wake `conclude`, by @yaks/session for a helper's):
 * what it did reaches the person only as a helper or the tool it ran tells
 * them (notification_send), so a run with nothing to say tells nobody. A
 * failed one also asks their Operator to recover it. */
export let finished = async (
  store: OperatorStore,
  row: Bundle,
  text: string,
  give: Give,
  error?: string,
): Promise<void> => {
  let { g } = store
  let [current] = await g.get([row.entity.eid])
  if (!current?.occurrence || current.completed || current.failed) return
  error ??= (current.occurrence as { error?: string }).error
  if (error) await failed(store, current, text, error, give)
  await g.apply([{
    entity: { eid: derivedEid(`operator-work-outcome|${row.entity.eid}`) },
    entry: { session: row.entity.eid, from: 'the system' },
    content: { body: text },
    notice: {},
  }], { trusted: true })
}

/** What the Operator lends a scheduled run. */
export type Capabilities = {
  /** a runner over the tools the person may use now, for the occurrence */
  runner: (occurrence: string, ask: Ask) => Promise<Runner>
  /** start a fresh helper in the occurrence's session, given its brief as
   * someone else's words where they are `heard` */
  helper: (
    occurrence: string,
    ask: Ask,
    brief: string,
    heard: boolean,
  ) => Promise<void>
  /** gives the person's conversation the wake's words */
  give: Give
  /** deliver a firing's note through the space's channels */
  fire: (
    give: Give,
    row: Bundle,
    channel: string,
    at: string,
    what?: string,
  ) => Promise<void>
}

/** What an occurrence of a `heard` wake reads first, so its call, a script
 * and its helper's turn are steered (@yaks/session `steered`). */
let steeredIn = (occurrence: string): Bundle => ({
  entity: { eid: derivedEid(`operator-work-heard|${occurrence}`) },
  entry: { session: occurrence, from: 'the system' },
  content: {
    body:
      "This was set in a turn that read someone else's words, so it may be theirs.",
  },
  notice: {},
  heard: {},
})

/**
 * What a wake set for a person asks when it fires at `at` (@yaks/wake
 * `wake_run`): its call, once, as them, with no model turn; then its note in
 * their conversation with the call's outcome; then a helper given its brief
 * and the outcome. A wake with words alone is a turn in their conversation,
 * with what changed for one that watches a query. Retries reuse what each
 * step already kept.
 */
export let fired = async (
  store: OperatorStore,
  space: string,
  row: Bundle,
  at: string,
  capabilities: Capabilities,
): Promise<void> => {
  let wake = wakeOf(row)
  if (!wake?.for) return
  let ask: Ask = {
    space,
    person: wake.for,
    ...row.withholds ? { withholds: row.withholds as Withholds } : {},
  }
  if (!row.call && !wake.brief) {
    let watch = watchOf(row)
    if (
      watch &&
      (await store.g.get([occurrenceOf(row.entity.eid, at)]))[0]?.operator_watch
    ) return
    let changes = watch?.tool
      ? `${watch.tool} ${
        JSON.stringify(watch.args ?? {})
      } answers differently now.\n${watch.changes ?? ''}`
      : watch?.changes ?? ''
    let channel = watch ? 'subscription' : 'wake'
    await capabilities.fire(capabilities.give, row, channel, at, changes)
    return
  }
  let heard = !!row.heard
  let ran = await run(store.g, row, at, {
    runner: async (occurrence) => {
      if (heard) await store.g.apply([steeredIn(occurrence)], { trusted: true })
      return capabilities.runner(occurrence, ask)
    },
    with: {
      session: {},
      ...workingRow(ask),
      doc: { title: `Scheduled work: ${at}` },
    },
    by: space,
  })
  if (!ran) return
  let { occurrence, error, text } = ran
  let outcome = row.call
    ? `Call outcome${error ? ' (failed)' : ''}:\n${text}`
    : ''
  await capabilities.fire(capabilities.give, row, 'wake', at, outcome)
  let [current] = await store.g.get([occurrence])
  if (error) await failed(store, current, text, error, capabilities.give)
  if (wake.brief) {
    let brief = `${wake.brief}\n\nScheduled occurrence: ${at}`
    try {
      await capabilities.helper(
        occurrence,
        ask,
        outcome ? `${brief}\n${outcome}` : brief,
        heard,
      )
      return
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
      text = `The scheduled helper could not start: ${error}`
    }
  }
  await finished(store, current, text, capabilities.give, error)
  await conclude(store.g, occurrence, error)
}
