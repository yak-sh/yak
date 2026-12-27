// Who a store tells of its commits: the stores whose pages watch the words its
// app homes, by name, and the Operators whose subscriptions watch the app, by
// space. Each is remembered when it is heard asking, and forgotten once it
// answers that nobody there watches any more.
import type { Reached } from '@yaks/api/reached'
import type { Read, Write } from './app-declarations.ts'

/** Who a commit is told to. */
export type Listening = 'borrowers' | 'operators'

/** What a host lends to tell a store's commits. */
export type HeraldHost = {
  read: Read
  write: Write
  /** how each kind of listener is told, where the host can reach it */
  tells: () => Partial<Record<Listening, (id: string) => Promise<Response>>>
  /** wakes this store's own watches */
  feed: () => void
  /** runs the telling a beat later */
  later: (run: () => void) => void
  /** work no request waits for */
  wait: (work: Promise<void>) => void
  failed: (error: unknown) => void
}

export type Heralds = {
  /** who is told, as the store keeps them */
  told: (list: Listening) => string[]
  /** `id` asked a read it watches: it is told of the next commit */
  heed: (list: Listening, id: string) => void
  /** a commit, told a beat later, so a burst of commits is told once and the
   * write that made it never waits on the telling */
  herald: () => void
}

export let heralding = (host: HeraldHost): Heralds => {
  // Who was heard asking when (a count, not a clock, which stands still in
  // an object), so one that answered nobody watches is forgotten only if it
  // asked nothing since it was told.
  let heeded = new Map<string, number>()
  let heeds = 0
  let telling = false

  let told = (list: Listening): string[] => JSON.parse(host.read(list) ?? '[]')

  let heed = (list: Listening, id: string) => {
    heeded.set(`${list} ${id}`, ++heeds)
    let held = told(list)
    if (!held.includes(id)) {
      host.write(list, JSON.stringify([...held, id].sort()))
    }
    host.feed()
  }

  let tellAll = async (
    list: Listening,
    tell: (id: string) => Promise<Response>,
  ) => {
    let gone = await Promise.all(
      told(list).map(async (id) => {
        let asked = heeded.get(`${list} ${id}`)
        let r = await tell(id)
        await r.body?.cancel()
        return [410, 404].includes(r.status) &&
            heeded.get(`${list} ${id}`) == asked
          ? id
          : null
      }),
    )
    let left = told(list).filter((id) => !gone.includes(id))
    if (left.length < told(list).length) {
      host.write(list, JSON.stringify(left))
    }
  }

  let herald = () => {
    let tells = Object.entries(host.tells()) as [
      Listening,
      (id: string) => Promise<Response>,
    ][]
    if (telling || !tells.some(([list]) => told(list).length)) return
    telling = true
    host.wait(
      new Promise<void>((done) =>
        host.later(() => {
          telling = false
          Promise.all(tells.map(([list, tell]) => tellAll(list, tell)))
            .catch(host.failed).finally(done)
        })
      ),
    )
  }

  return { told, heed, herald }
}

/** What a host lends to hear that a word it borrows moved at its home. */
export type HomeHeardHost = {
  /** the watches across homes, main's and each open branch's */
  watches: () => Promise<(Reached | undefined)[]>
  /** whether a branch's sockets stand, which keep the home telling */
  branched: () => boolean
  /** keeps the object running until work ends */
  keep: (work: Promise<unknown>) => void
}

/** A home's word moved: every page watching a line across homes is answered
 * again. Nobody watching here is said with 410, so the home stops telling. */
export let homeHeard = async (host: HomeHeardHost): Promise<Response> => {
  let watching = (await host.watches())
    .filter((one): one is Reached => !!one?.watching())
  for (let one of watching) host.keep(Promise.resolve(one.hear()))
  let held = watching.length || host.branched()
  return new Response(null, { status: held ? 204 : 410 })
}
