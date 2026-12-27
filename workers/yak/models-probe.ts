// An app and its platform in memory, with injected model provider responses.
import type { Bundle } from '@yaks/graph'
import type { Binding } from '@yaks/workers-ai'
import { bindSteps } from './steps/testing.ts'
import { parseTools } from '@yaks/tools/declared'
import { assertEquals } from '@std/assert'
import { until } from '@yaks/testing'
import { platform } from './directory-probe.ts'
import { directoryOf } from './directory.ts'
import type { Env } from './env.ts'
import { monthOf } from '@yaks/billing/meter'
import { embeds, preparedPlatform } from './testing.ts'
import * as apps from './apps.ts'
import { appVocab } from './vocab.ts'
import { as as signedIn, visit } from './serving-probe.ts'
import type { Inference } from '@yaks/model'
import type { Grant } from '@yaks/egress'
import type { Env as ExecutorEnv } from '@yaks/model/executor'
import { model } from '../model/config.ts'
import { hosting, RELEASE } from './inference.ts'
export let ADA = 'a0000000-0000-4000-8000-0000000000ad'
let MONTH = 0.2

export type Asked = {
  model: string
  input: Record<string, unknown>
  options?: Parameters<Binding['run']>[2]
}

// A platform with one space, Ada's, holding one app, and Workers AI answering
// each call with what `answer` says. `access` is the app's; `manifest` is its
// vocab.json, deployed as its owner deploys one.
export let vale = async (
  answer: (a: Asked, n: number) => unknown,
  {
    access = 'public',
    manifest = {} as unknown,
    models = 0,
    catalogue = undefined as Binding['models'],
    env = {} as Partial<Env>,
    deploy = true,
    dormancy = false,
    // told of each effect yak-steps has run, which it is bound for where given
    steps = undefined as
      | ((effect: string) => void | Promise<never>)
      | undefined,
  } = {},
) => {
  let asked: Asked[] = []
  let AI = embeds({
    run: (model: string, input: unknown, options?: Asked['options']) => {
      let a = { model, input: input as Record<string, unknown>, options }
      asked.push(a)
      return Promise.resolve(answer(a, asked.length))
    },
    ...(catalogue ? { models: catalogue } : {}),
    gateway: () => ({ getUrl: () => Promise.resolve('') }),
  })
  let p = (dormancy ? preparedPlatform : platform)(
    'a probe secret',
    {
      AI,
      ...env,
    } as Partial<Env>,
  )
  let rooms = steps && bindSteps(p.env, steps)
  let settled = async () => {
    do await p.settled()
    while (await rooms?.())
  }
  let dir = directoryOf(p.env.STORE)
  await dir.stamp({
    entities: [
      { entity: { eid: ADA }, person: {} },
      {
        entity: { eid: '$space' },
        doc: { title: 'Ada' },
        space: { slug: 'ada', store: 'ada' },
        budget: { dollars: MONTH },
        starter: { dollars: 0 },
        ...(models ? { meter: { month: monthOf(new Date()), models } } : {}),
      },
      {
        entity: { eid: '$seat' },
        member: { space: '$space', person: ADA, role: 'owner' },
      },
      {
        entity: { eid: '$app' },
        doc: { title: 'Vale' },
        app: { space: '$space', slug: 'vale', store: 'ada/vale', access },
      },
    ],
  }, { 'x-yak-role': 'owner' })
  let app = (await dir.app((await dir.space('ada'))!, 'vale'))!
  let store = p.env.STORE.get(p.env.STORE.idFromName('ada/vale'))
  let as = (person: string | null, via?: string) => ({
    'x-store': 'ada/vale',
    'x-yak-app': app.eid,
    'x-yak-access': access,
    'x-yak-policy': String(app.policy),
    ...(person ? { 'x-yak-person': person, 'x-yak-role': 'owner' } : {}),
    ...(via ? { 'x-yak-via': via } : {}),
  })
  // Sent as `person`, or signed out from the browser `via` names.
  let send = (
    path: string,
    body: unknown,
    person: string | null = ADA,
    via?: string,
  ) =>
    store.fetch(
      new Request(`http://store${path}`, {
        method: 'POST',
        headers: as(person, via),
        body: typeof body == 'string' ? body : JSON.stringify(body),
      }),
    )
  // The platform writing in the store, as nobody: the kernel's own door.
  let kernel = (path: string, body: unknown) =>
    store.fetch(
      new Request(`http://store${path}`, {
        method: 'POST',
        headers: { ...as(null), 'x-yak-kernel': '1' },
        body: JSON.stringify(body),
      }),
    )
  let read = async (
    q: string,
    person: string | null = ADA,
    via?: string,
  ): Promise<Bundle[]> =>
    await (await store.fetch(
      new Request(`http://store/query?q=${encodeURIComponent(q)}`, {
        headers: as(person, via),
      }),
    )).json()
  // What a query answers once it answers anything: how a page watching the
  // store sees a reply land.
  let landed = (q: string, person: string | null = ADA, via?: string) =>
    until(async () => {
      let rows = await read(q, person, via)
      return rows.length ? rows : null
    }, { label: q })
  // Deployed the way app_deploy deploys: its words, then its commands.
  let words = appVocab(manifest).comps
  let deployed = async () => {
    assertEquals((await send('/vocab', manifest)).status, 200)
    assertEquals(
      (await send('/tools', parseTools(manifest, words))).status,
      200,
    )
    await settled()
  }
  if (deploy) await deployed()
  // `./api/ai/run` at the app's own address, as a page posts it: signed in
  // as `person`, or signed out.
  let runRaw = async (
    body: unknown,
    person: string | null = ADA,
    headers: Record<string, string> = {},
  ) =>
    apps.fetch(
      visit('/vale/api/ai/run', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(person ? { cookie: await signedIn(person) } : {}),
          ...headers,
        },
        body: JSON.stringify(body),
      }),
      p.env,
    )
  let run = async (...asked: Parameters<typeof runRaw>) => {
    let res = await runRaw(...asked)
    return { status: res.status, said: await res.json() }
  }
  return {
    /** Fire the store's wakes due at `at`, as its alarm does. */
    tick: (at = Date.now()) => p.object('ada/vale').tick(at),
    asked,
    env: p.env,
    app,
    dir,
    send,
    kernel,
    run,
    runRaw,
    read,
    socket: p.object('ada/vale'),
    landed,
    deployed,
    spent: async () => (await dir.space('ada'))!,
    settled,
    close: p[Symbol.asyncDispose],
  }
}

