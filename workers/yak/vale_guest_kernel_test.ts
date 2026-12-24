// A hero made signed out is found by the browser that made it, by nobody
// else's, and by its player once they sign in from that browser. Settings are
// read by the person whose they are.
import { test, until } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import words from '../../apps/vale/vocab.json' with { type: 'json' }
import { client, connector, kernel, seed, signIn } from './probe.ts'

let k = await kernel()
let space = `vale${crypto.randomUUID().slice(0, 8)}`
let owner = await seed(k, [{ slug: space, apps: ['vale'] }])
let agent = connector(k, owner.cookie), at = { space, app: 'vale' }
await agent.tool('app_set', { ...at, access: 'open' })
await agent.tool('app_files', {
  ...at,
  files: [{ path: 'vocab.json', content: JSON.stringify(words) }],
})
await agent.tool('app_deploy', at)
let host = `${space}.${k.host}`
let kept = (r: Response) => (r.headers.get('set-cookie') ?? '').split(';')[0]
let me = async (cookie: string) =>
  await (await k.at(host, '/vale/api/me', { headers: { cookie } })).json()

test("a stranger's hero is their browser's, then theirs", async () => {
  let hero = crypto.randomUUID()
  let made = await client(k, host, 'vale').post([
    { entity: { eid: hero }, player: {} },
  ])
  assertEquals(made.status, 200, await made.text())
  let cookie = kept(made)
  let { via, person } = await me(cookie)
  assert(via)
  assertEquals(person, null)
  let mine = `.player&.created.via=${JSON.stringify(via)}&!created.by&*`
  let page = client(k, host, 'vale', cookie)
  assertEquals((await page.get(mine)).map((b) => b.entity.eid), [hero])

  let inn = await signIn({
    ...k,
    at: (h, path, init = {}) =>
      k.at(h, path, {
        ...init,
        headers: { ...init.headers as Record<string, string>, cookie },
      }),
  })
  let theirs = client(k, host, 'vale', inn.cookie)
  let named = `.player&.created.by=${JSON.stringify(inn.person)}&*`
  await until(
    async () => (await theirs.get(named)).some((b) => b.entity.eid == hero),
    { timeout: 5000, label: "the hero is its player's" },
  )
})

test("a person's settings are theirs alone to read and write", async () => {
  let who = await signIn(k), other = await signIn(k)
  let row = [{ entity: { eid: who.person }, steering: { strafe: true } }]
  let ask = `.entity.eid=${JSON.stringify(who.person)}&?steering`
  let page = client(k, host, 'vale', who.cookie)
  await page.applied(row)
  assertEquals((await page.get(ask))[0].steering, { strafe: true })
  let stranger = client(k, host, 'vale', other.cookie)
  assertEquals((await stranger.get(ask))[0]?.steering, undefined)
  let no = await stranger.post(row)
  assert(no.status >= 400, await no.text())
})
