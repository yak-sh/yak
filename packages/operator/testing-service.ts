// This host uses the real Operator doors and gives its tests direct control of
// the model and effects, without running a Durable Object or a kernel server.
import { assertEquals } from '@std/assert'
import { queryMemory } from '@yaks/durable-object'
import { storeDoor } from './operator-api.ts'
import { drain } from './operator-drain.ts'
import { conversationRead, operatorFrames } from './operator-host.ts'
import { kernelDoor } from './operator-kernel-door.ts'
import { personDoor } from './operator-person-door.ts'
import { kernelOnly, SPACE } from './operator-seat.ts'
import type { OperatorStore } from './operator-store.ts'
import { acting } from './operator-updates-act.ts'
import { workerAsked, workerDoor } from './operator-worker-door.ts'
import { chatWork } from './testing-conversations.ts'
import { refusing } from '@yaks/workerd/defects'
import type { Asker, Lent } from './routes.ts'
import type { Operator, Options } from './operator-runtime.ts'
import type { PersonLent } from './operator-person-door.ts'
import type { ChannelPictures } from './operator-host.ts'
import type { Namespace } from '@yaks/durable-object/door'
import type { Clock } from '@yaks/fp'
import { unwatched } from './testing-kernel.ts'

/** A hosted Operator's private graph, production HTTP doors and page frames. */
export let serviceOf = <E extends { CLOCK?: Clock }, C>(host: {
  operating(store: OperatorStore, env: E, options: Options<C>): Operator
  memory(env: E): OperatorStore
  attachments(env: E): Options<C>['tools']
  channels(operator: Operator, env: E): void
  give(
    operator: Operator,
    env: E,
  ): Awaited<ReturnType<NonNullable<PersonLent['kernel']>['give']>>
  seat(
    env: E,
    ...asked: Parameters<PersonLent['seat']>
  ): ReturnType<PersonLent['seat']>
  doors(
    env: E,
    store: OperatorStore,
    work: () => Promise<Operator>,
    seat: PersonLent['seat'],
  ): Lent
  pictures: ChannelPictures
  assets(env: E): PersonLent['assets']
  threaded(env: E, space: string): boolean
  needed: Parameters<typeof acting>[3]
}) =>
(
  env: E,
  held: Asker,
  options: Options<C>,
  store: OperatorStore = host.memory(env),
) => {
  let frames = operatorFrames(store, (person) => operator.named(person))
  let pending: Promise<void>[] = []
  let operator = host.operating(store, env, {
    tools: host.attachments(env),
    ...options,
    tell: (session) => void pending.push(frames.tell(session)),
    typing: (session, text) => void pending.push(frames.typing(session, text)),
  })
  host.channels(operator, env)
  let work = () => Promise.resolve(operator)
  let seat = (space: string, person: string, administrative: boolean) =>
    host.seat(env, space, person, administrative)
  store.lend(host.doors(env, store, work, seat))

  let read = { store, named: operator.named, door: storeDoor(store, {}) }
  let reads = queryMemory(() => store, (response, release) => {
    release()
    return response
  })
  let armed = () => undefined
  let people = personDoor({
    open: () => Promise.resolve(read),
    press: work,
    kernel: {
      work,
      give: () => Promise.resolve(host.give(operator, env)),
      settle: (operator, session) => chatWork(operator, env.CLOCK)(session),
    },
    armed,
    seat,
    reads,
    threaded: (space) => host.threaded(env, space),
    draw: (read, held, args, threaded, paint) =>
      conversationRead(read, held, args, threaded, paint, host.pictures),
    assets: host.assets(env),
    update: (store, held, args) => acting(store, held, args, host.needed),
    mentions: () => Promise.resolve(undefined),
    took: () => {},
  })
  let kernel = {
    open: () => Promise.resolve({ store, door: { reseat: () => {} } }),
    armed,
    arm: () => {},
    reads,
  }
  let fetch = async (req: Request) => {
    let shut = kernelOnly(req)
    if (shut) return shut
    let answer = await kernelDoor(req, kernel)
    if (answer) return answer
    assertEquals(req.headers.get(SPACE), held.space)
    if (workerAsked(req)) {
      return await workerDoor(store, req) ?? new Response(null, { status: 404 })
    }
    let path = new URL(req.url).pathname
    if (/^\/(result|operator)\//.test(path)) return await store.handler!(req)
    assertEquals(req.headers.get('x-yak-person'), held.person)
    try {
      return await people.answer(req, { arrived: Date.now(), cold: false })
    } catch (error) {
      return Response.json({
        error: 'Refused',
        message: error instanceof Error ? error.message : String(error),
      }, { status: refusing(error, { request: 'operator' }) })
    }
  }
  let binding: Namespace = {
    idFromName: (name) => name,
    get: (name) =>
      name == held.space ? { fetch } : {
        fetch: (req: Request) => {
          let signalled = unwatched(req)
          if (signalled) return Promise.resolve(signalled)
          assertEquals(name, held.space)
          return fetch(req)
        },
      },
  }
  return {
    binding,
    frames,
    operator,
    store,
    drain: async (until?: number) => {
      // An alarm slice can end with work due. Finish those slices before
      // the test reads the conversation.
      let next = await drain(store, until, operator.watching)
      while (next != null && next <= Date.now()) {
        next = await drain(store, undefined, operator.watching)
      }
      await Promise.all(pending.splice(0))
    },
    approve: async () => {
      let { digestOf } = await import('./operator-approval-card.ts')
      let waiting = await store.g.read('.operator_approval !verified')
      let rows = await store.g.get(waiting.map((r) => r.entity.eid))
      return Promise.all(rows.map((r) => {
        let a = r.operator_approval as Parameters<typeof digestOf>[0]
        return operator.approve(r.entity.eid, digestOf(a), {
          press: true,
          who: a.person,
        })
      }))
    },
  }
}
