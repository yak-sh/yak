import { mint } from '@yaks/graph'
import { agentToken } from '@yaks/connector/agent-token'
import { equal, ok, test } from '@yaks/testing'
import { parseTools } from '@yaks/tools/declared'
import { fetch } from './apps.ts'
import { keepDeclaration } from './declaration.ts'
import { preparedPlatform as platform } from './testing.ts'
import { releaseOf } from './directory.ts'
import { seeded } from './testing.ts'
import { visit } from '../../packages/serving/testing.ts'
import { ADA, SECRET } from '../../packages/identity/testing.ts'

let vocab = {
  $defs: {
    note: {
      tool: true,
      description: 'Keep a note',
      input: { title: { type: 'string' } },
      required: ['title'],
      apply: { entity: { eid: '$note' }, doc: { title: '$title' } },
    },
    special: {
      tool: true,
      description: 'Read specials',
      floor: 'owner',
      query: '.doc',
    },
  },
}
let tools = parseTools(vocab, ['doc'])
let fixture = async (access: string) => {
  let p = platform(SECRET)
  let { env } = p
  let { space, app } = await seeded(env, access, p.dir)
  await keepDeclaration(env, space, app, releaseOf(app), { vocab: {}, tools })
  let get = (path: string, token = '', accept = '*/*', body?: unknown) =>
    fetch(
      visit('/cookbook/' + path, {
        headers: {
          accept,
          ...token ? { authorization: 'Bearer ' + token } : {},
          ...body ? { 'content-type': 'application/json' } : {},
        },
        ...body ? { method: 'POST', body: JSON.stringify(body) } : {},
      }),
      env,
    )
  let post = (path: string, body: unknown, token = '') =>
    get(path, token, '*/*', body)
  let token = (write: boolean, eid = app.eid, session?: string) =>
    agentToken(SECRET, {
      app: eid,
      person: ADA,
      via: 'tablet',
      session,
      until: Math.floor(Date.now() / 1000) + 900,
    }, write)
  return { get, post, token, app, p }
}
let note = { name: 'note', args: { title: 'Oats' } }
let change = { entities: [{ entity: { eid: '$a' }, doc: { title: 'Soup' } }] }

test('a guest follows a deep link to the release, writes and reads through the companion', async () => {
  let { get, post, p } = await fixture('open')
  await using _ = p
  let deep = await get('demos/tour', '', 'text/markdown')
  equal(deep.headers.get('content-type'), 'text/markdown; charset=utf-8')
  let text = await deep.text()
  ok(text.includes('https://ada.yaks.app/cookbook/demos/tour'))
  ok(text.includes('curl ') && text.includes('Keep a note'))
  let guide = await (await get('', '', 'application/json')).json()
  equal(guide.links.apply, 'https://ada.yaks.app/cookbook/api/apply')
  equal(guide.commands.special, undefined)
  equal((await post('api/apply', change)).status, 200)
  let read = await get('llms.json?q=.doc')
  equal((await read.json())[0].doc.title, 'Soup')
})

test('a private guide and its endpoints check app, scope and session without a cookie', async () => {
  let { get, post, token, app, p } = await fixture('private')
  await using _ = p
  let denied = await get('llms.json')
  equal(denied.status, 401)
  let { approve, commands } = await denied.json()
  equal(new URL(approve).searchParams.get('app'), app.eid)
  equal(commands, undefined)
  let read = await token(false), write = await token(true)
  equal((await get('llms.txt', await token(true, mint()))).status, 401)
  equal(
    (await get('api/query?q=.doc', await token(true, app.eid, mint()))).status,
    401,
  )
  let refused = await post('api/apply', change, read)
  equal(refused.status, 403)
  equal((await refused.json()).error.code, 'not_a_writer')
  equal((await post('api/command', note, read)).status, 403)
  equal((await get('api/commands?at=elsewhere', write)).status, 403)
  equal((await get('api/files/secret.js', write)).status, 403)
  equal((await (await get('llms.json', read)).json()).writes, false)
  let guide = await (await get('llms.json', write)).json()
  ok(guide.commands.special)
  let external = await post('api/command', { ...note, at: 'elsewhere' }, write)
  ok(!external.ok)
  let saved = await post('api/command', note, write)
  equal(saved.status, 200)
  let rows = await (await get('api/query?.doc&?created', read)).json()
  equal(rows.map((r: { doc: { title: string } }) => r.doc.title), ['Oats'])
  equal(rows[0].created.by, ADA)
})

test('the app worker keeps its JSON routes while its HTML offers the release guide', async () => {
  let { get, p } = await fixture('public')
  await using _ = p
  p.env.DISPATCH = {
    get: () => ({
      fetch: (req: Request) =>
        Promise.resolve(
          req.url.endsWith('/data')
            ? Response.json({ count: 3 })
            : new Response('hello', {
              headers: { 'content-type': 'text/html' },
            }),
        ),
    }),
  } as typeof p.env.DISPATCH
  equal(await (await get('data', '', 'application/json')).json(), { count: 3 })
  let guide = await (await get('index', '', 'application/json')).json()
  equal(guide.title, 'Cookbook')
  equal(guide.writes, false)
})

test('a friends-only guide offers approval without disclosing the release', async () => {
  let { get, p } = await fixture('friends')
  await using _ = p
  let denied = await get('demos/tour', '', 'application/json')
  equal(denied.status, 401)
  let reply = await denied.json()
  equal(reply.error.code, 'not_a_reader')
  equal(new URL(reply.approve).origin, 'https://yaks.app')
  equal(reply.commands, undefined)
})
