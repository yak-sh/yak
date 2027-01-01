// The hourly upkeep of the numbers spaces bought (./number-tools.ts), run by the
// directory (@yaks/billing/effects `tend_numbers`):
//
// - `minutes`: every call a number took or made, read from its provider's
//   records, charged to the space's budget under its texts at what the
//   provider charged us with our share (./resale.ts `usage`). The
//   line keeps the last charged timestamp and, for providers with late records,
//   the IDs it has charged in the overlap window, so
//   each call is charged once. A provider that bills no calls
//   (./numbers.ts `Numbers.calls`) is read for none.
// - `allowed`: every number's calls let go only the ways its space allows
//   (the host's `ways`), after `minutes` has charged the hour's calls. A number in the
//   trash, or of a space in the trash, takes and makes no call; one whose
//   space has nothing left of its budget this month (@yaks/billing/meter
//   `left`) places none, and still takes them, as a text that arrives is
//   never refused (@yaks/billing/text-spend). Its calls go out again the hour its budget
//   has room. Nothing here sees a call while it happens, so a space can still
//   run past its budget by what it calls in the hour before its budget is
//   noticed spent, and by calls still going when their way out is shut.
// - `pointed`: every number of a provider that sends each number's texts to
//   a URL is pointed at its door here (the host's `callback`) again, which asks the
//   provider nothing where it already is, and finishes an assignment the
//   provider was too slow to set.
//
// A provider slow to answer any of them (Unsent) is asked again the next hour,
// from where each stood. The tracker counts each failure (@yaks/outside) and
// opens a bug only for a provider that stays slow.
import { Unsent } from '@yaks/host/senders'
import { line as q } from '@yaks/query'
import { caught } from '@yaks/workerd/defects'
import { type CallMarks, idOf, type Keeping } from './number-host.ts'
import { purchaseConfirmed } from './number-tools.ts'
import { SHUT, syncVoice } from './number-voice.ts'
import { usage } from './resale.ts'
import type { Numbers } from './numbers.ts'

type Line = {
  number: string
  via: string
  space: string
  at?: string | null
  called?: string | null
  call_marks?: CallMarks | null
  charged?: string | null
  monthly?: number | null
  returned?: string | null
  ordering?: string | null
  order_reported?: string | null
}

// Every number spaces hold, and those in the trash.
let lines = async (host: Keeping) =>
  await host.query(
    q`.phone_line&!phone_line.ordering&!phone_line.returned&?trashed`,
  )

let releasing = async (host: Keeping) =>
  new Set(
    (await host.query(q`.phone_release`)).map((r) =>
      idOf((r.phone_release as { line: string }).line)
    ),
  )

/** Each month after the first that a space holds a number, its monthly price
 * spent from the space's budget under its texts, once for the firing at `now`.
 * Never refused: the provider bills the platform for the month whether or not
 * the budget has room. Whether it was charged now. */
export let month = async (
  host: Keeping,
  eid: string,
  now: Date,
): Promise<boolean> => {
  let [row] = await host.query(q`.entity.eid=${eid}&.phone_line`)
  if (!row) return false
  let line = row.phone_line as Line
  let { monthly, ordering, returned, charged } = line
  if (!monthly || ordering || returned) return false
  if (charged && Date.parse(charged) >= now.getTime()) return false
  return await host.spendLine(
    { eid, space: idOf(line.space), number: line.number },
    now,
    Number(monthly),
    { mark: 'charged', before: charged, through: now.toISOString() },
  )
}

/** Confirm the carrier's result for a submitted order. The existing budget
 * hold and line stay in place while the carrier has yet to show the DID. */
