// An app's calls out, over a network that answers what each test scripts.
import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { within } from '@yaks/workerd/defects'
import { type Lent, outbounds } from './outbound.ts'

type Env = Parameters<Lent<Record<never, never>>['ctxOf']>[0]

let calling = async (fetch: () => Promise<Response>) => {
  let filed: Bundle[] = []
  let { outbound } = outbounds({
    ctxOf: () => ({ fetch }),
  } as unknown as Lent<Env>)
  let env = {
    ERRORS: {
      send: (rows: Bundle[]) => {
        filed.push(...rows)
        return Promise.resolve()
      },
    },
  }
  let ended = await within(env, {}, () =>
    outbound(
      new Request('https://api.ada.example/orders', { method: 'POST' }),
      {} as Env,
      { app: 'app', level: 'editor', person: null },
    )).catch((e) => e)
  return { ended, filed }
}

test('an app hears the host it chose fail as its own fetch would, and the platform files no bug', async () => {
  let down = new TypeError('Network connection lost.')
  let { ended, filed } = await calling(() => Promise.reject(down))
  equal([ended === down, filed.length], [true, 0])
  let answered = await calling(() =>
    Promise.resolve(new Response('theirs', { status: 500 }))
  )
  equal([await answered.ended.text(), answered.filed.length], ['theirs', 0])
})
