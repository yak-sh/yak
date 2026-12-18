import { clock, equal, ok, test, tick } from '@yaks/testing'
import { stub } from '@std/testing/mock'
import { ACROSS, objectOf } from '@yaks/platform/door'
import { pageAt } from '@yaks/platform/kept'
import { KERNEL } from '@yaks/platform/meta'
import { within } from '@yaks/workerd/defects'
import { appStore, storeName } from './directory.ts'
import { fetch as gateway } from './apps.ts'
import queryEntrypoint from './query/index.ts'
import { fetch as queryWorker } from './query/worker.ts'
import { fetch as site } from './site.ts'
import { COOKIE } from '@yaks/platform/cookie'
import { SECRET, seeded, visit } from './serving-data-probe.ts'
import { preparedPlatform } from './testing.ts'
import type { Bundle } from '@yaks/graph'
import type { Env } from './env.ts'

for (let route of ['Site', 'gateway', 'Query Worker'] as const) {
  test(`a paused app Store answers a public query through ${route}`, async () => {
    await using p = preparedPlatform(SECRET)
    let { app, dir, space } = await seeded(p.env)
    let eid = crypto.randomUUID()
    let wrote = await appStore(p.env.STORE, space, app, p.env)('/apply', {
      body: JSON.stringify([{ entity: { eid }, doc: { title: 'Soup' } }]),
      method: 'POST',
    }, KERNEL)
    equal(wrote.status, 200, await wrote.text())
    await p.settled()

    let time = clock(), paused = false, reads: Request[] = []
    let shelf = new Map<string, Response>(), held: Promise<void>[] = []
    let cache = () =>
      Promise.resolve({
        match: (req: Request) => Promise.resolve(shelf.get(req.url)?.clone()),
        put: (req: Request, answer: Response) =>
          Promise.resolve(void shelf.set(req.url, answer)),
      })
    using _opened = route == 'Query Worker'
      ? stub(caches, 'open', (name) => {
        equal(name, 'Kept answers')
        return cache() as Promise<Cache>
      })
      : undefined
    let primary = p.env.STORE, target = objectOf(storeName(space, app))
    let env: Env = {
      ...p.env,
      SITE: undefined,
      CLOCK: time,
      STORE: {
        idFromName: (name) => primary.idFromName(name),
        get: (id, opts) => ({
          fetch: (req) => {
            if (id == target && new URL(req.url).pathname == '/query') {
              reads.push(req)
              if (paused) {
                return new Promise<Response>((_, fail) => {
                  let stop = () => fail(req.signal.reason)
                  if (req.signal.aborted) stop()
                  else {req.signal.addEventListener('abort', stop, {
                      once: true,
                    })}
                })
              }
            }
            return primary.get(id, opts).fetch(req)
          },
        }),
      },
      KEPT_ANSWERS: route == 'Query Worker' ? undefined : cache,
    }
    let path = '/cookbook/api/query'
    let query = `?q=${
      encodeURIComponent(`.entity.eid=${eid}&.fields=doc.title`)
    }`
    let ask = (search = query, init?: RequestInit) => {
      if (route == 'Site') {
        return site(
          new Request(pageAt('ada.yaks.app', path, null, undefined, search)),
          env,
        )
      }
      let req = visit(path + search, init)
      return route == 'Query Worker'
        ? queryEntrypoint.fetch(req, env)
        : gateway(req, env)
    }
    let run = async (request: () => Promise<Response>) => {
      let result: { answer?: Response; error?: unknown } = {}
      let started = time.now(), before = reads.length
      void within({}, {}, request, time, { retain: (work) => held.push(work) })
        .then(
          (answer) => result.answer = answer,
          (error) => result.error = error,
        )
      for (
        let turn = 0;
        !result.answer && !result.error && turn < 1_000;
        turn++
      ) {
        await new Promise<void>((resolve) => setImmediate(resolve))
        // Advance on the stalled Store, once route and seal verification have
        // completed. They use real crypto scheduling, outside the test clock.
        if (
          paused && reads.length > before && !result.answer && !result.error
        ) {
          if (time.now() - started >= 20_000) break
          await time.advance(1_000)
          await tick()
        }
      }
      if (result.error) throw result.error
      let answer = result.answer
      if (!answer) {
        throw new Error(
          'the request did not finish before the fixture deadline',
        )
      }
      await Promise.all(held.splice(0))
      return [answer, time.now() - started] as const
    }

    let [warm] = await run(ask)
    equal(warm.status, 200)
    equal(reads.at(-1)!.headers.get('x-yak-via'), null)
    let expected = await warm.text()
    ok(expected.includes('Soup'), expected)
    await tick()
    equal(shelf.size, 1)
    paused = true
    let before = reads.length
    let [answer, elapsed] = await run(ask)
    equal(answer.status, 200)
    equal(await answer.text(), expected)
    ok(
      reads.length > before,
      'the primary app Store received the paused request',
    )
    ok(elapsed < 10_000, `kept answer took ${elapsed} ms`)

    let [live] = await run(() => ask(query + '&live=1'))
    if (route == 'Site') {
      equal(live.status, 204)
    } else {
      equal(live.status, 504)
      let noStore = { headers: { 'cache-control': 'no-store' } }
      let [fresh] = await run(() => ask(query, noStore))
      equal(fresh.status, 504)
      equal(reads.at(-1)!.headers.get('cache-control'), 'no-store')
      let cookie = warm.headers.get('set-cookie')?.split(';')[0]
      ok(cookie?.startsWith(`${COOKIE}=`), 'the browser receives its new seal')
      let [returning] = await run(() =>
        ask(query, { headers: { cookie: cookie! } })
      )
      equal(returning.status, 200)
      equal(await returning.text(), expected)
      ok(reads.at(-1)!.headers.has('x-yak-via'), 'the returning seal is scoped')

      let door = appStore(env.STORE, space, app, env)
      let [direct] = await run(() =>
        door(`/query${query}&listing=1`, noStore, { [ACROSS]: '1' })
      )
      equal(direct.status, 504)
      equal(reads.at(-1)!.headers.has('x-yak-via'), false)
      paused = false
      let [uncached] = await run(() =>
        door(`/query${query}&live=1&listing=1`, {}, { [ACROSS]: '1' })
      )
      equal(uncached.status, 200)
      await uncached.body?.cancel()
      equal(shelf.size, 1)
      paused = true
    }

    // Past the gateway's memory of the app's route, which still says public.
    await time.advance(45_000)
    await dir.stamp({
      entities: [{ entity: { eid: app.eid }, app: { access: 'private' } }],
    })
    let [hidden] = await run(ask)
    equal(hidden.status, route == 'Site' ? 204 : 401)
    ok(!(await hidden.text()).includes('Soup'))
  })
}

