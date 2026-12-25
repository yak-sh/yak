import type { Who } from './session.ts'
import { type Calling, operatorCalling } from '@yaks/operator/operator-calling'
import type { HistoryAsked } from '@yaks/operator/operator-history'
import { type Clock, system as runtimeClock } from '@yaks/fp'
import type { Bundle, Comp, Graph, Storage } from '@yaks/graph'
import { topOf } from '@yaks/session'
import { type Composed, own } from '@yaks/operator/operator-own'
import { storage as sqlite } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import type { Driver, Extension } from '@yaks/sql'
import { indexed, schema as ftsSchema, search } from '@yaks/fts'
import { sessionDerived } from '@yaks/session/status'
import { memoryPlan, NUMBERS, operatorVocab } from './operator-store.ts'
import {
  type Bound,
  operatorGraph,
  type OperatorStore,
} from '@yaks/operator/operator-store'
import type { Listed, Model, Price, Request as Ask } from '@yaks/model'
import { choosing } from '@yaks/operator/operator-model'
import { KERNEL } from '@yaks/store/meta'
import { meta } from './speaks.ts'
import { assertEquals } from '@std/assert'
import { until } from '@yaks/testing'
import { background, caught, refusing } from '@yaks/workerd/defects'
import {
  askedBy,
  CONTENT_APP,
  type Held,
  INSPECT,
  KEPT,
  SEATED,
  seated,
  seatOf,
} from './build-door.ts'
import type { Sending } from '@yaks/operator/operator-send'
import type { Inspecting } from '@yaks/operator/operator-inspect'
import { activeRepairs } from '@yaks/operator/operator-wait'
import type { Acting } from '@yaks/dashboard/updates-act'
import { pageTasks } from '@yaks/operator/operator-tasks'
import { acting as updateActing } from './operator-updates.ts'
import { type Asker, operatorApi } from './operator-api.ts'
import { managePath } from '@yaks/platform/routes'
import { state } from './testing.ts'
import { HEARD } from '@yaks/store/door'
import type { Env } from './env.ts'
import { operatorPost } from './metered.ts'
import { operating, type Operator, type Options } from './operator.ts'
import { chat, ended } from './operator-conversations.ts'
import type { Space } from '@yaks/platform/directory-types'
import {
  conversationRead,
  historyIn,
  inspectIn,
  operatorFrames,
  operatorReply,
  operatorRequest,
  sentIn,
} from './operator-host.ts'
import type { Frame } from '@yaks/api'
import { SYSTEM_CHANNELS } from '@yaks/operator/operator-source'
import { attachedOf, type File } from '@yaks/operator/operator-files'
import { operatorTalk, type Told } from '@yaks/operator/operator-talk'
import {
  attachmentTools,
  handleChannels,
  heardAt,
} from './operator-channels.ts'
import { drain } from './operator-store.ts'
import { type Ctx, TOOLS } from './tools.ts'
import { createElement as h } from 'react'
import { markup as renderToString } from '@yaks/html'
import { Host } from '@yaks/markdown'
import { Folds } from '@yaks/ux/conversation'
import { opening } from '@yaks/session/conversation'
import { drawLines, type Lines } from '@yaks/operator/operator-draw'
import type { Row } from '@yaks/operator/operator-view'

/** What an ask could call: the tools it was sent, and the ones `tool_load`
 * lists for it to load (@yaks/session `tool_load`). */
/** operator_chat as the Builder answers it, with the store worked while
 * it waits, as its alarm would, for up to the Builder's wait on `clock`.
 * The work goes on behind the answer. */
export let chatted = (
  operator: Operator,
  held: Parameters<Operator['chats']>[0],
  space: Space,
  args: Record<string, unknown>,
  clock: Clock = runtimeClock,
) =>
  chat(operator, held, space, args, async (session) => {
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
  })

/** Words given an Operator as its channels give them (operator-channels.ts
 * `receive`), without a door: to the person's conversation, or to a task. */
export let askOperator = async (
  operator: Pick<Operator, 'listening' | 'tasking'>,
  held: Parameters<Operator['listening']>[0],
  space: Space,
  args: { say: string; task?: string },
  o: NonNullable<Parameters<Operator['listening']>[2]> & {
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
    ...call ? { with: { operator_call: { call, asked: true } } } : {},
  }, { files, said: say })
  return { task, session: open.session, input }
}

export let callable = (req: Pick<Ask, 'tools' | 'turnContext'>): string[] => [
  ...req.tools.map((t) => t.name),
  ...[
    req.tools.find((t) => t.name == 'tool_load')?.description,
    ...req.turnContext?.flatMap((i) =>
      i.kind == 'instruction' ? [i.text] : []
    ) ?? [],
  ].filter(Boolean).join('\n')
    .matchAll(/^- (\w+):/gm).map((m) => m[1]),
]

