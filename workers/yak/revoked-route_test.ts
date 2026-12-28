// A signed-out reader's app data while neither the directory nor the app's
// Store answers: the gateway, the directory, its serving copy and the kept
// Store answers are the real ones, and only the pause is a fixture.
import { PLATFORM_OBJECT } from '@yaks/platform/hosted-children'
import { clock, equal, ok, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { KEPT_WAIT } from '@yaks/store/door'
import { KERNEL } from '@yaks/store/meta'
import { within } from '@yaks/workerd/defects'
import { fetch as gateway } from './apps.ts'
import { appStore, storeName } from './directory.ts'
import type { Env } from './env.ts'
import { SECRET } from '../../packages/identity/testing.ts'
import { seeded } from './testing.ts'
import { visit } from '../../packages/serving/testing.ts'
import { servingCopy } from '../../packages/directory/testing.ts'
import { preparedPlatform } from './testing.ts'

type Case = {
  name: string
  patch?: Omit<Bundle, 'entity'>
  /** Whether a reader comes between the write and the pause. */
  reread?: boolean
  open: boolean
}
let cases: Case[] = [
  { name: 'left public', open: true },
  { name: 'made private', patch: { app: { access: 'private' } }, open: false },
  { name: 'trashed', patch: { trashed: {} }, open: false },
  {
    name: 'withdrawn from the gallery',
    patch: { published: null },
    reread: true,
    open: true,
  },
]

for (let [n, { name, patch, reread, open }] of cases.entries()) {
  test(
    `an app ${name} before a directory pause ${
      open ? 'still answers' : 'answers no stranger'
    }`,
    async () => {
      let time = clock(), paused = false
      let copy = servingCopy(time)
      // Told when the copy stands in for the directory, and when a read
      // reaches the paused app Store.
      let stood = () => {}, reached = () => {}
      for (let door of ['read', 'kept'] as const) {
        let look = copy[door]!
        copy[door] = async (key: string) => {
          let answer = await look(key)
          if (answer) stood()
          return answer
        }
      }
      await using p = preparedPlatform(SECRET, {
        SERVING_COPY: { idFromName: (n) => n, get: () => copy },
      })
      let { app, dir, space } = await seeded(p.env)
      await dir.stamp({
        entities: [{
          entity: { eid: app.eid },
          published: { name: 'cookbook' },
        }],
      })
      let wrote = await appStore(p.env.STORE, space, app, p.env)('/apply', {
        method: 'POST',
        body: JSON.stringify([{
          entity: { eid: crypto.randomUUID() },
          doc: { title: 'Soup' },
        }]),
      }, KERNEL)
      equal(wrote.status, 200, await wrote.text())
      await p.settled()

      let shelf = new Map<string, Response>(), held: Promise<unknown>[] = []
      let primary = p.env.STORE
      let target = storeName(space, app)
      let stopped = [PLATFORM_OBJECT, target]
      // An isolate fills a query's kept answer once a minute, whichever shelf
      // it goes to, so each case asks a query of its own.
      let path = `/cookbook/api/query?.doc&.limit=${n + 1}`
      // A fresh binding each time is an isolate that remembers no route.
      let ask = async () => {
        let env: Env = {
          ...p.env,
          SITE: undefined,
          CLOCK: time,
          KEPT_ANSWERS: () =>
            Promise.resolve({
              match: (req) => Promise.resolve(shelf.get(req.url)?.clone()),
              put: (req, res) => Promise.resolve(void shelf.set(req.url, res)),
            }),
          STORE: {
            idFromName: (n) => primary.idFromName(n),
            get: (id, opts) => ({
              fetch: (req) => {
                if (!paused || !stopped.includes(id as string)) {
                  return primary.get(id, opts).fetch(req)
                }
                if (id == target) reached()
                return new Promise<Response>((_, fail) =>
                  req.signal.addEventListener(
                    'abort',
                    () => fail(req.signal.reason),
                    { once: true },
                  )
                )
              },
            }),
          },
        }
        let arrived = Promise.withResolvers<void>()
        let ended = false, waiting = true
        stood = () => void (waiting = false)
        reached = arrived.resolve
        let answer = within({}, {}, () => gateway(visit(path), env), time, {
          retain: (work) => held.push(work),
        }).then(
          async (res) => ({ status: res.status, body: await res.text() }),
          (error) => ({ status: 500, body: String(error) }),
        ).finally(() => ended = true)
        if (paused) {
          // The clock moves while the directory is waited on, and again once
          // the read has reached the Store, never while real work runs.
          while (waiting && !ended) {
            await time.advance(1_000)
            await new Promise<void>((resolve) => setImmediate(resolve))
          }
          await Promise.race([arrived.promise, answer])
          if (!ended) await time.advance(KEPT_WAIT)
        }
        let said = await answer
        if (!paused) await Promise.all(held.splice(0))
        return said
      }

      let warm = await ask()
      equal(warm.status, 200, warm.body)
      ok(warm.body.includes('Soup'), warm.body)
      equal(shelf.size, 1)
      if (patch) {
        await dir.stamp({ entities: [{ entity: { eid: app.eid }, ...patch }] })
      }
      await p.settled()
      if (reread) equal((await ask()).status, 200)
      paused = true
      let during = await ask()
      paused = false
      equal(during.body.includes('Soup'), open, JSON.stringify(during))
      equal(during.status == 200, open, JSON.stringify(during))
    },
  )
}
