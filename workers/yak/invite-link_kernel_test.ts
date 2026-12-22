// An invite link (invite.ts `joining`, T-8115): made from a name or a number,
// it lets the first person who opens it and signs in join, once.
import { test } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { connector, type Kernel, kernel, signIn } from './probe.ts'
import { managePath } from '@yaks/platform/routes'

let linkIn = (said: string) =>
  new URL(/https:\/\/\S+\/invite\/\w+/.exec(said)![0])
let open = (k: Kernel, link: URL, cookie = '', method = 'GET') =>
  k.at(link.host, link.pathname, {
    method,
    redirect: 'manual',
    headers: { ...cookie ? { cookie } : {} },
  })
let went = async (r: Response) => {
  await r.body?.cancel()
  return [r.status, r.headers.get('location')]
}

test('an invite link joins the first person who signs in on it, once', async () => {
  let k = await kernel()
  try {
    let jeff = await signIn(k)
    let his = connector(k, jeff.cookie)
    let mine = jeff.email.split('@')[0]
    let home = `https://${mine}.yaks.app/`
    let space = (await k.dir.space(mine))!
    let page = async () =>
      await (await k.at(k.host, managePath('people', mine), {
        headers: { cookie: jeff.cookie },
      })).text()
    let link = linkIn(
      await his.tool('member_add', { name: 'Sam Reed', role: 'viewer' }),
    )
    let code = link.pathname.split('/').at(-1)!

    // Pending under the name on the owner's page, with its link.
    let listed = await page()
    assertStringIncludes(listed, 'Sam Reed')
    assertStringIncludes(listed, link.href)
    assertStringIncludes(listed, 'Invite link, not used yet')

    // Its maker opening it spends nothing.
    assertEquals(await went(await open(k, link, jeff.cookie)), [303, home])
    assertEquals((await k.dir.inviteLink({ code }))?.used, null)

    // Signed in already, somebody is asked before joining.
    let bo = await signIn(k)
    let asked = await open(k, link, bo.cookie)
    assertEquals(asked.status, 200)
    assertStringIncludes(await asked.text(), 'Join')
    assertEquals(await k.dir.member(space, bo.person), null)

    // Signed out, the card says what signing in joins; back from signing in,
    // they are in.
    let card = await open(k, link)
    assertEquals(card.status, 200)
    let kept = card.headers.getSetCookie().map((c) => c.split(';')[0])
    let html = await card.text()
    assertStringIncludes(html, 'invited you to')
    assertStringIncludes(html, 'name="address"')
    let ana = await signIn(k)
    assertEquals(
      await went(await open(k, link, [ana.cookie, ...kept].join('; '))),
      [303, home],
    )
    assertEquals((await k.dir.member(space, ana.person))?.role, 'viewer')
    assertEquals((await k.dir.inviteLink({ code }))?.used, ana.person)
    assert(!(await page()).includes(link.href))

    // Spent: it admits nobody else, and still opens for whoever joined.
    assertEquals((await went(await open(k, link, bo.cookie, 'POST')))[0], 410)
    assertEquals(await k.dir.member(space, bo.person), null)
    assertEquals(await went(await open(k, link, ana.cookie)), [303, home])
  } finally {
    await k.stop()
  }
})

test('a link to one app grants that app, and a withdrawn link admits nobody', async () => {
  let k = await kernel()
  try {
    let jeff = await signIn(k)
    let his = connector(k, jeff.cookie)
    let mine = jeff.email.split('@')[0]
    let space = (await k.dir.space(mine))!
    await his.tool('app_new', { slug: 'notes', title: 'Notes' })
    let app = (await k.dir.app(space, 'notes'))!
    let make = async (who: Record<string, string>) =>
      linkIn(await his.tool('member_add', { ...who, app: 'notes' }))

    let link = await make({ phone: '(269) 555-0142' })
    let bo = await signIn(k)
    assertEquals(await went(await open(k, link, bo.cookie, 'POST')), [
      303,
      `https://${mine}.yaks.app/notes/`,
    ])
    assertEquals((await k.dir.grant(app, bo.person))?.access, 'editor')
    assertEquals(await k.dir.member(space, bo.person), null)

    let gone = await make({ name: 'Cy' })
    let code = gone.pathname.split('/').at(-1)!
    let { eid } = (await k.dir.inviteLink({ code }))!
    assertStringIncludes(
      await his.tool('member_remove', { invite: eid }),
      'withdrawn',
    )
    let cy = await signIn(k)
    assertEquals((await went(await open(k, gone, cy.cookie, 'POST')))[0], 410)
    assertEquals(await k.dir.grant(app, cy.person), null)
  } finally {
    await k.stop()
  }
})