export let orders = async (host: Keeping, now: Date): Promise<void> => {
  for (let row of await host.query(q`.phone_line.ordering`)) {
    let l = row.phone_line as Line & { upfront: number; monthly: number }
    let ordered = (await host.phone(l.via))?.numbers?.().ordered
    if (!ordered) continue
    try {
      let confirmed = await ordered(l.number)
      if (confirmed) {
        await purchaseConfirmed(host, { ...l, eid: row.entity.eid }, true)
        continue
      }
      if (
        now.getTime() - Date.parse(l.ordering!) < 3_600_000 || l.order_reported
      ) continue
      caught(
        new Error(
          'The phone company has not confirmed the submitted order for an hour',
        ),
        { request: 'confirm phone number order', provider: l.via },
      )
      await host.stamp({
        entities: [{
          entity: row.entity,
          phone_line: { order_reported: now.toISOString() },
        }],
      })
    } catch (error) {
      if (!(error instanceof Unsent)) {
        caught(error, {
          request: 'confirm phone number order',
          provider: l.via,
        })
      }
    }
  }
}

/** Point every number's texts here again, where its provider takes a URL
 * for them; how many it pointed. A number in the trash takes no texts. */
export let pointed = async (host: Keeping): Promise<number> => {
  let n = 0
  let pending = await releasing(host)
  for (let row of await lines(host)) {
    if (row.trashed || pending.has(row.entity.eid)) continue
    let line = row.phone_line as Line
    let phone = await host.phone(line.via)
    let point = phone?.numbers?.().point
    if (!phone?.own || !point) continue
    let slow = await point(
      line.number,
      await host.callback(line.via, phone.own, line.number),
    ).then(() => false, (error) => {
      if (!(error instanceof Unsent)) throw error
      return true
    })
    if (slow) continue
    n++
  }
  return n
}

let earlier = (at: string, overlap: number) =>
  new Date(Date.parse(at) - overlap).toISOString()

let chargeCalls = async (
  host: Keeping,
  eid: string,
  line: Line,
  now: Date,
  numbers: Numbers,
) => {
  let start = line.at ?? now.toISOString()
  let last = line.called ?? start
  let overlap = numbers.callOverlap ?? 0
  let since = overlap && line.call_marks
    ? [start, earlier(last, overlap)].sort()[1]
    : last
  let seen = new Set(line.call_marks?.map((c) => c.id))
  let took = (await numbers.calls!(line.number, since)).filter((c) => {
    if (c.at <= since || seen.has(c.id)) return false
    seen.add(c.id)
    return true
  })
  if (!took.length) return 0
  let through = [last, took.at(-1)!.at].sort()[1]
  let marks = [
    ...line.call_marks ?? [],
    ...took.map(({ id, at }) => ({ id, at })),
  ]
  let paid = await host.spendLine(
    { eid, space: idOf(line.space), number: line.number },
    now,
    took.reduce((sum, c) => sum + usage(c.cost), 0),
    {
      mark: 'called',
      before: line.called,
      through,
      ...overlap
        ? {
          calls: {
            before: line.call_marks,
            through: marks.filter((c) => c.at > earlier(through, overlap)),
          },
        }
        : {},
    },
  )
  return paid ? took.length : 0
}

/** Charge every number's calls since its last charged one, at `now`; the
 * number of calls charged. */
export let minutes = async (
  host: Keeping,
  now: Date,
): Promise<number> => {
  let charged = 0
  for (let row of await lines(host)) {
    let line = row.phone_line as Line
    let numbers = (await host.phone(line.via))?.numbers?.()
    if (!numbers?.calls) continue
    charged += await chargeCalls(host, row.entity.eid, line, now, numbers)
      .catch((error) => {
        if (!(error instanceof Unsent)) {
          caught(error, { request: 'charge phone minutes', provider: line.via })
        }
        return 0
      })
  }
  return charged
}

/** Let every number's calls go only the ways its space allows at `now`. */
export let allowed = async (
  host: Keeping,
  now: Date,
): Promise<void> => {
  let pending = await releasing(host)
  for (let row of await lines(host)) {
    if (pending.has(row.entity.eid)) continue
    let line = row.phone_line as Line
    let space = idOf(line.space)
    let ways = row.trashed ? SHUT : await host.ways(space, now)
    await syncVoice(
      host,
      { ...line, eid: row.entity.eid, space },
      ways,
    ).catch((e) => {
      if (e instanceof Unsent) return
      caught(e, { request: 'apply phone call policy', space })
    })
  }
}