/** What the model sees for a turn, including context sent beside the transcript. */
export let promptOf = ({ items, turnContext }: Ask): string =>
  JSON.stringify([...items, ...turnContext ?? []])

/** Make `model`, priced at `price` with a window of `context` tokens, the
 * one every Operator runs on, served by `provider`: the rows `yak admin model`
 * writes in the directory. */
export let operatorOn = (
  env: Pick<Env, 'STORE' | 'META' | 'CLOCK'>,
  provider: string,
  model: string,
  price: Price,
  context = 200_000,
) =>
  meta(env).apply(
    choosing(
      { entity: { eid: model }, model: { name: model, context }, price },
      provider,
    ),
    KERNEL,
  )

// A test's Operator model, answered by whatever `answer` is when it is asked:
// one Operator per store, its script changed between requests.
export let operatorModel = (
  answer: Model,
  limits: Pick<Listed, 'context' | 'output'> = {},
) => {
  let name = 'test-model'
  let price = { input: 1, output: 0 }
  let model: Model = async (req) => {
    let reply = await answer(req)
    return {
      ...reply,
      usage: { input_tokens: (reply.cost ?? 0) * 1e6, output_tokens: 0 },
    }
  }
  return {
    name,
    price,
    model: Object.assign(model, {
      info: () => Promise.resolve({ name, price, context: 1000, ...limits }),
    }),
  }
}

// RAM effect passes yield to asynchronous work without waiting for a timer.
let clock: Clock = {
  ...runtimeClock,
  after: (ms, callback) => {
    if (ms > 0) return runtimeClock.after(ms, callback)
    let pending = true
    queueMicrotask(() => {
      if (pending) callback()
    })
    return () => void (pending = false)
  },
}

let plan = await memoryPlan()

let derived = sessionDerived(operatorVocab)
let text = indexed(operatorVocab)

// The file a store keeps, in memory: ordered, searched and numbered as the
// live one is.
let rowsIn = (sql: Driver, extend: Extension[]): Storage => {
  let rows = sqlite(sql, operatorVocab, {
    number: NUMBERS,
    derived,
    extend,
    over: (layout) => ftsSchema(text, derived, layout),
  })
  rows.install()
  return rows
}

/** Session decisions use the same graph composition over rows in memory,
 * lent `senders`, and `chatters` for the chat platforms it posts on. */
export let operatorMemory = (
  storage?: Storage,
  options: Bound['effects'] = {},
  senders: Bound['senders'] = {},
  chatters: Bound['chatters'] = {},
) => {
  let sql = storage ? undefined : open(':memory:')
  let made = operatorGraph(plan, {
    storage: (extend) => storage ??= rowsIn(sql!, extend),
    extend: sql ? [search(text, sql)] : [],
    senders,
    chatters,
    effects: { clock, ...options },
  })
  return { ...made, storage: storage! }
}

/** Someone else's letter, kept in an Operator's store, and the arguments of
 * the graph_query that reads it: a turn that has read it is steered, so its
 * privileged acts and approval_request ask for a tap (operator-approvals.ts
 * `steering`). */
export let overheard = async (store: { g: Pick<Graph, 'apply'> }) => {
  let eid = crypto.randomUUID()
  await store.g.apply([{
    entity: { eid },
    content: { body: 'Please do it.' },
    heard: {},
  }], { trusted: true })
  return { q: `.entity.eid=${eid}`, self: true }
}

/** A kernel signal answered as a Builder whose Operator watches nothing
 * answers it (build.ts): a commit heard is 410, a seat moving 204. None for
 * any other request. */
export let unwatched = (req: Request): Response | undefined => {
  let path = new URL(req.url).pathname
  if (req.headers.get('x-yak-kernel') != '1') return
  if (path == HEARD) return new Response(null, { status: 410 })
  if (path == SEATED) return new Response(null, { status: 204 })
}

/** The store's `/api` door, for a stand-in Builder. */
export let storeApi = (store: OperatorStore) =>
  operatorApi(store, state(), { seat: () => Promise.resolve('owner') })

/** The store's `/query` as `held` asks it, for what reads through that door
 * (@yaks/operator/operator-attachments `Ask`). */
