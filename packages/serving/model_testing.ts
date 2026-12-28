import type { Bundle } from '@yaks/graph'
import type { Binding } from '@yaks/workers-ai'
import { parseTools } from '@yaks/tools/declared'
import { assertEquals } from '@std/assert'
import { until } from '@yaks/testing'
import { monthOf } from '@yaks/billing/meter'
import type { Directory } from '@yaks/platform/directory-client'
import { visit } from './testing.ts'

import { ADA } from '../identity/testing.ts'
export { ADA }
let MONTH = 0.2

export type Asked = {
  model: string
  input: Record<string, unknown>
  options?: Parameters<Binding['run']>[2]
}

// A platform with one space, Ada's, holding one app, and Workers AI answering
// each call with what `answer` says. `access` is the app's; `manifest` is its
// vocab.json, deployed as its owner deploys one.
export let modelApps =
  <E, S extends { fetch(request: Request): Promise<Response> }, O, T>(host: {
    platform(
      AI: Pick<Binding, 'run' | 'models'>,
      vars: Partial<E>,
    ): {
      env: E
      settled(): Promise<unknown>
      close(): Promise<void>
      directory: Directory
      store(name: string): S
      object(name: string): O
      tick(name: string, at: number): T
    }
    steps(
      env: E,
      heard: (effect: string) => void | Promise<never>,
    ): () => Promise<boolean>
    words(manifest: unknown): Parameters<typeof parseTools>[1]
    fetch(request: Request, env: E): Promise<Response> | Response
    cookie(person: string): Promise<string>
  }) =>
  async (
    answer: (a: Asked, n: number) => unknown,
    {
      access = 'public',
      manifest = {} as unknown,
      models = 0,
      catalogue = undefined as Binding['models'],
      env = {} as Partial<E>,
      deploy = true,
      // told of each effect yak-steps has run, which it is bound for where given
      steps = undefined as
        | ((effect: string) => void | Promise<never>)
        | undefined,
    } = {},
  ) => {
    let asked: Asked[] = []
    let AI = {
      run: (model: string, input: unknown, options?: Asked['options']) => {
        let a = { model, input: input as Record<string, unknown>, options }
        asked.push(a)
        return Promise.resolve(answer(a, asked.length))
      },
      ...(catalogue ? { models: catalogue } : {}),
    }
    let p = host.platform(AI, env)
    let rooms = steps && host.steps(p.env, steps)
    let settled = async () => {
      do await p.settled()
      while (await rooms?.())
    }
    let dir = p.directory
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
    let store = p.store('ada/vale')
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
    let words = host.words(manifest)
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
      host.fetch(
        visit('/vale/api/ai/run', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(person ? { cookie: await host.cookie(person) } : {}),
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
      tick: (at = Date.now()) => p.tick('ada/vale', at),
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
      close: p.close,
    }
  }