test('an abandoned gateway query stops waiting for a paused Store', async () => {
  await using p = preparedPlatform(SECRET)
  let { app, space } = await seeded(p.env)
  let time = clock(), caller = new AbortController()
  let reached = Promise.withResolvers<Request>()
  let late = Promise.withResolvers<Response>(), canceled = false
  let reports: Bundle[] = []
  let primary = p.env.STORE, target = objectOf(storeName(space, app))
  let env: Env = {
    ...p.env,
    CLOCK: time,
    SITE: undefined,
    ERRORS: { send: (rows) => Promise.resolve(void reports.push(...rows)) },
    STORE: {
      idFromName: (name) => primary.idFromName(name),
      get: (id, opts) => ({
        fetch: (req) => {
          if (id == target && new URL(req.url).pathname == '/query') {
            reached.resolve(req)
            // The runtime can leave a fetch pending despite its abort signal.
            return late.promise
          }
          return primary.get(id, opts).fetch(req)
        },
      }),
    },
  }
  let answer = within(env, {}, () =>
    queryWorker(
      visit('/cookbook/api/query?.doc&.limit=1', { signal: caller.signal }),
      env,
    ), time)
  try {
    let request = await Promise.race([reached.promise, answer.then(() => null)])
    if (!request) throw new Error('the Store did not receive the gateway query')
    caller.abort()
    await time.advance(10_000)
    let response = await answer
    equal(response.status, 499)
    await response.body?.cancel()
    equal(request.signal.aborted, true)
    equal(reports.filter((row) => row.error).length, 0)
  } finally {
    late.resolve(
      new Response(
        new ReadableStream({
          cancel: () => void (canceled = true),
        }),
      ),
    )
    await time.advance(0)
  }
  equal(canceled, true)
})
