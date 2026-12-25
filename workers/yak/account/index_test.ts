// The directory, yak-account and the kernel's `Account`, each reached only as
// its binding reaches it: a paid domain is registered and attached.
import { line } from '@yaks/query'
import { delivered } from '@yaks/stripe/testing'
import { equal, test, until } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { KERNEL } from '@yaks/store/meta'
import { connectionWork } from '../connection-work.ts'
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

test('yak-account registers and attaches a paid domain, and keeps connections', async () => {
  let env!: Env
  let asked: string[] = []
  // A deploy of its own, so the directory owes its start-up work here.
  let k = await fresh({
    CF_REGISTRAR_TOKEN: 'a-token',
    CF_VERSION_METADATA: { id: mint() },
  }, (given: Env) => {
    env = given
    let work = domainWork(env), connections = connectionWork(env)
    let rooms = new Map<string, Room>()
    let bound = {
      STORE: env.STORE,
      ERRORS: env.ERRORS,
      ACCOUNT: {
        domain: (...args: Parameters<typeof work.domain>) => {
          asked.push(args[0])
          return work.domain(...args)
        },
        connection: (...args: Parameters<typeof connections.connection>) => {
          asked.push(args[0])
          return connections.connection(...args)
        },
        bind: connections.bind,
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

  // What the directory owes as it starts, then a connection's death.
  await until(() => asked.includes('integration_install'), { timeout: 5_000 })
  await k.settled()
  let built = await meta(env).query(line`.integration.built=true&.limit=1`)
  equal(built.length, 1)
  let connection = { entity: { eid: mint() } }
  await meta(env).apply([{
    ...connection,
    connection: {
      owner: space,
      integration: (built[0].integration as { name: string }).name,
    },
  }], KERNEL)
  await meta(env).apply([{ ...connection, tombstone: {} }], KERNEL)
  await until(() => asked.includes('connection_gone'), { timeout: 5_000 })
  // Its run is erased once the worker's answer lands.
  await until(
    async () =>
      !(await meta(env).query(line`.effect.handler=connection_gone`)).length,
    {
      timeout: 5_000,
    },
  )
  await k.settled()
})
