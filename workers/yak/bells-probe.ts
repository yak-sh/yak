// Every worker a store leaves its effects to, bound to a test's platform as its
// bindings reach it, with its rooms in memory. Each one's code is loaded by its
// first ring, so a test that owes nothing pays for none.
import { AsyncLocalStorage } from 'node:async_hooks'
import type { Handlers } from '@yaks/effects'
import { remote, worker } from '@yaks/effects/work'
import { handing } from '@yaks/mail/handed'
import { handing as texting } from '@yaks/phone/handed'
import type { Go } from '@yaks/tools/over'
import type { bells } from './config.ts'
import type { Env } from './env.ts'

type Ctx = { waitUntil(work: Promise<unknown>): void }
type Working = { fetch(r: Request, env: never, ctx: Ctx): Promise<Response> }
type Held = { fetch(r: Request): Promise<Response>; alarm(): Promise<void> }
type Worker = {
  default: Working
  Room?: new (ctx: never, env: never) => Held
}
type Bell = typeof bells[keyof typeof bells]

// What each Worker is bound to beside what the kernel is: the kernel's private
// entrypoints (facets/kernel-worker.ts), by the names its wrangler.toml gives.
let staff: Record<Bell, {
  load: () => Promise<unknown>
  bound: (env: Env) => Promise<object>
}> = {
  LETTERS: {
    load: () => import('./letters/index.ts'),
    bound: async (env) => {
      let [
        { platformPost },
        { appLetters, spaceLetters },
        { phoneAt },
        { Unsent },
      ] = await Promise.all([
        import('./mail-host.ts'),
        import('./metered.ts'),
        import('./phones.ts'),
        import('@yaks/host/senders'),
      ])
      let phone = async () => {
        let found = await phoneAt(env)
        if (!found) throw new Unsent('waiting for a configured phone')
        return found
      }
      return {
        MAIL: handing(platformPost(env)),
        TEXTS: texting({
          send: async (text) => await (await phone()).send(text),
          went: async (text, since) =>
            await (await phone()).went?.(text, since) ?? null,
        }),
        APP_LETTERS: await appLetters(env),
        SPACE_LETTERS: await spaceLetters(env),
      }
    },
  },
  GIT_RINGS: {
    load: () => import('./git/index.ts'),
    bound: () => Promise.resolve({}),
  },
  BUILD: {
    load: () => import('./build/index.ts'),
    bound: async (env) => {
      let { answering } = await import('./remake.ts')
      return {
        REMAKES: {
          remake: (job: Parameters<typeof answering>[1]) => answering(env, job),
        },
      }
    },
  },
  UPKEEP: {
    load: () => import('./upkeep/index.ts'),
    bound: async (env) => {
      let [
        { appUpkeep, backups, kills, pages, seats, trash, upkeep },
        { relayDoor },
      ] = await Promise.all([import('./upkeep.ts'), import('./relay-door.ts')])
      return {
        UPKEEP: {
          ...upkeep(env),
          ...trash(env),
          ...kills(env),
          ...backups(env),
          ...pages(env),
          ...seats(env),
          ...relayDoor(env),
          ...appUpkeep(env),
        },
      }
    },
  },
  ACCOUNT: {
    load: () => import('./account/index.ts'),
    bound: async (env) => {
      let [{ domainWork }, { connectionWork }, { relayDoor }] = await Promise
        .all([
          import('./domain-work.ts'),
          import('./connection-work.ts'),
          import('./relay-door.ts'),
        ])
      return {
        ACCOUNT: {
          ...domainWork(env),
          ...connectionWork(env),
          ...relayDoor(env),
        },
      }
    },
  },
  STEPS: {
    load: () => import('./steps/index.ts'),
    bound: async (env) => ({
      STEPS: (await import('./relay-door.ts')).relayDoor(env),
    }),
  },
}

type Event = ReturnType<typeof AsyncLocalStorage.snapshot>

