// The owner's end of putting the directory back while its Worker is held
// (./held-directory.ts). The later file is copied, the directory put back, and
// the difference worked out on this machine; only then is it landed. The
// directory is copied once more and must read as was worked out.
//
// Where the latest changes cannot be read, the last readable moment is copied
// instead and nobody is let in on what it says: `closing` takes every seat,
// link and sign-in out but the verified ones, and whatever is still owed is
// marked failed rather than run a second time.
import { restored } from '@yaks/durable-object/snapshot'
import { pause } from '@yaks/fp'
import type { Bundle } from '@yaks/graph'
import type { Driver } from '@yaks/sql'
import type { DirectoryAsk, DirectoryWords } from './held-directory.ts'
import {
  type Changes,
  changes,
  closing,
  type Copy,
  replay,
  stepsOf,
  tallied,
} from './reconcile.ts'
import { RESTORE_PATH } from './restore-door.ts'
import { type Owed, owedIn } from './restore-settle.ts'
import { stagedStore } from './restore-stores.ts'

/** Ask the held directory, or throw what it refused. */
export type HeldDoor = (ask: DirectoryAsk) => Promise<Response>

/** The held Worker's door, by its origin and RESTORE_KEY. */
export let heldDoor = (
  { origin, key, fetch: go = fetch }: {
    origin: string
    key: string
    fetch?: typeof fetch
  },
): HeldDoor =>
async (ask) => {
  let answer = await go(new URL(RESTORE_PATH + 'directory', origin), {
    method: 'POST',
    headers: { authorization: `Bearer ${key}` },
    body: JSON.stringify(ask),
    redirect: 'error',
  })
  if (answer.ok) return answer
  throw new Error(
    `${ask.op} answered ${answer.status}: ${
      (await answer.text()).slice(0, 500)
    }`,
  )
}

export type Recovering = {
  door: HeldDoor
  words: DirectoryWords
  /** an empty private database for each copy, by name */
  open: (name: string) => Driver
  /** where the directory goes back to */
  bookmark: string
  /** the bookmark of the later file, where an earlier run already put the
   * directory back: the `from` of that run's first restore */
  later?: string
  /** set where the file as it stands cannot be read */
  unread?: {
    /** a bookmark from before the damage, whose file still reads */
    readable: string
    /** seats and credentials somebody has verified since */
    verified?: readonly string[]
  }
  /** whether to land what was found */
  agree: (found: Plan) => Promise<boolean>
  told?: (step: string, ms: number) => void
  wait?: (ms: number) => Promise<unknown>
}

/** What is about to be landed. */
export type Plan = {
  changes: ReturnType<typeof tallied>
  /** access taken out until it is verified, as it stood */
  held: Bundle[]
  /** what is still owed: it runs once the hold is lifted, or is marked failed
   * where the latest changes could not be read */
  owed: Owed[]
}

let still = (c: Changes): boolean =>
  ![c.born, c.put, c.deleted, c.erased, c.dropped, c.passed]
    .some((all) => all.length)

/** Put the held directory back to `bookmark` with every change since that can
 * be read. Answers undefined where `agree` declined: the directory then stands
 * at the bookmark, still held, and stays closed if the hold is lifted. */
export let recoverHeld = async (
  { door, words, open, bookmark, later, unread, agree, told, wait = pause }:
    Recovering,
): Promise<(Plan & { from: string }) | undefined> => {
  let timed = async <T>(step: string, work: () => Promise<T>): Promise<T> => {
    let began = performance.now()
    let out = await work()
    told?.(step, Math.round(performance.now() - began))
    return out
  }
  let stands = async (): Promise<{ instance: string; marked: boolean }> =>
    await (await door({ op: 'bookmark' })).json()
  let rewind = (to: string) =>
    timed('rewind', async () => {
      let was = await stands()
      let { from } = await (await door({ op: 'rewind', bookmark: to })).json()
      for (let i = 0; i < 60; i++) {
        await wait(500)
        // The restart cuts off whatever call meets it.
        let now = await stands().catch(() => was)
        if (now.instance == was.instance) continue
        if (!now.marked) {
          throw new Error('the file put back could not be marked unreconciled')
        }
        return String(from)
      }
      throw new Error('the directory did not restart at the bookmark')
    })
  let copy = (name: string): Promise<Copy> =>
    timed(`copy ${name}`, async () => {
      let sql = open(name)
      let { body } = await door({ op: 'copy' })
      await restored(sql, body!)
      return { sql, graph: stagedStore(sql, () => words(sql)).graph() }
    })

  let start = unread?.readable ?? later
  // Put back already, the file as it stands is not the later one: compared
  // with itself it would show no change, and every later one would be lost.
  if (!start && (await (await door({ op: 'bookmark' })).json()).closed) {
    throw new Error(
      'the directory was already put back and not reconciled: name the bookmark of its later file',
    )
  }
  let from = start ? await rewind(start) : ''
  let now = await copy('now')
  let back = await rewind(bookmark)
  let was = await copy('was'), want = await copy('want')
  let found = await timed('compare', () => changes(was, now))
  await timed('replay here', () => replay(want.graph, found))
  let missed = await timed('check here', () => changes(want, now))
  if (!still(missed)) {
    throw new Error(
      `the replay does not read as the later copy did: ${
        JSON.stringify(tallied(missed))
      }`,
    )
  }
  let owed = await owedIn(want.graph, Date.now()), held: Bundle[] = []
  if (unread) {
    let closed = await closing(want, unread.verified)
    held = closed.held
    await replay(want.graph, closed.changes)
    for (let { settle } of owed) {
      await want.graph.apply(settle, { trusted: true })
    }
    found = await timed('compare closed', () => changes(was, want))
  }
  let plan = { changes: tallied(found), held, owed }
  if (!await agree(plan)) return
  await timed('land', async () => {
    let steps = stepsOf(found)
    for (let i = 0; i < steps.length; i += 5) {
      await door({ op: 'land', steps: steps.slice(i, i + 5) })
    }
  })
  let done = await copy('done')
  let left = await timed('check', () => changes(done, want))
  if (!still(left)) {
    throw new Error(
      `the directory differs from what was checked: ${
        JSON.stringify(tallied(left))
      }`,
    )
  }
  // Only a directory that reads as it was checked is opened.
  await door({ op: 'finish' })
  return { ...plan, from: later ?? (from || back) }
}
