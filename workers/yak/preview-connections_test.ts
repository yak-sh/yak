// A draft preview's worker holds the bindings of the connections its app uses:
// those there when it was uploaded, and those given or ended after.
import { equal, ok, test } from '@yaks/testing'
import { envOf, need } from '@yaks/connections'
import type { D1Like } from '@yaks/d1'
import { d1 } from '../../packages/d1/testing.ts'
import { connecting, ctxOf } from './connections.ts'
import { directory, fetch as directoryFetch } from './directory.ts'
import { seeded } from './testing.ts'
import { ADA, SECRET } from '../../packages/identity/testing.ts'
import { preparedPlatform } from './testing.ts'
import { type Ctx, TOOLS } from './tools.ts'

let p = preparedPlatform(SECRET, {
  VAULT: d1() as unknown as D1Like,
  VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
})
let { space } = await seeded(p.env)
let ctx: Ctx = {
  env: p.env,
  dir: directory({ fetch: (req) => directoryFetch(req, p.env) }),
  person: ADA,
}
let tool = (name: string, args: Record<string, unknown>) =>
  TOOLS.find((t) => t.name == name)!.run(ctx, args)
await tool('app_new', { slug: 'notes', title: 'Notes' })
let app = (await ctx.dir.app(space, 'notes'))!
let c = ctxOf(p.env)

let asks = async (integration: string) => {
  let made = await c.graph.apply(
    await need(c.graph.read, {
      owner: space.eid,
      app: app.eid,
      integration,
      hosts: [`api.${integration.toLowerCase()}.test`],
    }),
  )
  return made.find((b) => b.connection)!.entity.eid
}
let act = async (fields: Record<string, string>) => {
  let form = new FormData()
  for (let [k, v] of Object.entries(fields)) form.set(k, v)
  let said = await connecting(
    new Request('https://yaks.app/manage/connections?space=ada'),
    p.env,
    space,
    { person: ADA, role: 'owner' },
    form,
  )
  await p.settled()
  return said
}

let hub = await asks('Hub')
await act({ do: 'key', connection: hub, key: 'sk-hub' })

// Cloudflare's scripts, each with the secrets it was uploaded or set with.
let scripts = new Map<string, Record<string, string>>()
let tagged = new Map<string, string[]>()
let cloudflare = async (input: RequestInfo | URL, init?: RequestInit) => {
  let req = new Request(input, init)
  let [, name, tail = ''] = /\/scripts\/([^/?]+)(?:\/([^?]*))?/.exec(req.url) ??
    []
  let answer = (result: unknown) => Response.json({ success: true, result })
  if (!name) {
    let [tag] = (new URL(req.url).searchParams.get('tags') ?? '').split(':')
    return answer(
      [...tagged].filter(([, tags]) => tags.includes(tag))
        .map(([id]) => ({ id })),
    )
  }
  let held = scripts.get(name)
  if (!tail && req.method == 'PUT') {
    let { bindings, tags } = JSON.parse(
      await ((await req.formData()).get('metadata') as File).text(),
    )
    tagged.set(name, tags)
    scripts.set(name, {
      ...held,
      ...Object.fromEntries(
        bindings.filter((b: { type: string }) => b.type == 'secret_text')
          .map((b: { name: string; text: string }) => [b.name, b.text]),
      ),
    })
    return answer({ id: name, deployment_id: 'dep-1' })
  }
  if (!held) return new Response(null, { status: 404 })
  if (!tail && req.method == 'DELETE') {
    scripts.delete(name)
    tagged.delete(name)
    return answer({})
  }
  if (tail == 'secrets' && req.method == 'PUT') {
    let { name, text } = await req.json()
    held[name] = text
  } else if (tail == 'secrets') {
    return answer(Object.keys(held).map((name) => ({ name })))
  } else if (tail.startsWith('secrets/') && req.method == 'DELETE') {
    delete held[decodeURIComponent(tail.slice('secrets/'.length))]
  }
  return answer({})
}

Object.assign(p.env, { CF_ACCOUNT: 'acct', CF_WORKERS_TOKEN: 'a-token' })
let was = globalThis.fetch
globalThis.fetch = cloudflare as typeof fetch
let steps: Record<string, string>[] = [], wants: Record<string, string>[] = []
let names: string[] = []
let edited: string[] = [], later: string[][] = [], released: string[] = []
try {
  await tool('app_files', {
    app: 'notes',
    path: 'index.html',
    content: '<html><body>Notes</body></html>',
  })
  await tool('app_files', {
    app: 'notes',
    path: 'worker.js',
    content: 'export default { fetch: (r, env) => new Response(env.HUB) }',
  })
  await tool('app_preview', { app: 'notes', screenshot: false })
  await p.settled()
  let look = async () => {
    names = [...scripts.keys()]
    steps.push({ ...scripts.get(names[0]) })
    wants.push(await envOf(c, app.eid))
  }
  await look()
  let mail = await asks('Post')
  await act({ do: 'key', connection: mail, key: 'sk-post' })
  await look()
  await act({ do: 'disconnect', connection: hub })
  await look()
  await c.graph.apply([{ entity: { eid: mail }, tombstone: {} }])
  await p.settled()
  await look()
  let edit = async (content: string) => {
    await tool('app_files', { app: 'notes', path: 'worker.js', content })
    await tool('app_preview', { app: 'notes', screenshot: false })
    await p.settled()
  }
  await edit('export default { fetch: () => new Response("second") }')
  edited = [...scripts.keys()]
  mail = await asks('Later')
  await act({ do: 'key', connection: mail, key: 'sk-later' })
  later = [...scripts.values()].map((held) => Object.keys(held))
  await tool('app_deploy', { app: 'notes' })
  await p.settled()
  released = [...scripts.keys()]
} finally {
  globalThis.fetch = was
}

test("a draft's worker is uploaded with its app's connection sentinels", () => {
  equal(names.length, 1)
  ok(names[0].includes('-preview-'))
  ok(steps[0].HUB.startsWith('yak_sentinel_'))
  equal(steps[0], wants[0])
})

test("a connection given later reaches the draft's running worker", () => {
  equal(Object.keys(steps[1]).toSorted(), ['HUB', 'POST'])
  equal(steps[1], wants[1])
})

test("an ended connection's binding leaves the draft's worker", () => {
  equal(Object.keys(steps[2]), ['POST'])
})

test("a connection deleted without disconnecting leaves the draft's worker too", () => {
  equal(steps[3], {})
})

test("a draft's edited worker runs as a script of its own, never over the one its pages ran", () => {
  equal(edited.length, 2)
  equal(edited[0], names[0])
  ok(edited[1] != edited[0])
})

test('a connection given later reaches every worker of the draft', () => {
  equal(later, [['LATER'], ['LATER']])
})

test("a release lets go of its draft's scripts", () => {
  equal(released.filter((name) => name.includes('-preview-')), [])
  equal(released.length, 1)
})