// A Worker's rooms, each working through its own alarm one turn at a time.
let rooms = (
  make: (ctx: never) => Held,
  hold: (work: Promise<void>) => void,
  event: Event,
) => {
  let made = new Map<string, Held>()
  return {
    idFromName: (name: string) => name,
    get: (id: unknown) => {
      let name = String(id), held = made.get(name)
      if (held) return held
      let kept = new Map<string, unknown>(), last = Promise.resolve()
      let room = make({
        storage: {
          get: (key: string) => Promise.resolve(kept.get(key)),
          put: (key: string, value: unknown) =>
            Promise.resolve(void kept.set(key, value)),
          setAlarm: () => {
            hold(last = last.then(() => event(() => room.alarm())))
            return Promise.resolve()
          },
        },
      } as never)
      made.set(name, room)
      return room
    },
  }
}

/** The bells of every worker over `env`, read as each is first rung. `hold`
 * keeps the platform open for what a ring leaves running, and `stores` is where
 * the workers find the stores that rang, if the kernel's own bindings lack them. */
export let bellsOf = (
  env: () => Env,
  hold: (work: Promise<void>) => void,
  stores: () => Env['STORE'] = () => env().STORE,
): Pick<Env, Bell> => {
  // A room's alarm is an event of its own: the platform's, never the ringing
  // request's.
  let event = AsyncLocalStorage.snapshot()
  let bell = ([name, { load, bound }]: [string, typeof staff[Bell]]) => {
    let ready: Promise<(request: Request) => Promise<Response>> | undefined
    let start = async () => {
      let [made, lent] = await Promise.all([load(), bound(env())])
      let { default: worker, Room } = made as Worker
      let own = Object.assign(Object.create(env()), { STORE: stores() }, lent)
      if (Room) {
        own.ROOMS = rooms((ctx) => new Room(ctx, own as never), hold, event)
      }
      let ctx: Ctx = { waitUntil: (work) => hold(work.then(() => {})) }
      return (request: Request) => worker.fetch(request, own as never, ctx)
    }
    return [name, {
      fetch: async (request: Request) =>
        await (await (ready ??= start()))(request),
    }]
  }
  return Object.fromEntries(
    (Object.entries(staff) as [string, typeof staff[Bell]][]).map(bell),
  ) as Pick<Env, Bell>
}

/** Bells for a store built on its own, with no kernel behind it: one worker that
 * runs the effects `handlers` has, given how it reaches the store. A ring
 * settles once they have run, so the store's own wait covers it. */
export let runningBells = (
  store: () => { fetch(request: Request): Promise<Response> },
  handlers: (go: Go, name: string) => Handlers,
): Pick<Env, Bell> => {
  let bell = {
    fetch: async (request: Request) => {
      let { name } = await request.json() as { name: string }
      let go = (path: string, init: RequestInit = {}) =>
        store().fetch(
          new Request(new URL(path, 'http://store'), {
            ...init,
            headers: {
              ...init.headers as Record<string, string>,
              'x-yak-kernel': '1',
              'x-store': name,
            },
          }),
        )
      await worker(
        remote(go, { query: '/query?trusted=1' }),
        handlers(go, name),
      )
        .work()
      return new Response(null, { status: 202 })
    },
  }
  return Object.fromEntries(
    Object.keys(staff).map((name) => [name, bell]),
  ) as unknown as Pick<Env, Bell>
}

/** {@link runningBells} whose worker takes the runs of `effects` and does
 * nothing for them. */
export let takingBells = (
  store: () => { fetch(request: Request): Promise<Response> },
  effects: string[],
  took: (effect: string) => void = () => {},
): Pick<Env, Bell> =>
  runningBells(
    store,
    () => Object.fromEntries(effects.map((e) => [e, () => took(e)])),
  )

/** What a new app store owes as it first starts. */
export let INSTALLS = ['builder_install', 'models_install']