/** The hosted executor run in this process against `env`'s kernel
 * (@yaks/serving/app-inference `hosting`), its private requests and receipts kept in the
 * app's own bucket and its provider calls sent on `send`: `dispatched` holds
 * what it was handed, `workflows` its runs, and `quiet` waits until neither
 * it nor the stores have work left. */
export let executing = (
  env: Env,
  settled: () => Promise<unknown>,
  send?: typeof fetch,
) => {
  let dispatched: Inference[] = []
  let workflows: Promise<unknown>[] = []
  env.MODEL_RECEIPTS = env.BLOBS
  let executor: ExecutorEnv<Grant> = {
    RECEIPTS: env.MODEL_RECEIPTS,
    KERNEL: hosting(env),
    MODEL_FETCH: send,
    INFERENCES: {
      create: ({ id, params }) => {
        if (dispatched.some((sent) => sent.call === id)) {
          return Promise.reject(Error('exists'))
        }
        assertEquals(id, params.call)
        dispatched.push(params)
        workflows.push(
          model.run(executor, params, { do: (_name, _c, work) => work() }),
        )
        return Promise.resolve()
      },
      get: (id) =>
        Promise.resolve({
          status: () =>
            dispatched.some((sent) => sent.call === id)
              ? Promise.resolve({ status: 'running' })
              : Promise.reject(Error('missing')),
        }),
    },
  }
  env.MODEL = {
    version: () => Promise.resolve({ executor: RELEASE, id: 'live' }),
    submit: (job) => model.submit(executor, job),
  }
  let quiet = async () => {
    for (let runs = -1; runs != workflows.length;) {
      runs = workflows.length
      await Promise.all(workflows)
      await settled()
    }
  }
  return { dispatched, workflows, quiet }
}
