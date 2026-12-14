// What the person sent that has not yet been taken: kept on the phone the
// moment Send is pressed, in the order it was sent, and posted one at a time
// until the Operator takes each. A post that fails for the network or the
// server is tried again, sooner when the phone comes back (`kick`); one the
// Operator refuses stays, with its reason, to send again or take back. Each
// keeps the request id it was first posted with, so a post that reached the
// Operator before its answer was lost is the same message when sent again,
// never a second one. Nothing here touches the platform: the storage and the
// post are given.

/** A storage that answers at once, as Web Storage does. */
export type Shelf = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** A file going with a message: where it is kept on the phone, and its name
 * and type as the Operator is told them. */
export type Carried = { uri: string; name: string; type: string; size?: number }

/** One message: its id, the conversation it goes to, its words and files,
 * and why the Operator refused it, if it did. */
export type Letter = {
  request: string
  to: string
  say: string
  files: Carried[]
  at: number
  refused?: string
}

/** What a post came to: taken, or refused for this reason. A post that
 * throws reached nobody, and is tried again. */
export type Posted = { taken: true } | { refused: string }

/** The messages kept under `key` in `shelf`, oldest first. */
export let outbox = (shelf: Shelf, key: string) => {
  let all = (): Letter[] => JSON.parse(shelf.getItem(key) ?? '[]')
  let save = (letters: Letter[]) =>
    letters.length
      ? shelf.setItem(key, JSON.stringify(letters))
      : shelf.removeItem(key)
  let change = (request: string, fn: (l: Letter) => Letter | null) =>
    save(
      all().flatMap((l) => {
        if (l.request != request) return [l]
        let next = fn(l)
        return next ? [next] : []
      }),
    )
  return {
    all,
    add: (letter: Letter) => save([...all(), letter]),
    drop: (request: string) => change(request, () => null),
    refuse: (request: string, refused: string) =>
      change(request, (l) => ({ ...l, refused })),
    /** Send a refused message again, as it was. */
    again: (request: string) => change(request, ({ refused: _, ...l }) => l),
  }
}

export type Outbox = ReturnType<typeof outbox>

/** The waits between tries of a post that reached nobody, in milliseconds:
 * quick at first, then every half minute. */
export let backoff = (tries: number) =>
  Math.min(30_000, 1000 * 2 ** Math.max(0, tries - 1))

/**
 * Post each message in `box` in turn with `post`, until none waits. A
 * refused one is set aside and the next goes; one that reached nobody is
 * tried again after `backoff`, or at once when `kick`ed. `changed` hears
 * each time the box changes, and `failed` each post that threw.
 */
export let flushing = ({
  box,
  post,
  changed = () => {},
  failed = () => {},
  wait = (ms, wake) => {
    let t = setTimeout(wake, ms)
    return () => clearTimeout(t)
  },
}: {
  box: Outbox
  post: (letter: Letter) => Promise<Posted>
  changed?: () => void
  failed?: (error: unknown, letter: Letter) => void
  wait?: (ms: number, wake: () => void) => () => void
}) => {
  let busy = false, stopped = false, tries = 0
  let sleeping: (() => void) | undefined
  let run = async () => {
    if (busy || stopped) return
    busy = true
    try {
      for (;;) {
        let next = box.all().find((l) => !l.refused)
        if (!next || stopped) return
        let got: Posted
        try {
          got = await post(next)
        } catch (e) {
          failed(e, next)
          tries++
          sleeping = wait(backoff(tries), () => {
            sleeping = undefined
            run()
          })
          return
        }
        tries = 0
        if ('taken' in got) box.drop(next.request)
        else box.refuse(next.request, got.refused)
        changed()
      }
    } finally {
      busy = false
    }
  }
  return {
    /** Try now: a message was added, or the phone came back. */
    kick: () => {
      sleeping?.()
      sleeping = undefined
      tries = 0
      run()
    },
    stop: () => {
      stopped = true
      sleeping?.()
    },
  }
}
