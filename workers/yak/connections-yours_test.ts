// A person's own connections on their connections page, read through the
// directory's door, which names a reference to a person as it answers.
import { assertEquals, assertStringIncludes } from '@std/assert'
import { test } from '@yaks/testing'
import { connector, fresh, meta, signIn } from './probe.ts'
import type { D1Like } from '@yaks/d1'
import { d1 } from '../../packages/d1/testing.ts'

// A kernel with a vault to keep keys in.
let vaulted = () =>
  fresh({
    VAULT: d1() as unknown as D1Like,
    VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
  })

test("a person's own connection shows under Yours on their own space's page", async () => {
  let k = await vaulted()
  let ada = await signIn(k)
  let [own] = (await k.dir.seats(ada.person)).filter((s) => s.own)
  await meta(k).apply([{
    entity: { eid: '$c' },
    connection: {
      integration: `mcp:${crypto.randomUUID()}`,
      owner: ada.person,
    },
    secret: { name: `connection:${crypto.randomUUID()}`, value: '[set]' },
  }])
  let page = await k.at(k.host, `/manage/${own.space.slug}/connections`, {
    headers: { cookie: ada.cookie },
  })
  assertStringIncludes(await page.text(), '>Yours</h2>')
})

test('an app access another assistant asks for is filed for the owner to approve, and gives nothing until then', async () => {
  let k = await vaulted()
  let ada = await signIn(k)
  let [own] = (await k.dir.seats(ada.person)).filter((s) => s.own)
  let { slug } = own.space
  let agent = connector(k, ada.cookie)
  // Another space of theirs has an app of the same name.
  let other = `${slug}-two`
  await k.dir.stamp({
    entities: [{ entity: { eid: own.space.eid }, plan: { tier: 'plus' } }],
  })
  await agent.tool('space_new', { slug: other, title: 'Two' })
  for (let space of [slug, other]) {
    await agent.tool('app_new', { space, slug: 'notes', title: 'Notes' })
  }
  let form = new FormData()
  for (
    let [name, value] of Object.entries({
      do: 'add',
      integration: 'Weather',
      hosts: 'api.weather.test',
      key: 'private-key',
    })
  ) form.set(name, value)
  let saved = await k.at(k.host, `/manage/${slug}/connections`, {
    method: 'POST',
    headers: { cookie: ada.cookie, origin: `https://${k.host}` },
    body: form,
  })
  await saved.body?.cancel()
  let [held] = await meta(k).query('.connection.integration=Weather')
  let said = JSON.stringify(
    await agent.tool('connection_attach', {
      space: slug,
      app: 'notes',
      connection: held.entity.eid,
      why: 'to show the forecast',
    }),
  )
  assertStringIncludes(said, 'Nothing has happened yet')
  assertStringIncludes(said, 'Let Notes use your Weather connection')
  assertEquals(
    await meta(k).query(`.edge.to=${held.entity.eid}&.uses`),
    [],
  )
  let updates = await k.at(k.host, `/${slug}/updates`, {
    headers: { cookie: ada.cookie },
  })
  assertStringIncludes(
    await updates.text(),
    'Let Notes use your Weather connection',
  )
})
