// The burn-down: tasks filed, done and cancelled each day, and how many were
// open at the end of it, as a chart (@yaks/chart) and a line of text saying
// the same. It is computed from the tasks' marks, never stored. A person's
// own tasks and decisions are kept out of the chart and said apart, and so
// are proposals nobody has accepted.

import type { Bundle, Comp } from '@yaks/graph'
import { address, day, type Plot, said } from '@yaks/chart/address'
import { isProposal as proposal } from './proposal.ts'

let DAY = 86_400_000

/** How a burn-down is read. */
export type Reading = {
  /** How many days it shows, the last of them `now`'s. */
  days?: number
  /** The zone whose days they are: a day ends when it does there. */
  zone?: string
  /** Whose own tasks are kept out of the chart and said apart. */
  person?: string
  /** What the others' tasks are called in the chart's title. */
  title?: string
}

/** A burn-down: its chart, the sentence under it, the person's own tasks in
 * a sentence, and the open proposals left out of both. */
export type Burn = {
  plot: Plot
  text: string
  own?: string
  proposals: number
}

let at = (b: Bundle, name: string) =>
  Date.parse(String((b[name] as Comp | undefined)?.at ?? ''))
// When a task settled: the earlier of its marks.
let settled = (b: Bundle) => {
  let ends = [at(b, 'completed'), at(b, 'cancelled')].filter(Number.isFinite)
  return ends.length ? Math.min(...ends) : undefined
}

/**
 * The burn-down of `tasks` at `now`: every task still open, and every one
 * filed or settled within its days.
 *
 * ```ts
 * import { burn } from '@yaks/task/burn'
 * import { equal } from '@yaks/testing'
 *
 * let now = Date.parse('2026-12-27T18:00:00Z')
 * let { plot, text } = burn([
 *   { entity: { eid: 'a' }, created: { at: '2026-12-20T12:00:00Z' } },
 *   { entity: { eid: 'b' }, created: { at: '2026-12-26T12:00:00Z' }, completed: { at: '2026-12-27T12:00:00Z' } },
 * ], now, { days: 2 })
 * equal(plot.bars.map((s) => s.values), [[1, 0], [0, 1], [0, 0]])
 * equal(plot.line?.values, [2, 1])
 * equal(text, 'Last 2 days, Dec 26 to Dec 27: 1 filed, 1 done and 0 cancelled, with 1 open now against 1 before. Today so far: 0 filed, 1 done, 0 cancelled.')
 * ```
 */
export let burn = (
  tasks: Bundle[],
  now: number,
  { days = 30, zone = 'UTC', person, title = 'Tasks' }: Reading = {},
): Burn => {
  let keys = Array.from(
    { length: days },
    (_, i) => day(now - (days - 1 - i) * DAY, zone),
  )
  let index = new Map(keys.map((k, i) => [k, i]))
  let on = (t: number | undefined) =>
    t == undefined || !Number.isFinite(t) ? undefined : index.get(day(t, zone))
  let mine = (b: Bundle) =>
    !!person && (b.filed as Comp | undefined)?.assignee == person
  let work = tasks.filter((b) => !proposal(b))
  let theirs = work.filter((b) => !mine(b))

  let zero = () => keys.map(() => 0)
  let filed = zero(), done = zero(), cancelled = zero()
  let open = theirs.filter((b) => settled(b) == undefined).length
  for (let b of theirs) {
    let made = on(at(b, 'created')), ended = on(settled(b))
    if (made != undefined) filed[made]++
    if (ended == undefined) continue
    let finished = at(b, 'completed') == settled(b)
    ;(finished ? done : cancelled)[ended]++
  }
  // Open at the end of each day: today's count, less each later day's change.
  let line = zero()
  for (let i = days - 1, n = open; i >= 0; i--) {
    line[i] = n
    n -= filed[i] - done[i] - cancelled[i]
  }
  let before = line[0] - (filed[0] - done[0] - cancelled[0])
  let sum = (all: number[]) => all.reduce((a, b) => a + b, 0)
  let bar = (name: string, role: 'in' | 'done' | 'aside', values: number[]) => (
    { name, role, values, head: said(sum(values)) }
  )
  let plot: Plot = {
    title,
    from: keys[0],
    bars: [
      bar('Filed', 'in', filed),
      bar('Done', 'done', done),
      bar('Cancelled', 'aside', cancelled),
    ],
    line: { name: 'Open now', role: 'line', values: line, head: said(open) },
    unfinished: true,
  }
  let month = (k: string) =>
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      month: 'short',
      day: 'numeric',
    }).format(Date.parse(k))
  let last = days - 1
  let text = `Last ${days} days, ${month(keys[0])} to ${month(keys[last])}: ${
    said(sum(filed))
  } filed, ${said(sum(done))} done and ${
    said(sum(cancelled))
  } cancelled, with ${said(open)} open now against ${
    said(before)
  } before. Today so far: ${said(filed[last])} filed, ${
    said(done[last])
  } done, ${said(cancelled[last])} cancelled.`

  let own: string | undefined
  if (person) {
    let held = work.filter(mine)
    let waiting = held.filter((b) => settled(b) == undefined)
    let asks = waiting.filter((b) => b.decision).length
    let made = (i: number) =>
      held.filter((b) => on(at(b, 'created')) == i).length
    let ended = (i: number) => held.filter((b) => on(settled(b)) == i).length
    own =
      `${said(waiting.length)} waiting (${said(asks)} decisions, ${
        said(waiting.length - asks)
      } tasks)` +
      (days > 1
        ? `; yesterday ${made(last - 1)} new and ${ended(last - 1)} finished`
        : '') +
      `; today so far ${made(last)} new and ${ended(last)} finished.`
  }
  return {
    plot,
    text,
    ...own ? { own } : {},
    proposals: tasks.filter((b) => proposal(b) && settled(b) == undefined)
      .length,
  }
}

/** A burn-down as Markdown for a letter: the chart as an image drawn at
 * `door` (a `/chart.png` of @yaks/chart), the sentence under it, and the
 * person's own. Without a door the image is left out. */
export let letter = (b: Burn, door?: string, name?: string): string =>
  [
    ...door
      ? [
        `![Tasks filed, done and cancelled each day, and the number open](${door}${
          door.includes('?') ? '&' : '?'
        }${address(b.plot)})`,
      ]
      : [],
    b.text +
    (b.proposals
      ? ` ${said(b.proposals)} proposals nobody has accepted are counted apart.`
      : ''),
    ...b.own
      ? [
        `${
          name ? `Assigned to ${name}` : 'Their own tasks and decisions'
        }, counted apart: ${b.own}`,
      ]
      : [],
  ].join('\n\n')
