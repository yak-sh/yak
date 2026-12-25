// Every worker a store leaves its effects to, bound to a test's platform as its
// bindings reach it, with its rooms in memory. Each one's code is loaded by its
// first ring, so a test that owes nothing pays for none.
import { handing } from '@yaks/mail/handed'
import { handing as texting } from '@yaks/phone/handed'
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
      let [{ platformPost }, { appLetters }, { phoneAt }, { Unsent }] =
        await Promise.all([
          import('./post.ts'),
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
      let [{ appUpkeep, kills, pages, seats, trash, upkeep }, { relayDoor }] =
        await Promise.all([import('./upkeep.ts'), import('./relay-door.ts')])
      return {
        UPKEEP: {
          ...upkeep(env),
          ...trash(env),
          ...kills(env),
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

// A Worker's rooms, each working through its own alarm one turn at a time.
let rooms = (
  make: (ctx: never) => Held,
  hold: (work: Promise<void>) => void,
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
            hold(last = last.then(() => room.alarm()))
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
 * keeps the platform open for what a ring leaves running. */
export let bellsOf = (
  env: () => Env,
  hold: (work: Promise<void>) => void,
): Pick<Env, Bell> => {
  let bell = ([name, { load, bound }]: [string, typeof staff[Bell]]) => {
    let ready: Promise<(request: Request) => Promise<Response>> | undefined
    let start = async () => {
      let [made, lent] = await Promise.all([load(), bound(env())])
      let { default: worker, Room } = made as Worker
      let own = Object.assign(Object.create(env()), lent)
      if (Room) own.ROOMS = rooms((ctx) => new Room(ctx, own as never), hold)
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
