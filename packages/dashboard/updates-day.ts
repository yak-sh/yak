/**
 * What a space's Updates say at their head, of the day: the visits to the
 * person's apps in the last day and the busiest of them, and which of their
 * friends are on yaks.app now. The browser draws them from the tab's page
 * graph when Updates first show (./updates-day-browser.ts).
 *
 * ```ts
 * import { dayLine, friendsLine } from '@yaks/dashboard/updates-day'
 * import { equal } from '@yaks/testing'
 *
 * let apps = [{ eid: 'a', slug: 'a', title: 'Recipe box' }, { eid: 'b', slug: 'b', title: 'Chores' }]
 * equal(dayLine(apps, new Map([['a', 70], ['b', 16]])), 'In the last day, your apps had 86 visits. Recipe box was the busiest.')
 * equal(friendsLine([{ name: 'Ann', seen: { state: 'building', spaces: [{ slug: 'k', title: 'Kitchen' }], apps: [] } }]), 'Friends on yaks.app now: Ann is building in Kitchen.')
 * ```
 *
 * @module
 */
import { once } from '@yaks/fp'
import { createElement as h } from 'react'
import { Card } from '@yaks/ui/Card'
import type { Befriended, Seen } from '@yaks/platform/account-rows'
import type { El } from '@yaks/ui/parts'

/** What the browser needs to say the day's lines of a space's Updates: the
 * person, the space, and whether its friends line is said there (in their
 * own space alone). Carried on the `DAY` slot as JSON. */
export type Day = { person: string; space: string; friends: boolean }

/** The slot the day's lines stand in, holding its `Day`. */
export let DAY = 'data-updates-day'

/** The day's lines as a page says them where it read them in time for its
 * first paint: the visits, and the friends on yaks.app now. A line it did
 * not read is none, for the browser to say once its rows answer. */
export type Said = { visits?: string; friends?: string }

/** The slot of `day`'s lines, holding what the page `said` of them. */
/** How long a page waits on the day's lines beyond its other reads before it
 * is drawn without them, for the browser to say once their rows answer: they
 * are a curiosity, never worth a slow page. */
export let DAY_WAIT: number = 500

export let daySlot = (day: Day, said: Said = {}): El =>
  h(
    'div',
    { className: 'Update_Day', [DAY]: JSON.stringify(day) },
    dayCards(said),
  )

/** An app a day's visits are counted for. */
export type Counted = { eid: string; slug: string; title?: string }

let COUNT = once(() => new Intl.NumberFormat('en'))

/** The Operator's word on the last day: the visits across `apps` by their
 * `views`, and the busiest of them, when there are any to count. The server
 * knows no one's clock, so it is the last day and not today. None where
 * visits are not counted. */
export let dayLine = (
  apps: Counted[],
  views: Map<string, number> | null | undefined,
): string => {
  let said: string[] = []
  if (views && apps.length) {
    let counted = apps.map((a) => ({ a, n: views.get(a.eid) ?? 0 }))
      .filter((c) => c.n > 0).sort((x, y) => y.n - x.n)
    let total = counted.reduce((sum, c) => sum + c.n, 0)
    said.push(
      total
        ? `In the last day, your apps had ${COUNT().format(total)} visit${
          total == 1 ? '' : 's'
        }.`
        : 'Nobody visited your apps in the last day.',
    )
    if (counted.length > 1) {
      said.push(`${counted[0].a.title || counted[0].a.slug} was the busiest.`)
    }
  }
  return said.join(' ')
}

// What one friend on yaks.app now is doing.
let doing = (name: string, s: Seen) =>
  s.state == 'building'
    ? `${name} is building${
      s.spaces.length ? ` in ${s.spaces.map((x) => x.title).join(', ')}` : ''
    }`
    : s.apps.length
    ? `${name} has ${s.apps.map((a) => a.title).join(', ')} open`
    : `${name} is online`

/** Which of `friends` are on yaks.app now, in a line; none when nobody is. */
export let friendsLine = (
  friends: Pick<Befriended, 'name' | 'seen'>[],
): string => {
  let here = friends.flatMap((f) =>
    f.seen && f.seen.state != 'away' ? [doing(f.name, f.seen)] : []
  )
  return here.length ? `Friends on yaks.app now: ${here.join('. ')}.` : ''
}

/** The attribute on each of the day's cards naming its line (`Said`). */
export let LINE = 'data-day-line'

/** The day's lines as cards: the visits, then the friends on yaks.app now,
 * each only where it says something, and saying which line it is. */
export let dayCards = (said: Said): El[] =>
  (['visits', 'friends'] as const).flatMap((line) =>
    said[line]
      ? [h(
        Card,
        { key: line, className: 'Update Update-day', [LINE]: line },
        h('p', { className: 'Update_Words' }, said[line]),
      )]
      : []
  )
