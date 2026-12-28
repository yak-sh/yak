// Who made an app and who deployed it last, through the whole kernel
// (probe.ts `kernel`): a person at their own browser is the actor, and an
// agent holding their credential is an actor of its own, named as their
// connections name it (M-31958).
import { test } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { bearerFor, connector, kernel, meta, signIn, unique } from './probe.ts'
import { HELLO } from '../../packages/mcp/testing.ts'
import { agentEid } from '@yaks/platform/instrument'
import { relative } from '@yaks/ui/relative'
import { managePath } from '@yaks/platform/routes'

type Stamp = { at?: string; by?: unknown; via?: unknown }
let idOf = (v: unknown) =>
  typeof v == 'string' ? v : (v as { eid?: string } | undefined)?.eid

test('a deploy is stamped with the person, or the agent writing for them, and when', async () => {
  let k = await kernel()
  try {
    let owner = await signIn(k)
    let own = connector(k, owner.cookie)
    let agent = connector(k, undefined, await bearerFor(k, owner.cookie))
    await agent.call('initialize', HELLO)
    let made = async (hand: typeof own) => {
      let slug = unique('made')
      await hand.tool('app_new', { slug, title: slug })
      await hand.tool('app_files', {
        app: slug,
        files: [{ path: 'index.html', content: '<h1>Hi</h1>' }],
      })
      await hand.tool('app_deploy', {
        app: slug,
        person_said: 'Make me a page that says hi.',
      })
      let [row] = await meta(k).query(
        `.app.slug=${slug}&?app&?created&?last_deploy`,
      )
      return row as {
        entity: { eid: string }
        app: { slug: string }
        created?: Stamp
        last_deploy?: Stamp
      }
    }
    let mine = await made(own)
    assertEquals(idOf(mine.created?.by), owner.person)
    assertEquals(idOf(mine.last_deploy?.by), owner.person)
    assert(mine.last_deploy?.at && idOf(mine.last_deploy?.via))

    let theirs = await made(agent)
    // Named by its grant, as its client named itself at consent (probe.ts
    // `authorizing`), not by what it said at `initialize`.
    let called = 'a roster probe'
    let probe = agentEid(owner.person, called)
    assertEquals(idOf(theirs.created?.by), probe)
    assertEquals(idOf(theirs.last_deploy?.by), probe)
    assert(theirs.last_deploy?.at && idOf(theirs.last_deploy?.via))
    let [row] = await meta(k).query(`.entity.eid=${probe}&?doc&?acts_for`) as {
      doc?: { title?: string }
      acts_for?: { person?: unknown }
    }[]
    assertEquals(row.doc?.title, called)
    assertEquals(idOf(row.acts_for?.person), owner.person)

    // Both say who made and deployed each app where people see their apps,
    // and in /admin.
    let page = async (path: string, cookie: string) => {
      let r = await k.at(k.host, path, { headers: { cookie } })
      assertEquals(r.status, 200)
      return (await r.text()).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
    }
    let today = relative(String(mine.created?.at))
    // The dashboard's row says who last changed each app where it was not
    // the person looking: the agent writing for them, by its name, never
    // themselves.
    let dashboard = await page(managePath('apps', owner.name), owner.cookie)
    let [ours, agents] = [mine.app.slug, theirs.app.slug]
    assertStringIncludes(dashboard, `/${ours} · changed ${today} `)
    assert(!dashboard.includes(`/${ours} · changed ${today} by`))
    assertStringIncludes(
      dashboard,
      `/${agents} · changed ${today} by ${called} `,
    )
    // An app last deployed before `last_deploy` was kept says its newest
    // release's, still unsaid to its own deployer.
    await meta(k).apply([{
      entity: { eid: mine.entity.eid },
      last_deploy: null,
    }])
    let again = await page(managePath('apps', owner.name), owner.cookie)
    assertStringIncludes(again, `/${ours} · changed ${today} `)
    assert(!again.includes(`/${ours} · changed ${today} by`))
    let admin = await page(`/admin/${theirs.entity.eid}`, k.owner.cookie)
    assertStringIncludes(admin, `the last ${today} by ${called} `)
    assertStringIncludes(admin, `Made ${today} by ${called} `)
  } finally {
    await k.stop()
  }
})
