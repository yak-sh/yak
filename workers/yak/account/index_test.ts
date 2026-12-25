// The directory, yak-account and the kernel's `Account`, each reached only as
// its binding reaches it: a paid domain is registered and attached.
import { line } from '@yaks/query'
import { delivered } from '@yaks/stripe/testing'
import { equal, test, until } from '@yaks/testing'
import { domainWork } from '../domain-work.ts'
import type { Env } from '../env.ts'
import {
  apexPost,
  fresh,
  onPlus,
  registered,
  seed,
  tagged,
  WEBHOOK_SECRET,
} from '../probe.ts'
import { meta } from '../speaks.ts'
import worker, { Room } from './index.ts'

type Bound = Parameters<typeof worker.fetch>[1]

test('a paid domain is registered and attached by yak-account', async () => {
  let env!: Env
  let asked: string[] = []
  let k = await fresh({ CF_REGISTRAR_TOKEN: 'a-token' }, (given: Env) => {
    env = given
    let work = domainWork(env)
    let rooms = new Map<string, Room>()
    let bound = {
      STORE: env.STORE,
      ERRORS: env.ERRORS,
      ACCOUNT: {
        domain: (...args: Parameters<typeof work.domain>) => {
          asked.push(args[0])
          return work.domain(...args)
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
    env.ACCOUNT = {
      fetch: (request: Request) =>
        worker.fetch(request, bound, { waitUntil: () => {} }),
    } as unknown as Env['ACCOUNT']
  })
  let { eids } = await seed(k, [{ slug: 'bakery', apps: [] }])
  let space = eids.bakery, name = 'bakery-account.com'
  await onPlus(k, space)
  await delivered(
    apexPost(k),
    '/stripe/webhook',
    WEBHOOK_SECRET,
    'checkout.session.completed',
    {
      id: 'cs_account',
      livemode: true,
      mode: 'payment',
      payment_status: 'paid',
      client_reference_id: space,
      metadata: {
        ...tagged(space),
        domain: name,
        serves: space,
        cents: '1044',
        renews: '1044',
      },
    },
  )
  await until(async () =>
    (await meta(env).query(
      line`.domain_order.name=${name}&.domain_registered`,
    )).length > 0, { timeout: 5_000 })
  await k.settled()
  equal(Object.keys(await registered(k)), [name])
  equal(asked.filter((effect) => effect == 'register_domain').length, 1)
  let [host] = await meta(env).query(line`.hostname.name=${name}&?verified`)
  equal(!!host?.verified, true)
})
