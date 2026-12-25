// A release served with its worker on answers its pages and commands through
// the runner its host lends, and the worker reaches the store, the files and
// the outside only through its host. The runner here loads the built module
// in this process, where @yaks/native/app-runner starts a Deno Worker.
import type { Bundle, Comp } from '@yaks/graph'
import { mint } from '@yaks/graph/identity'
import { line } from '@yaks/query'
import { afterAll, equal, test } from '@yaks/testing'
import { faulted, toolEid } from '@yaks/tools/result'
import type { Running } from './app-stack.ts'
import { APP, child, SPACE } from './testing.ts'
import { outbound } from './local-worker.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import { GRANT } from '@yaks/platform/routes'

let dir = new URL('./fixtures/worked', import.meta.url).pathname
// Compiled page modules stay out of the fixture.
let modules = await Deno.makeTempDir()
let inProcess: Running = ({ load, outbound }) => ({
  script: (name, { caller }) => ({
    fetch: async (req) => {
      let app = await load(name)
      if (!app) throw new Error(`Worker not found: ${name}`)
      let { default: worker } = await import(
        'data:text/javascript,' + encodeURIComponent(app.source)
      )
      return worker.fetch(
        req,
        app.bindings ?? {},
        {},
        (input: Request, init?: RequestInit) =>
          outbound(new Request(input, init), caller),
      )
    },
  }),
})
let host = await child(
  dir,
  ['graph', 'web'],
  { worker: true, modules },
  undefined,
  inProcess,
)
afterAll(async () => {
  await host.close()
  await Deno.remove(modules, { recursive: true })
})
let door = (path: string, init?: RequestInit) =>
  Promise.resolve(host.handler!(
    new Request(`http://host${path}`, {
      ...init,
      // An open app, asked by nobody its parent knows.
      headers: { 'x-yak-app': APP, 'x-yak-access': 'open', ...init?.headers },
    }),
  ))
let tally = async (label: string): Promise<Bundle> =>
  (await host.graph.read(line`.tally.label=${label}&?created`))[0]
// Building the worker is the first request's.
await (await door('/hello')).text()

test('a release’s worker answers its own pages with its vars', async () => {
  let res = await door('/hello')
  equal([res.status, await res.text()], [200, 'Hello, you'])
})

test('a path the worker passes on is answered by the files', async () => {
  let html = await (await door('/')).text()
  equal(html.includes('<h1>Counter</h1>'), true)
  let gone = await door('/gone')
  equal([gone.status, await gone.text()], [404, 'Not found'])
})

test('the worker reads its release’s files through env.FILES', async () => {
  let html = await (await door('/front')).text()
  equal(html.includes('<h1>Counter</h1>'), true)
})

test('env.APP writes as the app, and env.STORE does not', async () => {
  equal((await door('/own')).status, 200)
  equal((await door('/visit')).status, 200)
  let by = async (label: string) =>
    ((await tally(label)).created as Comp | undefined)?.by
  let app = await by('app')
  equal(typeof app, 'string')
  equal(await by('visitor') == app, false)
})

test('a declared command runs in the worker and answers its JSON', async () => {
  let eid = mint()
  let landed = await host.runner.call({
    entity: { eid },
    call: { to: toolEid('count'), args: { label: 'sheep' } },
  })
  equal(faulted(landed, eid), false)
  let answer = landed.find((b) => b.output)?.output as Comp | undefined
  equal(answer?.value, { label: 'sheep', ok: true })
  equal(!!await tally('sheep'), true)
})

test('a grant the host did not seal opens no door', async () => {
  let headers = { [GRANT]: 'forged' }
  equal((await door('/api/query?q=.tally', { headers })).status, 401)
  equal((await door('/', { headers })).status, 401)
})

let held = {
  name: 'local/worked',
  app: { eid: APP, slug: 'worked' } as App,
  space: { eid: SPACE, slug: 'local' } as Space,
}

test('a call elsewhere goes out, and a granted one stays in process', async () => {
  let went: string[] = []
  let go = outbound(
    held,
    () => new Response('in process'),
    (input) => {
      went.push(new Request(input).url)
      return Promise.resolve(new Response('outside'))
    },
  )
  let at = 'https://elsewhere.test/x'
  equal(await (await go(new Request(at))).text(), 'outside')
  equal(
    await (await go(new Request(at, { headers: { [GRANT]: 'g' } }))).text(),
    'in process',
  )
  equal(went, [at])
})

test('a door’s redirect is followed, its grant kept to its own origin', async () => {
  let asked: [string, boolean][] = []
  let answer = (req: Request) => {
    asked.push([req.url, req.headers.has(GRANT)])
    return req.url.endsWith('/out')
      ? new Response(null, {
        status: 302,
        headers: { location: 'https://elsewhere.test/' },
      })
      : new Response(null, { status: 308, headers: { location: './out' } })
  }
  let go = outbound(held, answer, (input) => {
    asked.push([
      new Request(input).url,
      new Request(input).headers.has(GRANT),
    ])
    return Promise.resolve(new Response('outside'))
  })
  let headers = { [GRANT]: 'g' }
  let res = await go(new Request('https://door.test/in', { headers }))
  equal(await res.text(), 'outside')
  equal(asked, [
    ['https://door.test/in', true],
    ['https://door.test/out', true],
    ['https://elsewhere.test/', false],
  ])
})

test('without the worker turned on, its commands say it is unavailable', async () => {
  let off = await child(dir, ['graph', 'web'], { modules })
  try {
    let hello = await off.handler!(new Request('http://host/hello'))
    equal(hello.status, 404)
    let eid = mint()
    let landed = await off.runner.call({
      entity: { eid },
      call: { to: toolEid('count'), args: { label: 'no' } },
    })
    equal(faulted(landed, eid), true)
  } finally {
    await off.close()
  }
})
