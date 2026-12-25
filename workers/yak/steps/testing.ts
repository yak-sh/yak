// yak-steps bound to a test's platform as its binding reaches it, with its rooms
// in memory.
import type { AppAbout } from '@yaks/platform/app-letters'
import type { Env } from '../env.ts'
import { relayDoor } from '../relay-door.ts'
import { platform } from '../serving-probe.ts'
import worker, { Room } from './index.ts'

type Bound = Parameters<typeof worker.fetch>[1]

/** Bind yak-steps in `env`, before a store there is composed. `heard` is told
 * of each effect the kernel is asked to run, and for which store. Answers a
 * wait for its rooms: whether any had worked since the last. A promise `heard`
 * answers that rejects first is the kernel going silent as the effect runs. */
export let bindSteps = (
  env: Env,
  heard: (effect: string, store: string) => void | Promise<never> = () => {},
): () => Promise<boolean> => {
  let rooms = new Map<string, Room>()
  let going = new Set<Promise<void>>(), rung = 0, waited = 0
  let bound = {
    STORE: env.STORE,
    ERRORS: env.ERRORS,
    STEPS: {
      effectFor: (
        ...said: Parameters<ReturnType<typeof relayDoor>['effectFor']>
      ) => {
        let silence = heard(said[1], (said[0] as AppAbout).store)
        let ran = relayDoor(env).effectFor(...said)
        return silence ? Promise.race([ran, silence]) : ran
      },
    },
    ROOMS: {
      idFromName: (name: string) => name,
      get: (id: unknown) => {
        let name = String(id), held = rooms.get(name)
        if (held) return held
        let kept = new Map<string, unknown>(), last = Promise.resolve()
        let room: Room = new Room({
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
        }, bound)
        rooms.set(name, room)
        return room
      },
    },
  } as unknown as Bound
  env.STEPS = {
    fetch: (request: Request) =>
      worker.fetch(request, bound, { waitUntil: () => {} }),
  } as unknown as Env['STEPS']
  return async () => {
    while (going.size) await Promise.all(going)
    let worked = rung != waited
    waited = rung
    return worked
  }
}

/** A test's platform whose app stores leave yak-steps its work, and whose
 * `settled` waits for that too. */
export let stepped = (
  vars: Partial<Env> = {},
  heard?: (effect: string, store: string) => void,
): ReturnType<typeof platform> => {
  let p = platform(vars)
  let rooms = bindSteps(p.env, heard)
  let settled = p.settled
  p.settled = async () => {
    do await settled()
    while (await rooms())
  }
  return p
}
