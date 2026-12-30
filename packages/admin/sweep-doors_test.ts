// The platform owner's sweep doors: who they answer, and with what.
import { equal, test } from '@yaks/testing'
import {
  IDLE_PATH,
  SWEEP_PATHS,
  sweepDoor,
  type SweepHost,
} from './sweep-doors.ts'

let ask = async (role: string | null, path: string, method = 'GET') => {
  let host = {
    directory: () => ({
      platform: () => Promise.resolve({ eid: 'p', slug: 'yak' }),
      role: () => Promise.resolve(role),
      all: () =>
        Promise.resolve([
          { eid: 'a', slug: 'idle', title: 'Idle' },
          { eid: 'b', slug: 'busy', title: 'Busy' },
        ]),
    }),
    who: async (_: Request, roleOf: (person: string) => Promise<unknown>) => ({
      person: 'ada',
      role: await roleOf('ada'),
    }),
    abandoned: () => Promise.resolve(['a']),
  } as unknown as SweepHost
  let res = await sweepDoor(
    new Request(`https://yaks.app${path}`, { method }),
    host,
  )
  return { status: res.status, body: await res.json() }
}

test('every sweep door refuses anyone but an owner of the platform', async () => {
  for (let role of [null, 'editor']) {
    for (let path of SWEEP_PATHS) {
      let { status, body } = await ask(role, path)
      equal([path, status, body.error.code], [path, 403, 'not_owner'])
    }
  }
})

test('an owner reads the idle spaces, and only reads them', async () => {
  equal(await ask('owner', IDLE_PATH), {
    status: 200,
    body: [{ eid: 'a', slug: 'idle' }],
  })
  equal((await ask('owner', IDLE_PATH, 'POST')).status, 405)
})
