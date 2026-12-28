// An invitation is nothing until its person accepts it (invite.ts, T-37880).
// Before T-37880 `member_add` wrote the seat outright, so naming a stranger's
// address put the inviter's space in the stranger's listing, their agent's
// instructions, and behind a bare app name their agent would say.
import { test } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { SUBJECT } from '@yaks/member/invite'
import {
  accepted,
  clickInvite,
  connector,
  type Kernel,
  kernel,
  meta,
  pressPeople,
  signIn,
} from './probe.ts'
import { letter, letters } from '../../packages/cloudflare-mail/testing.ts'
import type { PeopleAct } from '@yaks/member/people-rows'
import { HELLO } from '../../packages/mcp/testing.ts'
import { managePath } from '@yaks/platform/routes'

// What others shared with a person, as their browser opens it.
let sharedPage = (k: Kernel, cookie: string) =>
  k.at(k.host, managePath('shared'), { headers: { cookie } })
    .then((r) => r.text())

test('an invitation reaches nobody until its person accepts it', async () => {
  let k = await kernel()
  try {
    let jeff = await signIn(k)
    let his = connector(k, jeff.cookie)
    let mine = jeff.email.split('@')[0]
    await his.tool('app_new', { slug: 'notes', title: 'Notes' })
    await his.tool('app_files', {
      app: 'notes',
      op: 'write',
      path: 'index.html',
      content: '<h1>Notes</h1>',
    })
    await his.tool('app_deploy', { app: 'notes' })

    let ana = await signIn(k)
    let hers = connector(k, ana.cookie)
    let said = await his.tool('member_add', {
      email: ana.email,
      note: 'please look',
    })
    assertStringIncludes(said, 'accept')

    // The letter: fixed words in the subject, and the one click in the body.
    let l = await letter(k, ana.email, '/invite?t=')
    assertEquals(l.subject, SUBJECT)
    assertStringIncludes(l.body, '> please look')
    // From his space's Operator, at its address, which a reply reaches.
    assertEquals(l.from, `${mine}@yaks.app`)
    assertStringIncludes(l.body, 'Reply to this email')

    // Pending: not in her listing, not behind a bare app name, not in what
    // her agent is told.
    let reach = async () => {
      let listed = await hers.tool('app_list')
      let init = await connector(k, ana.cookie).call('initialize', HELLO)
      let files = await hers.tool('app_files', { app: 'notes', op: 'list' })
        .catch((e) => String(e))
      return { listed, init: String(init.instructions), files }
    }
    let before = await reach()
    assertEquals(before.listed.includes(`${mine}.yaks.app`), false)
    assertEquals(before.init.includes(mine), false)
    assertEquals(before.files.includes('index.html'), false)

    // A browser signed in as nobody, or as somebody else, accepts nothing on
    // opening the link: it is shown the press that signs in as the address
    // the letter went to, and told what the letter told, who invited them to
    // what, and no more: the note stays in the letter.
    for (let cookie of [undefined, jeff.cookie]) {
      let page = await clickInvite(k, ana.email, cookie)
      assertEquals(page.status, 200)
      let said = await page.text()
      assertStringIncludes(said, ana.email)
      assertStringIncludes(said, `${mine} invited you to use`)
      assertStringIncludes(said, `${mine}.yaks.app`)
      assert(!said.includes('please look'))
      assertStringIncludes(said, 'action="/invite"')
    }
    // Signed in as somebody else, they are asked which account.
    assertStringIncludes(
      await (await clickInvite(k, ana.email, jeff.cookie)).text(),
      `Stay as ${jeff.email}`,
    )
    assertEquals((await reach()).listed.includes(`${mine}.yaks.app`), false)

    // Her click, signed in as her: accepted, and she lands on the space.
    assertEquals(
      await accepted(k, ana.email, ana.cookie),
      `https://${mine}.yaks.app/`,
    )
    let after = await reach()
    assertStringIncludes(after.listed, `${mine}.yaks.app`)
    assertStringIncludes(after.files, 'index.html')
    // Her dashboard lists the space's apps as shared with her.
    assertStringIncludes(
      await sharedPage(k, ana.cookie),
      `href="https://${mine}.yaks.app/notes/"`,
    )
    // The letter's link still takes her there after it has been used.
    assertEquals(
      await accepted(k, ana.email, ana.cookie),
      `https://${mine}.yaks.app/`,
    )

    // The letter spent none of his space's monthly emails (T-131892).
    let [row] = await meta(k).query(
      `.space.slug=${mine}&?meter`,
    ) as { meter?: { emails?: number } }[]
    assertEquals(row.meter?.emails ?? 0, 0)

    // A pending invitation is withdrawn by member_remove, and its link then
    // opens onto nothing.
    let bo = await signIn(k)
    await his.tool('member_add', { email: bo.email, app: 'notes' })
    assertStringIncludes(
      await his.tool('member_remove', { email: bo.email, app: 'notes' }),
      'withdrawn',
    )
    let gone = await clickInvite(k, bo.email, bo.cookie)
    assertEquals(gone.status, 410)
    await gone.body?.cancel()
    assert(
      !(await connector(k, bo.cookie).tool('app_list')).includes(
        `${mine}.yaks.app`,
      ),
    )
  } finally {
    await k.stop()
  }
})

