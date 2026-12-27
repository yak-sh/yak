// A store moving its own rows: which of a mover's rules (./mover.ts) it owes,
// how far each got, and the batches an alarm moves. The host lends what a
// batch commits through and the store's words, slots and budget.
import type { Bundle } from '@yaks/graph'
import type { Settled } from '@yaks/sql'
import { defect, stopped } from '@yaks/workerd/defects'
import type { Read, Write } from './app-declarations.ts'
import {
  type Batch,
  batch,
  BATCHES,
  type Mark,
  type Moving,
  owes,
  PAUSE,
  type Rehearsal,
  rehearse,
  type Rule,
  runs,
  SHARE,
  SIZE,
  type Stamp,
  type Standing,
  step,
} from './mover.ts'
import { SHARING } from './store-schema.ts'
import type { StoreKind } from './store-words.ts'

type Effect = () => void | Promise<void>

/** What a host lends a store to move its rows. */
export type MovesHost = {
  kind: () => StoreKind
  name: () => string
  now: () => number
  read: Read
  write: Write
  /** every rule the host's stores might owe */
  rules: () => Rule[]
  /** whether the app's own words declare a component, read once a call */
  declares: () => (comp: string) => boolean
  /** reads these marks into memory in one statement */
  prefetch: (marks: Mark[]) => void
  /** whether a release's texts are still kept whole, and up to `n` of them
   * kept once instead (./store-schema.ts) */
  unshared: () => boolean
  share: (n: number) => number
  /** told when the last text is shared, since the file shrank */
  shared: () => void
  /** the store as a rule reaches it, its effects left in `held` */
  moving: (held: Effect[], rule: Rule) => Moving
  /** the rows a batch takes, where not `SIZE` */
  size: () => number | undefined
  /** how long until the store has spent under this share of its windows */
  under: (share: number) => number
  tx: <T extends Settled>(body: () => T) => T
  /** made ready before a rule of `work` */
  prepare: () => Promise<void>
  /** keeps a forwarding rule's record durably */
  deliver: (record: Bundle) => Promise<unknown>
  /** commits a batch and its stamp in one transaction, fenced */
  commit: (rule: Rule, write: () => Stamp) => Promise<Stamp>
  /** runs a rehearsal apart from the serving copy */
  apart: <T>(run: () => T) => T
  /** drops the memory's copy of what a rolled-back write put */
  forget: () => void
  /** builds the store again, after a rule changed what it declares */
  boot: () => void
  /** whether the store may not move: its schema refused, or it is dormant
   * and was not let in to move */
  refused: () => boolean
  idle: () => boolean
  dormant: () => boolean
  /** lets out a dormant store that was let in to move */
  letOut: () => Promise<void>
  yielded: () => Promise<void>
}

/** One store's moves. */
export type Moves = {
  /** whether anything is left to move */
  owed: () => boolean
  /** a few batches, answering when to come back, or null when through */
  run: () => Promise<number | null>
  /** where each rule stands */
  standings: () => Standing[]
  /** one rule moved in a transaction rolled back, and the rule after it */
  rehearsed: (
    mark: string | null,
    past?: string,
  ) => { rules: Rehearsal[]; next?: Mark }
}

