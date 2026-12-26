import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { Unsent } from '@yaks/host/senders'
import { lineAnswering } from './app-line.ts'

let LINE = '+12695550199'

let asked = async (
  role: string | null,
  { sent = true, down = false } = {},
) => {
  let answer = lineAnswering(() =>
    Promise.resolve({
      accountFor: () =>
        Promise.resolve({
          sent: (since: string) =>
            down
              ? Promise.reject(new Unsent('down'))
              : Promise.resolve([{ id: 'a', at: since }]),
        }),
      campaignOf: () => Promise.resolve(null),
    } as unknown as Awaited<
      ReturnType<Parameters<typeof lineAnswering>[0]>
    >)
  )
  let res = await answer(
    {
      req: new Request('https://a.test/api/line' + (sent ? '?sent' : '')),
      env: { CLOCK: { now: () => Date.parse('2026-11-02T00:00:00Z') } },
      path: '/line',
      space: {},
      app: { access: 'private', phone: LINE },
      who: { role },
      refuse: () => new Response('null', { status: 401 }),
      json: (status: number) => new Response('null', { status }),
    } as unknown as Parameters<typeof answer>[0],
  )
  return [res!.status, await res!.json()]
}

test('the line is told to readers, and its last day of texts only to writers', async () => {
  assertEquals(await asked('editor'), [200, {
    number: LINE,
    sent: [{ id: 'a', at: '2026-11-01T00:00:00.000Z' }],
  }])
  assertEquals(await asked('viewer', { sent: false }), [200, {
    number: LINE,
    campaign: null,
  }])
  assertEquals((await asked('viewer'))[0], 401)
  assertEquals((await asked(null, { sent: false }))[0], 401)
  assertEquals((await asked('editor', { down: true }))[0], 503)
})
