// How many times each of OpenAI's doors sends when the connection drops.
import { system } from '@yaks/fp'
import { equal, test } from '@yaks/testing'
import { batches } from './batches.ts'
import { completions } from './completions.ts'
import { OPENAI } from './credential.ts'
import { described } from './info.ts'
import { listing } from './list.ts'
import { orgRead } from './organization.ts'
import { projectKey } from './project-keys.ts'
import { transport } from './transport.ts'

let clock = { ...system, pause: () => Promise.resolve() }
let sends = async (
  door: (
    send: typeof fetch,
    heard: { clock: typeof clock; observe: () => void },
  ) => Promise<unknown>,
) => {
  let sent = 0, counted = 0
  await door(
    () => (sent++, Promise.reject(new TypeError('reset'))),
    { clock, observe: () => void counted++ },
  ).catch(() => {})
  equal(counted, sent)
  return sent
}
let one = [{ id: 'a', model: 'm', system: 's', text: 't', max: 1 }]
let run = { model: 'm', input: [] }
let over = (fetch: typeof globalThis.fetch, heard: object) =>
  transport({ credentials: { get: () => ({ token: 'k' }) }, fetch, ...heard })

test('what makes or pays for something is sent once', async () => {
  equal(
    [
      await sends((fetch, heard) =>
        batches({ key: () => 'k', fetch, ...heard }).submit(one)
      ),
      await sends((fetch, heard) =>
        completions(
          { url: 'http://m.test/v1', name: 'm' },
          fetch,
          heard.observe,
        )(
          {},
        )
      ),
      await sends((fetch, heard) =>
        projectKey('k', 'proj_1', 'n', fetch, heard.observe)
      ),
      await sends((fetch, heard) =>
        over(fetch, heard).run(run, { submit: () => {} })
      ),
    ],
    [1, 1, 1, 1],
  )
})

test('a read is sent again as often as its operation declares', async () => {
  equal(
    [
      await sends((fetch, heard) =>
        batches({ key: () => 'k', fetch, ...heard }).ended('b')
      ),
      await sends((fetch, heard) => orgRead('k', 'costs', [], fetch, heard)),
      await sends((fetch, heard) => described({ name: 'm' }, fetch, heard)),
      await sends((fetch, heard) => over(fetch, heard).get('r')),
      await sends((fetch, heard) =>
        listing({ token: 'k', base: OPENAI }, fetch, undefined, {}, {
          pause: clock.pause,
          observe: heard.observe,
        })
      ),
      await sends((fetch, heard) => over(fetch, heard).run(run)),
    ],
    [2, 2, 2, 2, 3, 3],
  )
})
