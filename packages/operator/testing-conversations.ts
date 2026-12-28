/** Drive the hosted Operator's conversation adapters in process. @module */
import type { Frame } from '@yaks/api'
import { type Clock, system } from '@yaks/fp'
import type { Bundle, Comp } from '@yaks/graph'
import { topOf } from '@yaks/session'
import { ended } from '@yaks/session/conversation-wait'
import { background, caught } from '@yaks/workerd/defects'
import { type Asker, storeDoor } from './operator-api.ts'
import { chat } from './operator-conversations.ts'
import { drain } from './operator-drain.ts'
import { attachedOf, type File } from './operator-files.ts'
import type { OperatorFrames } from './operator-host.ts'
import type { Listens } from './operator-listening.ts'
import { type Composed, own } from './operator-own.ts'
import { SYSTEM_CHANNELS } from './operator-source.ts'
import type { OperatorStore } from './operator-store.ts'
import { operatorTalk, type Told } from './operator-talk.ts'
import type { Space } from '@yaks/platform/directory-types'

/** The store's query door as `held` asks it, without a socket or object state. */
export let asking = (
  store: OperatorStore,
  held: Asker,
): (q: string) => Promise<unknown> => {
  let door = storeDoor(store, {})
  return async (q) => {
    let answer = await door.answer(
      new Request('https://builder/api/query', {
        method: 'POST',
        body: JSON.stringify({ q }),
      }),
      held,
    )
    if (!answer.ok) throw new Error(await answer.text())
    return answer.json()
  }
}

type Working = {
  store: OperatorStore
  watching?: Parameters<typeof drain>[2]
}

/** Drive the store’s alarm while the conversation’s turn is active. Wait no
 * longer than the Builder does; a turn not yet done can go on. */
export let chatWork = (
  operator: Working,
  clock: Clock = system,
): (session: string) => Promise<void> =>
async (session) => {
  let work = (async () => {
    for (;;) {
      let next = await drain(operator.store, undefined, operator.watching)
      if (next == null || await ended(operator.store.g, session)) return
      await new Promise<void>((ok) =>
        clock.after(Math.min(1000, Math.max(0, next - clock.now())), ok)
      )
    }
  })()
  background(
    work.catch((e) => caught(e, { request: 'operator run', session })),
  )
  let cancel = () => {}
  await Promise.race([
    work,
    new Promise<void>((done) => cancel = clock.after(25_000, done)),
  ]).finally(() => cancel())
}

/** Send words through the Operator’s native conversation tools and wait for
 * their reply. */
export let chatted = (
  operator: Parameters<typeof chat>[0] & Working,
  held: Parameters<Listens['chats']>[0],
  space: Space,
  args: Record<string, unknown>,
  clock?: Clock,
): ReturnType<typeof chat> =>
  chat(operator, held, space, args, chatWork(operator, clock))

/** Words given an Operator as its channels give them (without the channel’s
 * transport): to the person’s conversation or a task, via @yaks/session intake. */
export let askOperator = async (
  operator: Pick<Listens, 'listening' | 'tasking'>,
  held: Parameters<Listens['listening']>[0],
  space: Space,
  args: { say: string; task?: string },
  o: NonNullable<Parameters<Listens['listening']>[2]> & {
    task?: string
    files?: File[]
    request?: string
    call?: string
  } = {},
): Promise<{ task: string; session: string; input: string }> => {
  let task = args.task ?? o.task ?? ''
  let { say } = args, { files = [], request, call, channel } = o
  let open = task
    ? await operator.tasking(held, space, { ...o, task })
    : await operator.listening(held, space, o)
  let { input } = await open.give({
    session: open.session,
    id: request ?? crypto.randomUUID(),
    ...request ? { item: request } : {},
    body: say,
    by: held.person,
    source: '',
    files: files.map(attachedOf),
    ...channel
      ? { channel: { name: channel }, system: SYSTEM_CHANNELS.has(channel) }
      : {},
    ...call ? { with: { voice_call: { call } } } : {},
  }, { files, said: say })
  return { task, session: open.session, input }
}

/** A chat page's watch of `person`'s conversation `task` (none for a new
 * chat) with the Operator of `space`, on its `frames` (operator-host.ts
 * `operatorFrames`): every frame it heard, the steps among them (each a
 * step's frame, as the page hears it), and the words of a reply it heard
 * written. Steps are heard once it is `ready`. */
export let talking = (
  frames: Pick<OperatorFrames, 'talks'>,
  person: string,
  space: string,
  task?: string,
): {
  heard: Frame[]
  told: () => Told[]
  steps: () => NonNullable<Told['step']>[]
  typed: () => string
  ready: () => Promise<void>
  close: () => void
} => {
  let heard: Frame[] = []
  let ready = Promise.withResolvers<void>()
  let hear = (f: Frame) => {
    heard.push(f)
    ready.resolve()
  }
  frames.talks.open(
    hear,
    'talk',
    operatorTalk(space, task),
    { person },
  )
  let told = () =>
    heard.flatMap((f) => f.bundles ?? []).map((b) => b.operatorTalk as Told)
  return {
    heard,
    told,
    steps: () => told().flatMap((t) => t.step ? [t.step] : []),
    typed: () =>
      heard.flatMap((f) => f.transient ?? []).map((t) => t.text ?? '').join(
        '',
      ),
    ready: () => ready.promise,
    close: () => frames.talks.close(hear, 'talk'),
  }
}

/** One of @yaks/wake's tools as `person`'s turn in `session` holds it: the
 * store's composed tool, its answer applied as the turn's runner applies it. */
export let wakeCall = async (
  store: Composed,
  person: string,
  session: string,
  name: string,
  args: Comp = {},
): Promise<Bundle[]> => {
  let lent = {
    person,
    target: (from: string) => topOf(store.g, from),
    tool: (name: string) => ({ name }),
  }
  let { graph, tools } = own(store, { person, member: true }, {
    with: { '@yaks/wake': lent },
  })
  let tool = tools.find((t) => t.name == name)
  if (!tool) throw new Error(`The store composes no ${name}`)
  let made = await tool.run({
    entity: { eid: crypto.randomUUID() },
    call: { args },
    $actor: { by: person, via: session },
  }, graph)
  return tool.readOnly ? made : await graph.apply(made)
}