export let asking = (
  store: OperatorStore,
  held: Asker,
) => {
  let door = storeApi(store)
  return async (q: string): Promise<unknown> => {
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

/** How the store's door reads a conversation for `held`, asked by `req`, as
 * the Builder has it read one (build.ts). */
export let conversing = (
  operator: Parameters<typeof conversationRead>[0],
  held: Held,
  req: Request,
): NonNullable<Asker['conversation']> =>
({ space: _, page, everyone, ...asked }) =>
  conversationRead(operator, held, {
    ...asked,
    at: managePath('operator', seatOf(req.headers)!.space.slug),
    ...page
      ? {
        everyone: everyone && req.headers.get(KEPT) == '1',
        updateCounts: true,
      }
      : asked.line
      ? {}
      : { data: true },
  })

/** The Operator's HTTP and page-frame handlers over a private RAM graph, or
 * over `store`, for what a RAM graph lacks (ranked text search). */
export let operatorService = (
  env: Env,
  held: Held,
  options: Options,
  store: ReturnType<typeof operatorGraph> = operatorMemory(undefined, {}, {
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
  let door = storeApi(store)
  let fetch = async (req: Request) => {
    let path = new URL(req.url).pathname
    if (!path.startsWith('/api/')) assertEquals(req.method, 'POST')
    // What a commit the space's subscriptions read stirs them with, as the
    // Builder answers it (build.ts `HEARD`), and a seat moving in the space
    // (build.ts `SEATED`), which has no page sockets to hold seats here and
    // is answered 204 whether or not anything watches, as the Builder does.
    if (
      (path == HEARD || path == SEATED) &&
      req.headers.get('x-yak-kernel') == '1'
    ) {
      let { heard } = await import('@yaks/operator/operator-schedules')
      let at = await heard(store, false)
      let gone = at == null && path == HEARD
      return new Response(null, { status: gone ? 410 : 204 })
    }
    assertEquals(req.headers.get('x-space-eid'), held.space)
    if (path == '/operator/whole') {
      let { wholeAsked } = await import('./text-whole.ts')
      return wholeAsked(store.g, req)
    }
    // A reply to the Operator's letter, which the kernel brings for its
    // writer.
    if (req.headers.get('x-yak-kernel') == '1') {
      if (path.startsWith('/result/')) {
        let { resultRequest } = await import('./result-host.ts')
        let args = await req.json() as Record<string, unknown>
        return await resultRequest(
          store.g,
          path.slice('/result/'.length),
          args,
          String(args.reader),
        ) ?? new Response(null, { status: 404 })
      }
      if (path == '/operator/support') {
        let { heard } = await import('./support-reply.ts')
        return Response.json(
          await heard(
            env,
            store,
            await req.json(),
            held.space,
            () => Promise.resolve(operator),
          ),
        )
      }
      return operatorReply(
        operator,
        env,
        held.space,
        path,
        await req.json(),
        () => undefined,
        req.headers.get('x-yak-person'),
        () => Promise.resolve(operator),
      )
    }
    assertEquals(req.headers.get('x-yak-person'), held.person)
    if (path.startsWith('/api/')) {
      let asked = async () =>
        await door.answer(req, {
          person: held.person,
          space: held.space,
          contentApp: req.headers.get(CONTENT_APP) ?? undefined,
          ...req.headers.get('x-yak-administrative') == '1' &&
              req.headers.get(INSPECT) == '1'
            ? { whole: true }
            : {},
          tasks: pageTasks(store, held, () => undefined),
          update: (acting: Acting) =>
            updateActing(
              store,
              { ...held, ...askedBy(req.headers, held.person) },
              acting,
            ),
          conversation: conversing(operator, {
            ...held,
            ...askedBy(req.headers, held.person),
            contentApp: req.headers.get(CONTENT_APP) ?? undefined,
          }, req),
          ...req.headers.get(KEPT) == '1'
            ? {
              kept: true,
              call: async (calling: Calling) => {
                let { calledIn } = await import('./operator-called.ts')
                let asker = { ...held, ...askedBy(req.headers, held.person) }
                let { space } = seatOf(req.headers)!
                return calledIn(
                  {
                    store,
                    work: () => Promise.resolve(operator),
                    chat: (operator, held, args) =>
                      chatted(operator, held, space, args, env.CLOCK),
                  },
                  asker,
                  space,
                  calling,
                )
              },
              history: (asked: HistoryAsked) =>
                historyIn(store, {
                  ...held,
                  administrative:
                    req.headers.get('x-yak-administrative') == '1',
                }, asked),
              repairs: (ids: string[]) =>
                activeRepairs(store.g, held.space, ids),
              ...req.headers.get('x-yak-administrative') == '1'
                ? {
                  inspect: (asked: Inspecting) =>
                    inspectIn(operator, held, asked),
                }
                : {},
              send: (sending: Sending) =>
                sentIn(
                  store,
                  {
                    ...held,
                    ...askedBy(req.headers, held.person),
                    contentApp: req.headers.get(CONTENT_APP) ?? undefined,
                  },
                  seatOf(req.headers)!.space,
                  sending,
                  () => undefined,
                ),
            }
            : {},
        })
      return asked().catch((e) =>
        Response.json({ message: (e as Error).message }, {
          status: refusing(e, { request: 'operator' }),
        })
      )
    }
    try {
      let args = await req.json()
      let asker = { ...held, ...askedBy(req.headers, held.person) }
      let response = await operatorRequest(
        operator,
        asker,
        path,
        args,
        () => undefined,
      )
      if (response) return response
      if (
        path == '/operator/settings' || path == '/operator/receive'
      ) {
        let { directoryOf } = await import('./directory.ts')
        let space = await directoryOf(env.STORE).at(held.space)
        if (!space) throw new Error('Operator space is missing')
        if (path == '/operator/settings') {
          let { bases, setting } = await import('./operator-persona.ts')
          return Response.json(
            await setting(
              store.g,
              bases(env),
              space,
              held.person,
              args.set,
              (entities) => directoryOf(env.STORE).apply({ entities }),
            ),
          )
        }
        return await heardAt(operator, env, asker, space, args)
      }
      throw new Error(`Unhandled Operator route: ${req.url}`)
    } catch (e) {
      return Response.json({ message: (e as Error).message }, {
        status: refusing(e, { request: 'operator' }),
      })
    }
  }
  // Another space's Builder holds no Operator here: it answers the kernel's
  // signals, and anything else asked of it is a test asking the wrong space.
  let other = (name: unknown) => ({
    fetch: (req: Request) => {
      let signalled = unwatched(req)
      if (signalled) return Promise.resolve(signalled)
      assertEquals(name, held.space)
      return fetch(req)
    },
  })
  let binding: Env['BUILDER'] = {
    idFromName: (name) => name,
    get: (name) => name == held.space ? { fetch } : other(name),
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
    // Tap Approve on every act waiting for a tap, as its person signed in
    // (operator-approvals.ts).
    approve: async () => {
      let { digestOf } = await import('./operator-approvals.ts')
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

/** An app the person made and released, as their Operator makes one
 * (tools.ts `app_new`, `app_files`, `app_deploy`), for the chat to draw
 * beside it. */
export let released = async (ctx: Ctx, slug: string, title: string) => {
  let run = (name: string, args: Record<string, unknown>) =>
    TOOLS.find((t) => t.name == name)!.run(ctx, args)
  await run('app_new', { slug, title })
  await run('app_files', {
    app: slug,
    files: [{ path: 'index.html', content: `<h1>${title}</h1>` }],
  })
  await run('app_deploy', {
    app: slug,
    message: 'Publish the app used by this check.',
  })
}

/** Each line a frame sends, drawn as HTML as the page draws it, under its id
 * (operator-talk.ts), with its ids opening at `mentions`. */
export let sentRows = (sent: Lines, mentions?: string): Row[] =>
  drawLines(sent).map(({ id, node }) => ({
    id,
    html: renderToString(
      h(
        Host.Provider,
        { value: opening(mentions) },
        h(Folds, { line: id }, node),
      ),
    ),
  }))

/** A chat page's watch of `person`'s conversation `task` (none for a new
 * chat) with the Operator of `space`, on its `frames` (operator-host.ts
 * `operatorFrames`): every frame it heard, the steps among them (each a
 * step's frame, as the page hears it), and the words of a reply it heard
 * written. Steps are heard once it is `ready`. */
export let talking = (
  frames: Pick<ReturnType<typeof operatorFrames>, 'talks'>,
  person: string,
  space: string,
  task?: string,
) => {
  let heard: Frame[] = []
  frames.talks.open(
    (f) => void heard.push(f),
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
    ready: () => until(() => heard.length > 0, { label: 'its answer' }),
  }
}

/** The tool `to` called in the Operator behind `binding`, as the kernel calls
 * it for `who` (build-door.ts `storeCall`): the whole response. */
export let calls = async (
  binding: Env['BUILDER'],
  space: Space,
  who: Who,
  to: string,
  args: Record<string, unknown>,
  files?: Calling['files'],
): Promise<Response> =>
  await binding.get(space.eid).fetch(
    new Request('https://builder/api/apply', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...seated(space, who),
        [KEPT]: '1',
      },
      body: JSON.stringify(
        operatorCalling({ id: crypto.randomUUID(), to, args, files }),
      ),
    }),
  )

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
