import { equal, test } from '@yaks/testing'
import type { Door } from '@yaks/durable-object/door'
import { rtcDoor, type RtcEnv } from './app-rtc.ts'

// What the door answers before any call reaches Realtime.
let asked = async (
  who: { role: string | null; person: string | null },
  { on = true, open = false, room = true, path = '/rtc/sessions/new' } = {},
) => {
  let answer = rtcDoor<RtcEnv>({
    store: () => ({ consume: () => Promise.resolve(open) }) as unknown as Door,
    directory: () => {
      throw new Error('no directory')
    },
    ledger: () => {
      throw new Error('no ledger')
    },
  })
  let res = await answer(
    {
      req: new Request('https://a.test/api' + path, { method: 'POST' }),
      env: {
        ...on ? { REALTIME_APP: 'app', REALTIME_TOKEN: 'a-token' } : {},
        RTC_RATE: { limit: () => Promise.resolve({ success: room }) },
      },
      path,
      space: { slug: 'ada' },
      app: { eid: 'an app', access: 'open' },
      who,
      refuse: () => new Response('not_a_writer', { status: 401 }),
      json: (status: number, code: string) => new Response(code, { status }),
    } as unknown as Parameters<typeof answer>[0],
  )
  return res && [res.status, await res.text()]
}

test('the voice rooms door says who may knock', async () => {
  let guest = { role: null, person: null }
  let visitor = { role: null, person: 'a person' }
  equal(await asked(guest, { path: '/line' }), null)
  equal(await asked(guest, { on: false }), [503, 'voice_off'])
  equal(await asked(guest), [401, 'not_a_writer'])
  equal(await asked(visitor), [403, 'not_a_member'])
  equal(await asked(visitor, { open: true, room: false }), [
    429,
    'too_many_requests',
  ])
})
