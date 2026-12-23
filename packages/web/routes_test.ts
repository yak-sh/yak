// The page's script, as the browser door serves it, loads in a browser.
import * as io from '@yaks/file/io'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { equal, test } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { compose } from '@yaks/cli/host'
import { PERSON_OUTBOX } from '@yaks/api/headers'
import { routes } from './routes.ts'
import { OUTDATED } from './outlived.ts'

test('the page receives the same answer for a write after a web process handover', async () => {
  let person = mint(), firstProcess = mint(), nextProcess = mint()
  let key = PERSON_OUTBOX + mint()
  let config = {
    db: ':memory:',
    person,
    plugins: ['@yaks/kernel', '@yaks/api'],
  }
  let host = await compose(config, ['graph'])
  try {
    let write = (via: string) =>
      routes({ ...host, config, who: () => ({ via }) })
        .find((r) => r.path == '/web/apply')!.handle(
          new Request('http://x/web/apply', {
            method: 'POST',
            headers: { 'idempotency-key': key },
            body: JSON.stringify([{
              entity: { eid: '$new' },
              completed: {},
            }]),
          }),
        )
    let [first] = await (await write(firstProcess)).json()
    let [retried] = await (await write(nextProcess)).json()
    equal(first.completed.via, firstProcess)
    equal(retried, first)
    equal((await host.graph.read('.completed')).length, 1)
  } finally {
    await host.close()
  }
})

// Every workspace package with a views facet, and the app that mounts them:
// what any configured page can bundle.
let viewed = async () => {
  let names = ['@yaks/browse']
  for await (let dir of io.readDir(new URL('../', import.meta.url))) {
    let at = new URL(`../${dir.name}/package.json`, import.meta.url)
    let json = await io.readTextFile(at).then(JSON.parse, () => null)
    if (json?.exports?.['./views']) names.push(json.name)
  }
  return names
}

test('the served bundle imports nothing a browser cannot load', async () => {
  let vocab = loadVocab([])
  let stopping = new AbortController()
  let app = routes({
    config: { db: ':memory:', plugins: await viewed() },
    vocab,
    graph: graph({ storage: ram(vocab), vocab }),
    stopping: stopping.signal,
  }).find((r) => r.path == '/web/app.js')!
  try {
    let served = await app.handle(new Request('http://x/web/app.js'))
    equal(served.status, 200)
    let code = await served.text()
    equal(code.match(/(?:from|import)\s*["']node:[\w/]+["']/g), null)
  } finally {
    stopping.abort()
  }
})

test('a page still told it runs older code after reloading is reported, as any break is', async () => {
  let vocab = loadVocab([])
  let told: string[] = []
  let report = routes({
    vocab,
    graph: graph({ storage: ram(vocab), vocab }),
    report: (e) => void told.push((e as Error).message),
  }).find((r) => r.path == '/api/report')!
  let page = (message: string) =>
    report.handle(
      new Request('http://x/api/report', {
        method: 'POST',
        body: JSON.stringify({ message, mechanism: 'console' }),
      }),
    )
  await page(`live client — Refused: ${OUTDATED.message}`)
  await page('live client — Refused: something else')
  equal(told, [
    `live client — Refused: ${OUTDATED.message}`,
    'live client — Refused: something else',
  ])
})

test("a page's break carries the release it ran, and a page in a loop is told to stop", async () => {
  let vocab = loadVocab([])
  let versions: (number | undefined)[] = []
  let report = routes({
    vocab,
    graph: graph({ storage: ram(vocab), vocab }),
    report: (_, context) => void versions.push(context?.version),
  }).find((r) => r.path == '/api/report')!
  let post = async (body: object) =>
    (await report.handle(
      new Request('http://x/api/report', {
        method: 'POST',
        body: JSON.stringify({ message: 'x is undefined', ...body }),
      }),
    )).status
  equal([await post({ version: 4 }), await post({})], [204, 204])
  equal(versions, [4, undefined])
  let said: number[] = []
  while (said.length < 62 && !said.includes(429)) said.push(await post({}))
  equal(said.at(-1), 429)
})

test('the page and every file it loads but its canvas answer without the network', async () => {
  let vocab = loadVocab([])
  let door = routes({
    config: { db: ':memory:', plugins: ['@yaks/browse'] },
    vocab,
    graph: graph({ storage: ram(vocab), vocab }),
  })
  let get = async (path: string) => {
    let route = door.find((r) => r.method == 'GET' && r.path == path)!
    let res = await route.handle(new Request(`http://x${path}`))
    equal([path, res.status], [path, 200])
    return res.text()
  }
  let online = globalThis.fetch
  globalThis.fetch = () => Promise.reject(new Error('offline'))
  try {
    let page = await get('/')
    let files = [...page.matchAll(/(?:href|src)="(\/web\/[^"]*)"/g)]
      .map(([, path]) => path).filter((path) => path != '/web/app.js')
    equal(files.length, 5)
    for (let path of files) await get(path)
  } finally {
    globalThis.fetch = online
  }
})

test('dashboard paths serve directly and kept selectors redirect without losing state', async () => {
  let host = await compose({
    db: ':memory:',
    plugins: [
      '@yaks/kernel',
      '@yaks/id',
      '@yaks/key',
      '@yaks/alias',
      '@yaks/doc',
      '@yaks/provenance',
      '@yaks/task',
      '@yaks/project',
      '@yaks/spend',
      '@yaks/api',
      '@yaks/web',
      '@yaks/browse',
    ],
  }, ['graph', 'web'])
  try {
    await host.graph.apply([{
      entity: { eid: mint() },
      alias: { name: 'asks' },
      doc: { title: 'Asks' },
    }])
    let get = (path: string) => host.handler!(new Request(`http://x${path}`))
    for (
      let path of ['/recent', '/new?in=P-1', '/projects', '/spend', '/asks']
    ) {
      equal((await get(path)).status, 200)
    }
    for (
      let [old, path] of [
        ['/?page=recent', '/recent'],
        ['/?page=new&in=P-1&like=T-2', '/new?in=P-1&like=T-2'],
        ['/?page=spend', '/spend'],
        ['/?page=asks', '/asks'],
      ]
    ) {
      let response = await get(old)
      equal([response.status, response.headers.get('location')], [308, path])
    }
    equal((await get('/?.task&page=recent')).status, 200)
    equal((await get('/nobody-home')).status, 404)
  } finally {
    await host.close()
  }
})
