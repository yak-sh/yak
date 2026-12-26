// Mail and texts share one request to deliver. Withdrawal and handover both
// compare against the same unclaimed request, so exactly one can win.
import type { Bundle, Comp } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import type { Attempt, Write } from '@yaks/effects'
import { type Progress, progress } from '@yaks/effects/progress'
import { AwaitingSender, Unsent } from '@yaks/host/senders'

let retractable = (row: Bundle) =>
  unclaimed(row) && !(row.text as Comp | undefined)?.confirmation

let request = (row?: Bundle) => row?.deliver as Comp | undefined

export let unclaimed = (row?: Bundle): boolean => {
  let ask = request(row)
  return !!ask && !ask.tried && !ask.withdrawn && !row?.delivered &&
    !row?.bounced
}

/** Whether a message still waits for the time its writer chose
 * (`deliver.at`). */
export let scheduled = (row?: Bundle, now: number = Date.now()): boolean =>
  unclaimed(row) && Date.parse(String(request(row)!.at ?? '')) > now

// The longest a run is put off at once: a timer holds at most 24 days.
let DAY = 86_400_000

/** Put off a message whose time has not come, keeping its run and spending no
 * attempt; false when it may go now. */
export let early = async (
  row: Bundle | undefined,
  attempt?: Attempt,
  now: number = Date.now(),
): Promise<boolean> => {
  if (!scheduled(row, now)) return false
  let wait = Math.min(Date.parse(String(request(row)!.at)) - now, DAY)
  if (!attempt?.defer) throw new Unsent('waiting for its time', wait)
  await attempt.defer(wait, 'waiting for its time')
  return true
}

let open = (ask: Comp) => ({
  deliver: {
    to: token(
      ask.to && typeof ask.to == 'object' && 'eid' in ask.to
        ? ask.to.eid
        : ask.to,
    ),
    tried: null,
    withdrawn: null,
  },
  bounced: { at: null },
  delivered: { at: null },
})

/** Keep the words and recipient as a draft. A Stale means the page should
 * read the outcome again, since the provider may now have the message. */
export let withdraw = (
  row: Bundle,
  at: string = new Date().toISOString(),
): Bundle | undefined =>
  retractable(row)
    ? {
      entity: { eid: row.entity.eid },
      deliver: { withdrawn: at },
      $was: open(request(row)!),
    }
    : undefined

/** What the writer knows even when the effect queue is private to the host. */
export let deliveryProgress = (
  row: Bundle,
  service: string,
  now: number = Date.now(),
): Progress & { canWithdraw: boolean } => {
  let ask = request(row)
  let what = row.text ? 'text' : 'email'
  let draft = ask?.withdrawn || !ask
  let checking = !!ask?.unsure
  // Unsure and stopped, nothing is looking for it any more.
  let unknown = checking && !!ask?.stopped
  let failed = !!(row.bounced || ask?.stopped && !draft && !row.delivered)
  let done = !!(row.delivered || draft)
  let run = {
    state: failed ? 'failed' : done ? 'done' : 'pending',
    waiting: !!(ask?.waiting || checking),
  } as const
  return {
    ...progress(run, {
      kept: `Your ${what} is saved.`,
      pending: ask?.tried
        ? `Waiting for confirmation from ${service}. Don’t send it again.`
        : scheduled(row, now)
        ? `Scheduled to go through ${service}.`
        : `Queued for ${service}.`,
      waiting: checking
        ? `We’re checking with ${service} to see if it went through. We won’t send it twice.`
        : `Waiting for ${service}. We’ll try again automatically.`,
      failed: unknown
        ? `We couldn’t confirm whether ${service} sent it. We won’t send it again. Check with the recipient before sending another.`
        : ask?.stopped
        ? `${service} didn’t take it. Automatic retries have stopped.`
        : `${service} didn’t confirm delivery. Check before sending again.`,
      done: row.delivered ? `Sent through ${service}.` : 'Kept as a draft.',
    }),
    canWithdraw: retractable(row),
  }
}

/** A concurrent send or withdrawal settles this attempt. A changed address
 * needs a new read and remains a failure for the pool to retry. */
export let claim = async (
  write: Write,
  ask: Comp,
  patch: Bundle,
): Promise<boolean> => {
  try {
    await write([{ ...patch, $was: open(ask) }])
    return true
  } catch (error) {
    if (
      error instanceof Stale && error.eid == patch.entity.eid &&
      (error.comp == 'deliver'
        ? error.prop == 'tried' || error.prop == 'withdrawn' ||
          error.prop == 'to' && error.current == null
        : error.comp == 'delivered' || error.comp == 'bounced')
    ) return false
    throw error
  }
}

/** A failure writing the local receipt can be retried without repeating the
 * request to the provider. */
export let record = (
  write: Write,
  patch: Bundle,
  attempt?: Attempt,
): Promise<Bundle[]> => {
  let save = async () => await write([patch])
  return attempt?.retry ? attempt.retry(save) : save()
}

/** A known unsent message is free to send again. Only its own claim may be
 * released. Keep the reason, including after the last automatic retry. */
export let release = async (
  write: Write,
  row: Bundle,
  stamp: string,
  error: Unsent,
  attempt?: Attempt,
): Promise<void> => {
  try {
    await record(write, {
      entity: row.entity,
      deliver: {
        tried: null,
        waiting: error.message.slice(0, 240),
        ...attempt?.last() && !(error instanceof AwaitingSender)
          ? { stopped: stamp }
          : {},
      },
      $was: { deliver: { tried: token(stamp) } },
    }, attempt)
  } catch (race) {
    if (
      !(race instanceof Stale && race.eid == row.entity.eid &&
        race.comp == 'deliver' && race.prop == 'tried')
    ) throw race
  }
  if (error instanceof AwaitingSender && attempt?.defer) {
    return attempt.defer(error.retry.after, error.message)
  }
  throw error
}

/** A message handed over that nothing can answer for: it may have left. The
 * message says so (`deliver.unsure` and `stopped`), which keeps it from being
 * handed over again, and the run fails so the host's reporter hears it, in
 * words that carry nothing of the message. */
export let unconfirmed = async (
  write: Write,
  { entity }: { entity: Bundle['entity'] },
  at: string,
  attempt?: Attempt,
  cause?: unknown,
): Promise<never> => {
  await record(
    write,
    { entity, deliver: { unsure: at, stopped: at } },
    attempt,
  )
  throw new Error('A send was cut off: whether the message left is unknown', {
    cause,
  })
}

export let waitForSender = async (
  write: Write,
  row: Bundle,
  reason: string,
  attempt?: Attempt,
): Promise<void> => {
  if (await early(row, attempt)) return
  let ask = request(row)!
  if (ask.waiting != reason || ask.stopped) {
    let kept = await claim(write, ask, {
      entity: row.entity,
      deliver: { waiting: reason, stopped: null },
    })
    if (!kept) return
  }
  if (attempt?.defer) return attempt.defer(60_000, reason)
  throw new Error(reason)
}