test('the People page invites, changes roles and takes people off the way member_add and member_remove do', async () => {
  let k = await kernel()
  try {
    let jeff = await signIn(k)
    await connector(k, jeff.cookie).tool('app_new', {
      slug: 'notes',
      title: 'Notes',
    })
    let mine = jeff.email.split('@')[0]
    let roster = managePath('people', mine)
    let page = () =>
      k.at(k.host, roster, { headers: { cookie: jeff.cookie } })
        .then((r) => r.text())
    let press = (act: PeopleAct, args: Record<string, string>) =>
      pressPeople(k, jeff, mine, act, args)
    assertStringIncludes(await page(), 'Email, phone or name')

    let ana = await signIn(k)
    let sent = await press('memberAdd', {
      email: ana.email,
      app: 'notes',
      role: 'viewer',
      note: 'have a look',
    })
    assertEquals(sent, { status: 200, said: 'Invitation sent.' })
    let l = await letter(k, ana.email, '/invite?t=')
    assertStringIncludes(l.body, '> have a look')
    let listed = await page()
    assertStringIncludes(listed, 'Notes · app-only access')
    assertStringIncludes(listed, ana.email)
    assertStringIncludes(listed, '>Viewer</')

    // Withdrawn from its row, the invitation is gone from the page.
    let gone = await press('memberRemove', { email: ana.email, app: 'notes' })
    assertEquals(gone, { status: 200, said: 'Removed.' })
    assert(!(await page()).includes(ana.email))

    // A member who accepted is taken off the same way.
    let bo = await signIn(k)
    await press('memberAdd', { email: bo.email })
    await accepted(k, bo.email, bo.cookie)
    assertStringIncludes(await page(), `aria-label="Remove ${bo.email}"`)
    // Their role changes from their row, as member_add changes it.
    assertEquals(
      await press('memberRoles', { email: bo.email, roles: 'viewer' }),
      { status: 200, said: 'Saved role.' },
    )
    assertEquals(
      (await k.dir.member((await k.dir.space(mine))!, bo.person))?.role,
      'viewer',
    )
    await press('memberRemove', { email: bo.email })
    assert(!(await page()).includes(bo.email))
    assert(
      !(await connector(k, bo.cookie).tool('app_list')).includes('notes'),
    )

    // The last owner cannot become an editor until another owner is in place.
    let refused = await press('memberAdd', { email: jeff.email })
    assertEquals(refused.status, 409)
    assertStringIncludes(refused.said, 'Add or promote another owner')
    let kept = await press('memberRoles', {
      email: jeff.email,
      roles: 'editor',
    })
    assertEquals(kept.status, 409)
    assertStringIncludes(kept.said, 'Add or promote another owner')
  } finally {
    await k.stop()
  }
})

// The letter's link proves its address, as a sign-in letter's does
// (T-162634): one press signs a newcomer to yaks.app in and opens what was
// shared, with no code, and the link does it once.
test('pressing accept on the letter signs its person in and opens the app', async () => {
  let k = await kernel()
  try {
    let jeff = await signIn(k)
    let his = connector(k, jeff.cookie)
    let mine = jeff.email.split('@')[0]
    await his.tool('app_new', { slug: 'notes', title: 'Notes' })
    let cara = `cara-${crypto.randomUUID().slice(0, 8)}@${k.host}`
    await his.tool('member_add', { email: cara, app: 'notes' })
    let l = await letter(k, cara, '/invite?t=')
    assertStringIncludes(l.body, `signs you in as ${cara}`)
    let t = new URL(/https:\/\/\S+\/invite\?t=\S+/.exec(l.body)![0])
      .searchParams.get('t')!
    let press = () =>
      k.at(k.host, '/invite', {
        method: 'POST',
        redirect: 'manual',
        body: new URLSearchParams({ t }),
      })

    let pressed = await press()
    await pressed.body?.cancel()
    assertEquals(pressed.status, 303)
    assertEquals(
      pressed.headers.get('location'),
      `https://${mine}.yaks.app/notes/`,
    )
    let cookie = (pressed.headers.get('set-cookie') ?? '').split(';')[0]
    assert(cookie, 'the press set a session')
    await k.deliveries?.()
    assertStringIncludes(
      await sharedPage(k, cookie),
      `href="https://${mine}.yaks.app/notes/"`,
    )
    // No code letter went: the invitation is the only letter she has.
    assertEquals(
      (await letters(k, cara)).filter((x) => /\d{6}/.test(x.subject)),
      [],
    )

    // Pressed again, signed out, it signs nobody in: it asks for a sign-in
    // and comes back.
    let again = await press()
    await again.body?.cancel()
    assertEquals(again.status, 303)
    assertStringIncludes(again.headers.get('location')!, '/login?return=')
    assertEquals(again.headers.get('set-cookie'), null)
  } finally {
    await k.stop()
  }
})
