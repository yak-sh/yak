import * as io from '@yaks/file/io'
import { ramVault, secretEid } from '@yaks/secrets'
import { clock, equal, test } from '@yaks/testing'
import { nightly } from './vault_export.ts'

let AGE = '-----BEGIN AGE ENCRYPTED FILE-----\n'
let HOUR = 60 * 60_000
let START = new Date('2026-01-01T00:00:00Z')

// A linked machine over a directory of its own, and a platform that answers
// what `answer` says. `run` does something while the duty is up.
let linked = async (answer: () => Response, token = 'yak_link_t') => {
  let dir = await io.makeTempDir({ prefix: 'yak-export-' })
  let vault = ramVault()
  if (token) {
    await vault.seal(secretEid('YAK_LINK'), {
      handle: 'h',
      name: 'YAK_LINK',
      value: token,
    })
  }
  let asked: [string, string | null][] = []
  let reports: unknown[] = []
  let time = clock(START.getTime())
  // Each pass ends at its sleep, so a timer set says it is over.
  let settled = async () => {
    while (!time.pending()) await new Promise((done) => setImmediate(done))
  }
  let run = async (during: () => Promise<unknown>) => {
    let stop = new AbortController()
    let duty = nightly(
      {
        vault,
        config: { db: `${dir}/yak.db` },
        report: (e) => reports.push((e as Error).message),
      },
      {},
      stop.signal,
      {
        clock: time,
        fetching: ((url: URL, init: RequestInit) => {
          asked.push([url.href, new Headers(init.headers).get('x-yak-link')])
          return Promise.resolve(answer())
        }) as typeof fetch,
      },
    )
    try {
      await settled()
      await during()
    } finally {
      stop.abort()
      await duty
    }
  }
  let hours = async (n: number) => {
    for (let i = 0; i < n; i++) {
      await time.advance(HOUR)
      await settled()
    }
  }
  return {
    dir,
    path: `${dir}/vault.age`,
    asked,
    reports,
    run,
    hours,
    names: async () => {
      let out: string[] = []
      for await (let e of io.readDir(dir)) out.push(e.name)
      return out
    },
    [Symbol.asyncDispose]: () => io.remove(dir, { recursive: true }),
  }
}

test('a linked machine keeps its space’s export, private, and fetches it once a day', async () => {
  let n = 0
  await using m = await linked(() => new Response(`${AGE}${++n}`))
  await m.run(async () => {
    equal(m.asked, [['https://yaks.app/api/machine/export', 'yak_link_t']])
    equal(await io.readTextFile(m.path), `${AGE}1`)
    equal((await io.stat(m.path)).mode! & 0o777, 0o600)
    await m.hours(23)
    equal(n, 1)
    await m.hours(1)
    equal(await io.readTextFile(m.path), `${AGE}2`)
  })
  equal(await m.names(), ['vault.age'])
})

test('a failed fetch is reported, tried again in an hour, and leaves the last copy', async () => {
  let answers = [
    () => new Response('down', { status: 503 }),
    () => new Response('<html>'),
    () => new Response(`${AGE}new`),
  ]
  await using m = await linked(() => answers.shift()!())
  await io.writeTextFile(m.path, `${AGE}old`)
  await io.utime(m.path, START, START)
  await m.run(async () => {
    await m.hours(23)
    equal(m.reports.length, 0)
    await m.hours(1)
    equal(m.reports.length, 1)
    await m.hours(1)
    equal(m.reports.length, 2)
    equal(await io.readTextFile(m.path), `${AGE}old`)
    await m.hours(1)
    equal(await io.readTextFile(m.path), `${AGE}new`)
  })
})

test('a space with no recovery key, or a machine with no link, keeps no copy and reports nothing', async () => {
  await using keyless = await linked(() =>
    Response.json({ error: { code: 'no_recovery_key' } }, { status: 404 })
  )
  await keyless.run(async () => {})
  equal([await keyless.names(), keyless.reports], [[], []])
  await using unlinked = await linked(() => new Response(AGE), '')
  await unlinked.run(async () => {})
  equal(unlinked.asked, [])
})
