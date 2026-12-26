// yak-account and yak-upkeep bound to a test's kernel as their bindings reach
// them, with their rooms in memory: what the directory's writes owe is done
// through the worker, the store's door and the kernel's entrypoint.
import account, { Room as AccountRoom } from './account/index.ts'
import { connectionWork } from './connection-work.ts'
import { domainWork } from './domain-work.ts'
import type { Env } from './env.ts'
import { fresh, type Kernel } from './probe.ts'
import { relayDoor } from './relay-door.ts'
import {
  appUpkeep,
  backups,
  kills,
  pages,
  seats,
  trash,
  upkeep,
} from './upkeep.ts'
import worker, { Room as UpkeepRoom } from './upkeep/index.ts'

type Working = { fetch(request: Request): Promise<Response> }
type Held = Working & { alarm(): Promise<void> }
type Ctx = ConstructorParameters<typeof UpkeepRoom>[0]

/** A worker's rooms in memory. `worked` waits for them, and answers whether any
 * had worked since the last wait. */
export let roomsOf = (make: (ctx: Ctx) => Held) => {
  let rooms = new Map<string, Held>()
  let going = new Set<Promise<void>>(), rung = 0, waited = 0
  return {
    ROOMS: {
      idFromName: (name: string) => name,
      get: (id: unknown) => {
        let name = String(id), held = rooms.get(name)
        if (held) return held
        let kept = new Map<string, unknown>(), last = Promise.resolve()
        let room = make({
          storage: {
            get: <T>(key: string) => Promise.resolve(kept.get(key) as T),
            put: (key, value) => Promise.resolve(void kept.set(key, value)),
            setAlarm: () => {
              rung++
              let work = last = last.then(() => room.alarm())
              going.add(work)
              let over = () => void going.delete(work)
              work.then(over, over)
              return Promise.resolve()
            },
          },
        })
        rooms.set(name, room)
        return room
      },
    },
    worked: async () => {
      while (going.size) await Promise.all(going)
      let did = rung != waited
      waited = rung
      return did
    },
  }
}

/** Bind both workers in `env`, before its directory is composed. `heard` is
 * told of each effect the kernel is asked to do for the directory by name.
 * Answers a wait for their rooms, as {@link roomsOf}'s `worked`. */
export let bindStaff = (
  env: Env,
  heard: (effect: string) => void = () => {},
): () => Promise<boolean> => {
  let domains = domainWork(env), connections = connectionWork(env)
  let door = relayDoor(env)
  let relay = {
    ...door,
    effect: (...said: Parameters<typeof door.effect>) => {
      heard(said[0])
      return door.effect(...said)
    },
  }
  let accounts = {
    STORE: env.STORE,
    ERRORS: env.ERRORS,
    ACCOUNT: {
      ...relay,
      domain: (...said: Parameters<typeof domains.domain>) => {
        heard(said[0])
        return domains.domain(...said)
      },
      connection: (...said: Parameters<typeof connections.connection>) => {
        heard(said[0])
        return connections.connection(...said)
      },
      bind: (...said: Parameters<typeof connections.bind>) => {
        heard('bind_connections')
        return connections.bind(...said)
      },
    },
  } as unknown as Parameters<typeof account.fetch>[1]
  let upkeeps = {
    STORE: env.STORE,
    BUILDER: env.BUILDER,
    ERRORS: env.ERRORS,
    UPKEEP: {
      ...upkeep(env),
      ...trash(env),
      ...kills(env),
      ...backups(env),
      ...pages(env),
      ...seats(env),
      ...appUpkeep(env),
      ...relay,
    },
  } as unknown as Parameters<typeof worker.fetch>[1]
  let one = roomsOf((ctx) => new AccountRoom(ctx, accounts))
  let two = roomsOf((ctx) => new UpkeepRoom(ctx, upkeeps))
  Object.assign(accounts, { ROOMS: one.ROOMS })
  Object.assign(upkeeps, { ROOMS: two.ROOMS })
  let ctx = { waitUntil: () => {} }
  Object.assign(env, {
    ACCOUNT: { fetch: (r: Request) => account.fetch(r, accounts, ctx) },
    UPKEEP: { fetch: (r: Request) => worker.fetch(r, upkeeps, ctx) },
  })
  return async () => {
    let did = [await one.worked(), await two.worked()]
    return did.includes(true)
  }
}

/** Leave a platform's directory work to both workers, before its directory is
 * composed, and have its `settled` wait for that too. */
export let staff = <P extends { env: Env; settled: () => Promise<void> }>(
  p: P,
  heard?: (effect: string) => void,
): P => {
  let worked = bindStaff(p.env, heard)
  let { settled } = p
  return Object.assign(p, { settled: settling(settled, worked) })
}

let settling =
  (settled: () => Promise<void>, worked: () => Promise<boolean>) =>
  async () => {
    do await settled()
    while (await worked())
  }

/** A test's own kernel (./probe.ts `fresh`) whose directory leaves both workers
 * their work, and whose `settled` waits for that too. */
export let staffed = async (
  vars: Parameters<typeof fresh>[0] = {},
  prepare?: (env: Env) => void,
  heard?: (effect: string) => void,
): Promise<Kernel> => {
  let worked!: () => Promise<boolean>
  let k = await fresh(vars, (env) => {
    prepare?.(env)
    worked = bindStaff(env, heard)
  })
  return Object.assign(k, { settled: settling(k.settled, worked) })
}
