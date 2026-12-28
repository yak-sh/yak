// This host uses the real Operator doors and gives its tests direct control of
// the model and effects, without running a Durable Object or a kernel server.
import { assertEquals } from '@std/assert'
import { queryMemory } from '@yaks/durable-object'
import { storeDoor } from '@yaks/operator/operator-api'
import { drain } from '@yaks/operator/operator-drain'
import { conversationRead, operatorFrames } from '@yaks/operator/operator-host'
import { kernelDoor } from '@yaks/operator/operator-kernel-door'
import { personDoor } from '@yaks/operator/operator-person-door'
import { threadChat } from '@yaks/operator/operator-replies'
import { kernelOnly, SPACE } from '@yaks/operator/operator-seat'
import type { OperatorStore } from '@yaks/operator/operator-store'
import {
  acting,
  updating as updatingWith,
} from '@yaks/operator/operator-updates-act'
import { workerAsked, workerDoor } from '@yaks/operator/operator-worker-door'
import { chatWork } from '@yaks/operator/testing-conversations'
import { refusing } from '@yaks/workerd/defects'
import type { Held } from './build-door.ts'
import { attachmentTools, giving, handleChannels } from './channels-host.ts'
import { directoryOf } from './directory.ts'
import type { Env } from './env.ts'
import { operatorPost } from './metered.ts'
import { channels, operatorDoors } from './operator-host.ts'
import { operating, type Options } from './operator-lent.ts'
import { operatorMemory } from './operator-memory-fixture.ts'
import { unwatched } from '../../packages/operator/testing-kernel.ts'

let needed = async () => (await import('./tools.ts')).needed

export let updating = (
  store: Parameters<typeof updatingWith>[0],
  held: Parameters<typeof updatingWith>[1],
  args: Parameters<typeof updatingWith>[2],
) => updatingWith(store, held, args, needed)

/** A hosted Operator's private graph, production HTTP doors and page frames. */
export let operatorService = (
  env: Env,
  held: Held,
  options: Options,
  store: OperatorStore = operatorMemory(undefined, {}, {
    operator: operatorPost(env),
  }),
) => {
  let frames = operatorFrames(store, (person) => operator.named(person))
  let pending: Promise<void>[] = []
  let operator = operating(store, env, {
    tools: attachmentTools(env),
    ...options,
    tell: (session) => void pending.push(frames.tell(session)),
    typing: (session, text) => void pending.push(frames.typing(session, text)),
  })
  handleChannels(operator, env)
  let work = () => Promise.resolve(operator)
  let seat = (space: string, person: string, administrative: boolean) =>
    directoryOf(env.STORE).seat(space, person, administrative)
  store.lend(operatorDoors(env, store, work, undefined, { seat }))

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
      give: () => Promise.resolve(giving(operator, env)),
      settle: (operator, session) => chatWork(operator, env.CLOCK)(session),
    },
    armed,
    seat,
    reads,
    threaded: (space) => threadChat(env.OPERATOR_THREAD_SPACES, space),
    draw: (read, held, args, threaded, paint) =>
      conversationRead(read, held, args, threaded, paint, channels),
    assets: env.ASSETS,
    update: (store, held, args) => acting(store, held, args, needed),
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
  let binding: Env['BUILDER'] = {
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
      let { digestOf } = await import('@yaks/operator/operator-approval-card')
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
