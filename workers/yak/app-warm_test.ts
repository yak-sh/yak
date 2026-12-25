import { clock, equal, ok, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { within } from '@yaks/workerd/defects'
import { assertEquals } from '@std/assert'
import { warmApp, warmApps } from './app-warm.ts'
import { WARMING } from '@yaks/release/app-worker-shim'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { OUTAGE } from '@yaks/effects'

// An environment whose dispatch namespace records each start it is sent, and
// fails them with `fails`, one each, until it runs out.
let site = (...fails: string[]) => {
  let started: string[] = []
  let env = {
    APEX: 'yaks.app',
    DISPATCH: {
      get: (name: string) => ({
        fetch: (r: Request) => {
          if (r.headers.has(WARMING)) started.push(`${name} ${r.url}`)
          let fail = fails.shift()
          return fail
            ? Promise.reject(new Error(fail))
            : Promise.resolve(new Response(null, { status: 204 }))
        },
      }),
    },
  } as unknown as Env
  return { env, started, settled: () => new Promise((r) => setTimeout(r, 0)) }
}
let space = { eid: crypto.randomUUID(), slug: 'jeff' } as Space
let app = (slug: string, worker?: string) =>
  ({ eid: crypto.randomUUID(), slug, worker, store: `jeff/${slug}` }) as App

test('an app drawn is started once a minute, through its wrapper, and an app with no worker never', async () => {
  let s = site()
  let mail = app('mail', 'worker.js')
  warmApp(s.env, space, mail, 0)
  warmApp(s.env, space, mail, 59_999)
  warmApp(s.env, space, app('notes', ''), 0)
  await s.settled()
  assertEquals(s.started, ['jeff_mail https://jeff.yaks.app/mail/'])
  warmApp(s.env, space, mail, 60_000)
  await s.settled()
  assertEquals(s.started.length, 2)
})

test('a new release starts even while the old worker is warm', async () => {
  let s = site()
  let notes = app('notes', 'worker.js')
  warmApp(s.env, space, { ...notes, script: 'notes-old' }, 0)
  warmApp(s.env, space, { ...notes, script: 'notes-new' }, 1)
  await s.settled()
  assertEquals(s.started, [
    'notes-old https://jeff.yaks.app/notes/',
    'notes-new https://jeff.yaks.app/notes/',
  ])
})

test('a page starts the first few of the apps it draws', async () => {
  let s = site()
  warmApps(
    s.env,
    space,
    [
      app('plain', ''),
      ...Array.from({ length: 12 }, (_, i) => app(`a${i}`, 'worker.js')),
    ],
  )
  await s.settled()
  assertEquals(s.started.length, 8)
})

let OPAQUE = 'internal error; reference = oec6j4s7j2824om86sf4d5s6'

// How many starts `warmApp` sent and what was reported, a start failed with
// each of `fails` in turn, one draw each, `apart` ms apart.
let draws = async (apart: number, ...fails: string[]) => {
  let s = site(...fails)
  let rows: Bundle[] = []
  let env = {
    ...s.env,
    ERRORS: {
      send: (sample: Bundle[]) => (rows.push(...sample), Promise.resolve()),
    },
  } as Env
  let mail = app('mail', 'worker.js')
  let warn = console.warn
  console.warn = () => {}
  try {
    for (let i = 0; i <= fails.length; i++) {
      await within(env, {}, async () => {
        warmApp(env, space, mail, i * apart)
        await s.settled()
      }, clock())
    }
  } finally {
    console.warn = warn
  }
  let reported = rows.filter((r) => r.exception)
    .map((r) => (r.exception as { value: string }).value)
  return { started: s.started.length, reported }
}

test('a start the namespace refuses in its own words is tried on the next draw, unreported', async () => {
  equal(await draws(60_000, OPAQUE, OPAQUE), { started: 3, reported: [] })
})

test('a start refused for as long as a wake is reported once, then waits', async () => {
  let { reported } = await draws(OUTAGE / 2, OPAQUE, OPAQUE, OPAQUE, OPAQUE)
  equal(reported.length, 1)
  ok(reported[0].includes('the runtime has refused its start since'))
})
