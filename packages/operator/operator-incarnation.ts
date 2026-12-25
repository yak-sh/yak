// What one incarnation of a space's Operator's object owes: the work it takes
// up from the one before it, which starts on a wake or its alarm, never
// behind an answer somebody waits for, and only while the space stands.
import { RETRY } from '@yaks/durable-object/alarm'
import { stopped } from '@yaks/durable-object/ceiling'
import { finite } from '@yaks/durable-object/door'

/** The header an answer says its object owes work in. */
export let OWED = 'x-yak-owed'

/** Whether the space stands, so its Operator may work: one erased or in the
 * trash starts nothing. Undefined where the directory cannot say yet, with an
 * alarm armed to ask again. */
export let standing = async ({ name, kept, at, arm, report, now = Date.now }: {
  name?: string
  /** The space the store names, for an alarm that arrives without a name. */
  kept: () => Promise<string | null | undefined>
  at: (eid: string) => Promise<{ trashed?: unknown } | null | undefined>
  arm: (at: number) => unknown
  report: (error: unknown) => void
  now?: () => number
}): Promise<boolean | undefined> => {
  try {
    let eid = name ?? await kept()
    let space = eid ? await at(eid) : null
    return !!space && !space.trashed
  } catch (error) {
    report(error)
    await arm(now() + (stopped(error) ? error.retry.after : RETRY))
  }
}

/** The object's alarm: it rings while the space stands, and is dropped once
 * the space is gone, unless a restore overtook the directory read. */
export let alarmed = async ({ revivals, stands, ring, clear }: {
  revivals: () => number
  stands: () => Promise<boolean | undefined>
  ring: () => Promise<void>
  clear: () => unknown
}): Promise<void> => {
  let before = revivals()
  let stood = await stands()
  if (stood == null) return
  if (stood) return await ring()
  if (revivals() == before) await clear()
}

export type Incarnation = {
  owes: () => boolean
  owe: (run: () => void) => void
  forget: () => void
  /** One request is being answered, until what this returns is called. */
  enter: (wake: boolean) => () => void
  /** A wake, answered at once: the store opens behind the answer, and the
   * owed work starts unless another answer is under way, whose caller wakes
   * the object again once it has it. */
  wake: (open: () => Promise<unknown>) => Response
  /** A write owes a run: an object not yet at work and still answering keeps
   * it for the wake, with an alarm a slice on in case none comes. */
  nudge: <T>(said: {
    working: boolean
    drive: () => void
    arm: (at: number) => T
    slice: number
    now?: () => number
  }) => T
}

export let incarnation = ({ stands, hold, report }: {
  stands: () => Promise<boolean | undefined>
  /** Keep the object running until this is done. */
  hold: (work: Promise<unknown>) => void
  report: (error: unknown, during: 'wake' | 'resume') => void
}): Incarnation => {
  let asked = 0, waking = 0
  let owed: (() => void) | undefined
  // Claimed before the directory is asked, so a wake beside this one never
  // leaves the work to neither.
  let resume = () => {
    let run = owed
    owed = undefined
    if (!run) return
    hold(
      stands().then((stood) => stood ? run() : undefined)
        .catch((e) => report(e, 'resume')),
    )
  }
  return {
    owes: () => !!owed,
    owe: (run: () => void) => void (owed = run),
    forget: () => void (owed = undefined),
    enter: (wake) => {
      asked++
      if (wake) waking++
      return () => {
        asked--
        if (wake) waking--
      }
    },
    wake: (open) => {
      hold(
        open().then(() => asked == waking ? resume() : undefined).catch((e) => {
          if (!stopped(e)) report(e, 'wake')
        }),
      )
      return new Response(null, { status: 204 })
    },
    nudge: ({ working, drive, arm, slice, now = Date.now }) => {
      if (!working && asked) {
        owed = drive
        return arm(now() + slice)
      }
      let armed = arm(now())
      drive()
      return armed
    },
  }
}

/** An answer that says its object owes work, had whole here and the object
 * woken behind it: the runtime sends an answer on in turns of the object's
 * event loop, so only the caller knows when it has arrived. A socket's 101 or
 * a live stream has arrived as it is answered; a file, never held whole, once
 * its last byte has passed. */
export let followed = async (
  answer: Response,
  wake: () => void,
): Promise<Response> => {
  if (!answer.headers.has(OWED)) return answer
  let live = !answer.body || answer.status == 101 ||
    /ndjson|event-stream/.test(answer.headers.get('content-type') ?? '')
  if (live) {
    wake()
    return answer
  }
  if (finite(answer)) {
    let had = new Response(await answer.arrayBuffer(), answer)
    wake()
    return had
  }
  return new Response(
    answer.body!.pipeThrough(new TransformStream({ flush: () => wake() })),
    answer,
  )
}
