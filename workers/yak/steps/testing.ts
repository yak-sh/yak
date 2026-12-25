// yak-steps bound to a test's platform as its binding reaches it, with its rooms
// in memory.
import type { AppAbout } from '@yaks/platform/app-letters'
import type { Env } from '../env.ts'
import { relayDoor } from '../relay-door.ts'
import worker, { Room } from './index.ts'

type Bound = Parameters<typeof worker.fetch>[1]

/** Bind yak-steps in `env`, before a store there is composed. `heard` is told
 * of each effect the kernel is asked to run, and for which store. */
export let bindSteps = (
  env: Env,
  heard: (effect: string, store: string) => void = () => {},
): void => {
  let rooms = new Map<string, Room>()
  let bound = {
    STORE: env.STORE,
    ERRORS: env.ERRORS,
    STEPS: {
      effectFor: (
        ...said: Parameters<ReturnType<typeof relayDoor>['effectFor']>
      ) => {
        heard(said[1], (said[0] as AppAbout).store)
        return relayDoor(env).effectFor(...said)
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
              last = last.then(() => room.alarm())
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
}