/** The moves of the store `host` holds. */
export let moves = (host: MovesHost): Moves => {
  // The rules this incarnation saw fail.
  let halted = new Set<Mark>()
  let time = () => new Date(host.now()).toISOString()
  let size = () => host.size() ?? SIZE
  let fail = (e: unknown, request: string) =>
    defect(e, { request, store: host.name() })

  let stamp = (mark: Mark): Stamp | null =>
    JSON.parse(host.read(mark) ?? 'null')

  let all = (): Rule[] => {
    let declared = host.declares()
    return host.rules().filter((r) => owes(r, host.kind(), declared))
  }

  // The rules live here that are not done, less the ones that failed. No
  // rules is no read at all.
  let owing = (): Rule[] => {
    let active = all().filter((r) =>
      runs(r, host.kind()) && !halted.has(r.mark)
    )
    host.prefetch(active.map((r) => r.mark))
    return active.filter((r) => !stamp(r.mark)?.done)
  }

  // The vocabularies and tool lists an earlier release kept whole under each
  // release, kept once instead, a page a transaction. What is owed is read
  // from the slots, so what a rolled-back release writes whole is moved too.
  // Every slot reads as it did, so the serving copy is told nothing.
  let unshared = () =>
    host.kind() == 'app' && !halted.has(SHARING) && host.unshared()

  let shareTexts = () => {
    host.tx(() => {
      let moved = (stamp(SHARING)?.moved ?? 0) + host.share(SIZE)
      host.write(SHARING, JSON.stringify({ moved, at: time() }))
    })
    if (!unshared()) host.shared()
  }

  let owed = () => owing().length > 0 || unshared()

  let halt = (e: unknown, rule: Rule, was: Stamp | null, at: string) => {
    halted.add(rule.mark)
    fail(e, `move ${rule.mark}`)
    try {
      let failed = e instanceof Error ? e.message : String(e)
      host.write(
        rule.mark,
        JSON.stringify({
          moved: 0,
          ...rule.forward ? { forwarded: 0 } : {},
          ...was,
          at,
          failed,
        }),
      )
    } catch { /* the stamp is a report; the defect already went */ }
  }

  // Only forwarding takes its snapshot before the fence. Ordinary moves read
  // and write together so a live write cannot stale them.
  let forwarded = async (
    m: Moving,
    rule: Rule,
    was: Stamp | null,
  ): Promise<Batch | undefined> => {
    if (!rule.forward) return
    let plan = host.tx(() => batch(m, rule, was, size()))
    for (let record of plan.forward) await host.deliver(record)
    return plan
  }

  // One batch of a rule: whether it was the last, and whether it found rows.
  // Null where it failed.
  let advance = async (rule: Rule) => {
    let held: Effect[] = []
    let was = stamp(rule.mark), at = time(), vocab = host.read('vocab')
    let now: Stamp
    try {
      if (rule.work) await host.prepare()
      let m = host.moving(held, rule)
      let plan = await forwarded(m, rule, was)
      now = await host.commit(rule, () => {
        let s = step(m, rule, was, size(), at, plan)
        host.write(rule.mark, JSON.stringify(s))
        return s
      })
    } catch (e) {
      host.forget()
      // Stopped, the batch unwound and the rule is no failure: the alarm
      // moves it on once the window ends.
      if (stopped(e)) throw e
      halt(e, rule, was, at)
      return null
    }
    if (host.read('vocab') != vocab) host.boot()
    for (let run of host.dormant() ? [] : held) {
      try {
        await run()
      } catch (e) {
        fail(e, `move ${rule.mark} effects`)
      }
    }
    return { done: !!now.done, found: now.moved > (was?.moved ?? 0) }
  }

  let run = async (): Promise<number | null> => {
    if (host.idle()) return null
    // The bound is in batches that found rows: a rule with none left to move
    // is one read, and finishes without spending one.
    let left = BATCHES
    // How long until the store spent under its mover's share of its windows.
    let wait = 0
    for (let rule of owing()) {
      while (
        left > 0 && !host.refused() && !host.idle() &&
        !(wait = host.under(SHARE))
      ) {
        let moved = await advance(rule)
        if (!moved) break
        if (rule.work || moved.found) left--
        if (moved.done) break
        await host.yielded()
      }
    }
    while (left > 0 && unshared() && !(wait = host.under(SHARE))) {
      left--
      try {
        shareTexts()
      } catch (e) {
        host.forget()
        if (stopped(e)) throw e
        halted.add(SHARING)
        fail(e, `move ${SHARING}`)
      }
      await host.yielded()
    }
    if (owed()) return host.now() + (wait || PAUSE)
    await host.letOut()
    return null
  }

  let standings = (): Standing[] => {
    let rules: Standing[] = all().map((r) => ({
      mark: r.mark,
      live: runs(r, host.kind()),
      ...stamp(r.mark),
    }))
    if (host.kind() != 'app') return rules
    let { moved = 0, at } = stamp(SHARING) ?? {}
    let done = host.unshared() ? undefined : at ?? time()
    return [...rules, { mark: SHARING, live: true, moved, at, done }]
  }

  let rehearsed = (mark: string | null, past?: string) => {
    let rules = all()
    let i = mark ? rules.findIndex((r) => r.mark == mark) : 0
    let rule = rules[i]
    if (!rule) return { rules: [] }
    let found = host.apart(() =>
      rehearse(host.moving([], rule), [rule], size(), undefined, past)
    )
    host.forget()
    return { rules: found, next: rules[i + 1]?.mark }
  }

  return { owed, run, standings, rehearsed }
}
