// A space's own number end to end through the connector (numbers.ts): found
// at its price, bought from the space's budget, its toll-free verification
// filed and read back, put on the space and then an app, and given back on
// its owner's press on the letter number_release asks for; and
// a number bought again, charged its next month, and released when its space
// is erased. The
// provider is Telnyx in memory: what is on offer, what is held, and every
// call, so nothing is bought.
import { updatesFound, updatesRead } from '@yaks/dashboard/updates-read'
import { line as q } from '@yaks/query'
import { keyed } from '@yaks/key'
import { test, until } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import { next } from '@yaks/wake'
import {
  connector,
  fresh,
  seed,
  signedIn,
  signIn as browserSignIn,
  spaceAct,
  unique,
} from './probe.ts'
import { letters } from '../../packages/cloudflare-mail/testing.ts'
import { endpoints } from './endpoints.ts'
import { doomed, ticket as spaceTicket } from '@yaks/directory/erase'
import { closed, erase, untrashSpace } from './erase.ts'
import { collected } from './erase-testing.ts'
import { door, ticket } from '@yaks/identity/confirm'
import { managePath } from '@yaks/platform/routes'
import { arrived } from './operator-texts.ts'
import { appTexter } from './app-texts.ts'
import { phoneOf } from './phones.ts'
import { rang } from '@yaks/operator/operator-call-doors'
import { callsHost } from './calls-host.ts'
import { monthly } from '@yaks/phone/number-tools'
import { returnNumber } from '@yaks/phone/number-release'
import { released } from '@yaks/phone/number-tools'
import { keeping } from './numbers.ts'
import { excluding, meta } from './speaks.ts'
import {
  allowed,
  minutes,
  month,
  orders,
  pointed,
} from '@yaks/phone/number-upkeep'
import { restoredNumber } from './number-trash.ts'
import { stamp } from './directory.ts'
import { GRACE } from '@yaks/store/trash-expiry'
import { finishRelease } from '@yaks/phone/number-release'
import { usage } from '@yaks/phone/resale'
import { locatedEid } from '@yaks/friends/located'
import type { Env } from './env.ts'

let FREE = '+18335550100'
let held = new Set<string>()
let unansweredTelnyx = false
let calls: string[] = []
let routed: string[] = []
let filed: Record<string, unknown>[] = []
let telnyx = endpoints(globalThis).open(async (req) => {
  let url = new URL(req.url)
  let path = url.pathname
  calls.push(`${req.method} ${path}`)
  let body = req.method == 'GET' || req.method == 'DELETE'
    ? {}
    : await req.json()
  if (path == '/calls/pointed/actions/answer') {
    return Response.json({ data: {} })
  }
  if (path == '/calls/retired/actions/reject') {
    return Response.json({ data: {} })
  }
  if (path == '/credential_connections' && req.method == 'GET') {
    assertEquals(
      url.searchParams.get('filter[connection_name][contains]'),
      `yaks-number-${FREE.slice(1)}-`,
    )
    return Response.json({ data: [] })
  }
  if (path == '/messaging_profiles') {
    return Response.json({ data: [{ id: 'profile-1' }] })
  }
  if (path == '/available_phone_numbers') {
    let want = url.searchParams.get('filter[phone_number][starts_with]')
    return Response.json({
      data: [FREE].filter((n) => !held.has(n) && (!want || n == want)).map(
        (phone_number) => ({
          phone_number,
          cost_information: {
            upfront_cost: '1.00000',
            monthly_cost: '1.00000',
            currency: 'USD',
          },
          features: [{ name: 'sms' }, { name: 'voice' }],
        }),
      ),
    })
  }
  if (path == '/number_orders') {
    if (unansweredTelnyx) return new Response('', { status: 504 })
    held.add(body.phone_numbers[0].phone_number)
    return Response.json({ data: { id: 'order-1', status: 'success' } })
  }
  if (path == '/phone_numbers' && req.method == 'GET') {
    return Response.json({
      data: [...held].map((phone_number) => ({
        id: 'number-1',
        phone_number,
        status: 'active',
      })),
    })
  }
  if (path == '/call_control_applications') {
    return Response.json({
      data: [{ id: 'app-1', application_name: 'yaks.app Operator' }],
    })
  }
  if (path == '/phone_numbers/number-1' && req.method == 'PATCH') {
    routed.push(body.connection_id)
    return Response.json({ data: {} })
  }
  if (path == '/phone_numbers/number-1') {
    held.delete(FREE)
    return Response.json({ data: {} })
  }
  if (path.startsWith('/messaging_tollfree/verification/requests')) {
    if (req.method == 'POST') filed.push(body)
    return Response.json({
      id: 'tfv-1',
      verificationStatus: req.method == 'POST'
        ? 'In Progress'
        : 'Waiting For Customer',
      reason: req.method == 'POST' ? null : 'Add a picture of the sign-up card',
      phoneNumbers: [{ phoneNumber: FREE }],
    })
  }
  return Response.json({ errors: [{ detail: 'unknown' }] }, { status: 404 })
})

let church = {
  business: {
    name: 'Laurel Ridge Church',
    website: 'https://laurelridge.yaks.app',
    street: '1 Main St',
    city: 'Sturgis',
    state: 'MI',
    zip: '49091',
    entity: 'non_profit',
    ein: '12-3456789',
  },
  contact: {
    first: 'Ann',
    last: 'Lee',
    email: 'ann@example.org',
    phone: '+12695550142',
  },
  use_case: 'Religious Services',
  summary: 'Service times and prayer requests to members who signed up.',
  sample: 'Laurel Ridge: Service is at 10am Sunday. Reply STOP to opt out.',
  volume: '1,000',
  opt_in: 'Members sign up on a card at church.',
  opt_in_images: ['https://example.org/card.png'],
}

test('a space finds, buys, verifies, assigns and releases a toll-free number of its own', async () => {
  let env!: Env
  let k = await fresh({}, (e) => {
    env = e
    Object.assign(e, {
      PHONE_SENDER: { via: 'telnyx', number: '+18005550199' },
      TELNYX_API: telnyx.url,
      TELNYX_API_KEY: 'a-key',
      // Speech is on, so a call to the Operator is answered.
      DEEPGRAM_API_KEY: 'a-key',
    })
  })
  try {
    // Hourly upkeep can check the order before the buy clears its pending mark.
    // Keep its carrier reads out of the call sequence this test checks.
    await stamp(env, {
      entities: [{ entity: { eid: 'yak-meter' }, wake: { at: null } }],
    })
    await k.settled()

    let slug = unique('ridge')
    let { cookie, eids, person, email } = await seed(k, [
      { slug, apps: ['members'] },
    ])
    let agent = connector(k, cookie)
    let tool = (name: string, args: Record<string, unknown> = {}) =>
      agent.tool(name, { space: slug, ...args })

    let beforeInvalid = calls.length
    for (
      let number of [
        'not-a-number',
        '18335550100',
        '+0123',
        '+1234567890123456',
      ]
    ) {
      await assertRejects(() => tool('number_buy', { number }), Error, 'E.164')
    }
    assertEquals(calls.length, beforeInvalid)

    assertStringIncludes(
      await tool('number_find', { toll_free: true }),
      `${FREE} (833) 555-0100 — $1.00 up front and $2.00 per month`,
    )
    assertStringIncludes(
      await tool('number_buy', { number: FREE }),
      '$3.00 of it from this month',
    )
    let { message } = await assertRejects(
      () => tool('number_status', { number: '+18335550199' }),
      Error,
      'holds no number +18335550199',
    )
    assertStringIncludes(message, `Set number to one of ${FREE}.`)
    assertStringIncludes(
      await tool('number_status', { number: FREE }),
      '(833) 555-0100',
    )
    assertEquals((await k.dir.at(eids[slug]))?.meter?.texts, 3)
    assertEquals(
      await tool('number_find', { toll_free: true }),
      'No number on offer matches that.',
    )
    await assertRejects(() => tool('number_buy', { number: FREE }))

    assertStringIncludes(
      await tool('number_verify', { number: FREE, ...church }),
      'Filed the toll-free verification for (833) 555-0100 (tfv-1): In Progress',
    )
    assertEquals(filed[0].useCase, 'Religious Services')
    assertEquals(filed[0].entityType, 'NON_PROFIT')
    assertEquals(filed[0].isvReseller, 'yaks.app')
    assertEquals(
      await tool('number_status'),
      '(833) 555-0100 — not assigned yet, and calls hear one greeting; ' +
        '$1.00 up front and $2.00 per month; ' +
        'verification needed (Waiting For Customer): Add a picture of the ' +
        'sign-up card; approved for calls, texts to people who know it',
    )

    // Only yaks.app's own space puts a number in the shared pool.
    await assertRejects(
      () => tool('number_assign', { number: FREE, pool: true }),
      Error,
      "Only yaks.app's own space",
    )
    await tool('number_assign', { number: FREE })
    assertEquals((await k.dir.textSpace(FREE))?.sender, {
      via: 'telnyx',
      number: FREE,
    })
    // Moving its texts to an app leaves its calls with the Operator, and
    // calls alone points them back and forth with the texts left there.
    let operator = `calls go to ${slug}'s Operator`
    let rings = async () => {
      await rang(callsHost(env), 'telnyx', {
        id: 'pointed',
        from: '+12695550142',
        to: FREE,
        at: new Date().toISOString(),
      })
      return calls.at(-1)
    }
    assertStringIncludes(
      await tool('number_assign', { number: FREE, app: 'members' }),
      operator,
    )
    assertEquals(await k.dir.textSpace(FREE), null)
    assertEquals((await k.dir.lined(FREE))?.app.slug, 'members')
    assertStringIncludes(
      await tool('number_status'),
      `texts for ${slug}/members, and ${operator}`,
    )
    assertEquals(await rings(), 'POST /calls/pointed/actions/answer')
    assertStringIncludes(
      await tool('number_assign', { number: FREE, calls: 'greeting' }),
      `texts for ${slug}/members, and calls hear one greeting`,
    )
    assertStringIncludes(
      await tool('number_assign', { number: FREE, calls: 'operator' }),
      `texts for ${slug}/members, and ${operator}`,
    )
    assertEquals((await k.dir.lined(FREE))?.app.slug, 'members')

    let space = (await k.dir.space(slug))!
    let [owned] = await k.dir.lines(space)
    let oldLink = door(
      slug,
      'number',
      owned.eid,
      await ticket('number', space, owned.eid, person, env.SESSION_SECRET!),
    )
    let post = (path: string, values: Record<string, string>) =>
      k.at('yaks.app', path, {
        method: 'POST',
        headers: {
          cookie,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams(values).toString(),
      })
    let trash = managePath('trash', slug)
    let readTrash = async () =>
      await (await k.at('yaks.app', trash, { headers: { cookie } })).text()
    let cached = appTexter(env, () => FREE, () => space.eid, () => null)

    assertStringIncludes(
      await tool('number_release', { number: FREE }),
      'is in the trash',
    )
    assertEquals(held.size, 1)
    assert((await k.dir.lines(space))[0].trashed)
    assertStringIncludes(
      await tool('number_status'),
      'in the trash',
    )
    await assertRejects(() => tool('number_assign', { number: FREE }))
    assertStringIncludes(await readTrash(), '(833) 555-0100')
    assertStringIncludes(await readTrash(), '$2.00 per month')
    await assertRejects(
      () => cached.send({ to: '+12695550142', text: 'Queued before release' }),
      Error,
      'This phone number is in the trash.',
    )
    let phone = await phoneOf(env, { via: 'telnyx', number: FREE })
    await assertRejects(
      () => phone.send({ to: '+12695550142', text: 'Still held' }),
      Error,
      'This phone number is in the trash.',
    )
    let before = calls.length
    for (let text of ['hello', 'STOP', 'HELP', 'START']) {
      await arrived(env, {
        via: 'telnyx',
        rcs: false,
        id: crypto.randomUUID(),
        from: '+12695550142',
        to: FREE,
        text,
        media: [],
        at: new Date().toISOString(),
      })
    }
    assertEquals(calls.length, before)
    await rang(callsHost(env), 'telnyx', {
      id: 'retired',
      from: '+12695550142',
      to: FREE,
      at: new Date().toISOString(),
    })
    assertEquals(calls.at(-1), 'POST /calls/retired/actions/reject')

    // Restore keeps the number, assignment, verification and billing clock.
    let back = await spaceAct(k, { person, cookie }, space.eid, {
      restoreBinned: { item: owned.eid },
    })
    assertEquals(back.status, 200, await back.clone().text())
    assertEquals((await k.dir.lines(space))[0], owned)
    // Its calls are brought to the webhook that answers them.
    assertEquals(routed.at(-1), 'app-1')
    assertEquals((await k.dir.lined(FREE))?.app.slug, 'members')
    assertStringIncludes(await readTrash(), 'Trash is empty')
    let early = `/space/${slug}/confirm/numbererase/${owned.eid}`
    assertEquals((await post(early, { confirm: FREE })).status, 409)
    assertEquals(held.size, 1)

    // Links already in an inbox still trash rather than returning it early.
    let old = new URL(oldLink)
    assertStringIncludes(
      await (await k.at('yaks.app', old.pathname + old.search, {
        headers: { cookie },
      })).text(),
      'What stops until restored',
    )
    await post(old.pathname, { t: old.searchParams.get('t')! })
    assert((await k.dir.lines(space))[0].trashed)
    assertEquals(held.size, 1)

    // Asking again mails the irreversible act, and only its press returns it.
    assertStringIncludes(
      await tool('number_release', { number: FREE }),
      'nothing has happened yet',
    )
    let mail = await until(
      () => letters(k, email).findLast((l) => l.subject.includes('Return')),
      { label: 'the return letter' },
    )
    let page =
      /https:\/\/yaks\.app(\/space\/\S+\/confirm\/numbererase\/\S+)\?t=(\S+)/
        .exec(mail!.body)!
    assertStringIncludes(
      await (await k.at('yaks.app', page[1] + '?t=' + page[2], {
        headers: { cookie },
      })).text(),
      'What goes, for good',
    )
    assertEquals(held.size, 1)
    assertEquals((await post(page[1], { confirm: 'wrong' })).status, 400)
    let pressed = await post(page[1], { t: decodeURIComponent(page[2]) })
    assertStringIncludes(await pressed.text(), 'costs nothing from now on')
    assertEquals(held.size, 0)
    assertEquals(await k.dir.lined(FREE), null)
    assertEquals(await k.dir.trash([owned.eid]), [])
    await assertRejects(
      () => cached.send({ to: '+12695550142', text: 'Returned' }),
      Error,
      'no longer assigned',
    )
    await arrived(env, {
      via: 'telnyx',
      rcs: false,
      id: crypto.randomUUID(),
      from: '+12695550142',
      to: FREE,
      text: 'HELP',
      media: [],
      at: new Date().toISOString(),
    })
    assertStringIncludes(await tool('number_status'), 'holds no number')
    assertEquals(
      calls.filter((c) =>
        !c.includes('messaging_profiles') && c != 'GET /credential_connections'
      ),
      [
        'GET /available_phone_numbers',
        'GET /available_phone_numbers',
        'POST /number_orders',
        'GET /available_phone_numbers',
        'GET /available_phone_numbers',
        'POST /messaging_tollfree/verification/requests',
        'GET /messaging_tollfree/verification/requests/tfv-1',
        'GET /messaging_tollfree/verification/requests/tfv-1',
        // Its calls still went to the Operator once its texts were an app's.
        'POST /calls/pointed/actions/answer',
        'POST /calls/retired/actions/reject',
        // Restored: its calls are routed here again.
        'GET /phone_numbers',
        'GET /call_control_applications',
        'PATCH /phone_numbers/number-1',
        'GET /phone_numbers',
        'DELETE /phone_numbers/number-1',
      ],
    )

    // Bought again, its row wakes on that day next month and spends a month.
    let bought = Date.now()
    await tool('number_buy', { number: FREE })
    let [line] = await k.dir.read(q`.phone_line.number=${FREE} ?wake`)
    let wake = line.wake as { every: string; at: string }
    assertEquals(wake.every, monthly(new Date(bought)))
    assert(Date.parse(wake.at) - bought > 27 * 86_400_000)
    await tool('number_release', { number: FREE })
    await k.dir.stamp({
      entities: [{
        entity: line.entity,
        wake: { at: new Date().toISOString() },
      }],
    })
    await until(async () => (await k.dir.at(eids[slug]))?.meter?.texts == 8, {
      label: 'the next month spent',
    })
    let [after] = await k.dir.read(q`.phone_line.number=${FREE} ?wake ?fired`)
    // The same firing run again charges nothing more.
    let fired = new Date((after.fired as { at: string }).at)
    assertEquals(await month(keeping(env), line.entity.eid, fired), false)
    assertEquals((await k.dir.at(eids[slug]))?.meter?.texts, 8)
    assertEquals(
      (after.wake as { at: string }).at,
      next(wake.every, Date.now()),
    )

    let mark = (await k.dir.lines(space))[0].trashed!
    let goes = Date.parse(mark.until!)
    assert(Math.abs(goes - Date.parse(mark.at) - GRACE) < 60_000)
    await collected(env, new Date(goes - 1))
    assertEquals(held.size, 1)
    // On its date the number goes back to the phone company.
    await collected(env, new Date(goes))
    assertEquals(held.size, 0)
    assertEquals(await k.dir.lines(space), [])

    // Space erasure also honors grace, preserving its ownership and budget.
    await tool('number_buy', { number: FREE })
    await tool('number_assign', { number: FREE })
    space = (await k.dir.space(slug))!
    let out = await erase(env, k.dir, await doomed(k.dir, space), {
      person,
      role: 'owner',
    })
    assert(out.trashed)
    assertEquals(held.size, 1)
    space = (await k.dir.space(slug))!
    assert(space.trashed)
    let count = calls.length
    await arrived(env, {
      via: 'telnyx',
      rcs: false,
      id: crypto.randomUUID(),
      from: '+12695550142',
      to: FREE,
      text: 'HELP',
      media: [],
      at: new Date().toISOString(),
    })
    assertEquals(calls.length, count)
    // A space restore recovers its still held line as well.
    await untrashSpace(env, k.dir, space, { person, role: 'owner' })
    assertEquals((await k.dir.textSpace(FREE))?.eid, space.eid)
    space = (await k.dir.space(slug))!
    await erase(env, k.dir, await doomed(k.dir, space), {
      person,
      role: 'owner',
    })
    space = (await k.dir.space(slug))!
    let deadline = Date.parse(space.trashed!.until!)
    let [last] = await k.dir.lines(space)
    await collected(env, new Date(deadline - 1))
    assertEquals(held.size, 1)
    await collected(env, new Date(deadline))
    assertEquals(await k.dir.space(slug), null)
    // The return is owed in the commit that buried the space, and finished by
    // its own wake.
    assert(await returnNumber(keeping(env), last.eid))
    assertEquals(held.size, 0)
  } finally {
    await k.stop()
  }
})

// voip.ms in memory: what is on offer, the sub-accounts and numbers held,
// where each number's texts go, and every method called.
let LOCAL = '+12692015487'
let vms = {
  held: new Map<string, { routing: string; callback?: string }>(),
  // each sub-account by id: its name, and where its calls out may come from
  // where it is restricted (voip.ms `ip_restriction`)
  accounts: new Map<string, {
    account: string
    username: string
    description: string
    password: string
    only?: string
  }>(),
  groups: new Map<
    string,
    { ring_group: string; name: string; members: string }
  >(),
  // the passwords every setSubAccount said
  passwords: [] as string[],
  asked: [] as URLSearchParams[],
  cdr: [] as Record<string, string>[],
  slow: 0,
  unansweredOrder: false,
  slowHangup: 0,
  slowRestriction: false,
  slowGroups: 0,
  slowCancel: null as 'held' | 'returned' | null,
}
let voipmsApi = endpoints(globalThis).open((req) => {
  let q = new URL(req.url).searchParams
  vms.asked.push(q)
  let ok = (more: object = {}) => Response.json({ status: 'success', ...more })
  let did = (d: string) => ({
    did: d,
    ratecenter: d.startsWith('269') ? 'BATTLE CRK' : 'DETROITZN1',
    state: 'MI',
    perminute_setup: '0.40',
    perminute_monthly: '1.10',
    sms: 1,
  })
  let offered = ['2692015487', '3135550100']
    .filter((d) => !vms.held.has(d)).map(did)
  switch (q.get('method')) {
    case 'searchDIDsUSA':
      return ok({
        dids: offered.filter((d) => d.did.startsWith(q.get('query')!)),
      })
    case 'getRateCentersUSA':
      return ok({
        ratecenters: [{ ratecenter: 'BATTLE CRK' }, { ratecenter: 'GRANT' }],
      })
    case 'getDIDsUSA':
      return ok({
        dids: offered.filter((d) =>
          !q.get('ratecenter') || d.ratecenter == q.get('ratecenter')
        ),
      })
    case 'createSubAccount': {
      let id = crypto.randomUUID()
      let username = q.get('username')!
      let account = `100_${username}`
      vms.accounts.set(id, {
        account,
        username,
        description: q.get('description')!,
        password: q.get('password')!,
        only: q.get('enable_ip_restriction') == '1'
          ? q.get('ip_restriction')!
          : undefined,
      })
      return ok({ id, account })
    }
    case 'delSubAccount':
      vms.accounts.delete(q.get('id')!)
      return ok()
    case 'getSubAccounts':
      return ok({
        accounts: [...vms.accounts].map(([id, { only, ...account }]) => ({
          id,
          ...account,
          enable_ip_restriction: only ? '1' : '0',
          ip_restriction: only ?? '',
        })),
      })
    case 'setSubAccount': {
      if (q.get('enable_ip_restriction') == '1' && vms.slowRestriction) {
        return new Response('', { status: 522 })
      }
      let one = vms.accounts.get(q.get('id')!)!
      vms.passwords.push(q.get('password')!)
      one.only = q.get('enable_ip_restriction') == '1'
        ? q.get('ip_restriction')!
        : undefined
      return ok()
    }
    case 'getServersInfo':
      return ok({ servers: [{ server_hostname: 'chicago1.voip.ms' }] })
    case 'getRingGroups':
      if (vms.slowGroups > 0) {
        vms.slowGroups--
        return new Response('', { status: 522 })
      }
      return ok({ ring_groups: [...vms.groups.values()] })
    case 'setRingGroup': {
      let ring_group = q.get('ring_group') ?? '1'
      vms.groups.set(ring_group, {
        ring_group,
        name: q.get('name')!,
        members: q.get('members')!,
      })
      return ok({ ring_group })
    }
    case 'delRingGroup':
      vms.groups.delete(q.get('ringgroup')!)
      return ok()
    case 'orderDID':
      if (vms.unansweredOrder) return new Response('', { status: 522 })
      vms.held.set(q.get('did')!, { routing: q.get('routing')! })
      return ok()
    case 'setDIDRouting':
      if (q.get('routing') == 'sys:hangup' && vms.slowHangup > 0) {
        vms.slowHangup--
        return new Response('', { status: 522 })
      }
      vms.held.get(q.get('did')!)!.routing = q.get('routing')!
      return ok()
    case 'getDIDsInfo': {
      let dids = [...vms.held].filter(([d]) =>
        !q.get('did') || d == q.get('did')
      )
        .map(([did, { routing }]) => ({ did, routing, sms_enabled: '1' }))
      return dids.length || !q.get('did')
        ? ok({ dids })
        : Response.json({ status: 'invalid_did' })
    }
    case 'setSMS':
      if (vms.slow > 0 && vms.slow--) return new Response('', { status: 503 })
      vms.held.get(q.get('did')!)!.callback = q.get('url_callback')!
      return ok()
    case 'cancelDID':
      if (vms.slowCancel == 'held') return new Response('', { status: 522 })
      vms.held.delete(q.get('did')!)
      if (vms.slowCancel) return new Response('', { status: 522 })
      return ok()
    case 'sendSMS':
      return ok({ sms: 7 })
    case 'getMediaMMS':
      return Response.json({ status: 'invalid_mms' })
    case 'getCDR':
      return ok({ cdr: vms.cdr })
  }
  return Response.json({ status: 'invalid_method' })
})

test('a Telnyx order with no answer keeps its line and budget hold until the number shows', async () => {
  let env!: Env
  let k = await fresh({}, (e) => {
    env = e
    Object.assign(e, {
      PHONE_SENDER: { via: 'telnyx', number: '+18005550199' },
      TELNYX_API: telnyx.url,
      TELNYX_API_KEY: 'a-key',
    })
  })
  try {
    held.clear()
    let slug = unique('lost')
    let { cookie, eids } = await seed(k, [{ slug, apps: [] }])
    let agent = connector(k, cookie)
    let buy = () => agent.tool('number_buy', { space: slug, number: FREE })
    let placed = () => calls.filter((c) => c == 'POST /number_orders').length
    let before = placed()
    unansweredTelnyx = true
    try {
      assertStringIncludes(await buy(), 'still confirming')
      assertStringIncludes(await buy(), 'still confirming')
    } finally {
      unansweredTelnyx = false
    }
    assertEquals(placed() - before, 1)
    await orders(keeping(env), new Date())
    let [waiting] = await k.dir.lines({ eid: eids[slug] })
    assert(waiting.ordering)
    held.add(FREE)
    await orders(keeping(env), new Date())
    let [bought] = await k.dir.lines({ eid: eids[slug] })
    assertEquals(bought.eid, waiting.eid)
    assert(!bought.ordering)
    assertEquals((await k.dir.at(eids[slug]))?.meter?.texts, 3)
    assertEquals(placed() - before, 1)
  } finally {
    held.clear()
    await k.stop()
    await telnyx.stop()
  }
})

test('a space buys a local voip.ms number by area code at its price and our margin, hears texts at it, signs a softphone in and gives it back', async () => {
  let env!: Env
  let k = await fresh({}, (e) => {
    env = e
    Object.assign(e, {
      PHONE_SENDER: { via: 'telnyx', number: '+18005550199' },
      TELNYX_API: telnyx.url,
      TELNYX_API_KEY: 'a-key',
      VOIPMS_API: voipmsApi.url,
      VOIPMS_USERNAME: 'us@example.com',
      VOIPMS_API_PASSWORD: 'pw',
    })
  })
  try {
    let slug = unique('home')
    let { cookie, eids, person: me } = await seed(k, [{ slug, apps: [] }])
    let agent = connector(k, cookie)
    let tool = (name: string, args: Record<string, unknown> = {}) =>
      agent.tool(name, { space: slug, ...args })

    let offer = `${LOCAL} (269) 201-5487 (BATTLE CRK, MI) — ` +
      '$0.40 up front and $2.10 per month'
    assertStringIncludes(await tool('number_find', { area: '269' }), offer)
    assertStringIncludes(
      await tool('number_find', { state: 'MI', city: 'Battle Creek' }),
      offer,
    )
    // Named nowhere, a number is looked for near the person: their phone's
    // area code, until their own word on their home outranks it.
    await stamp(env, {
      entities: [{ entity: { eid: me }, phone: { number: '+12695550142' } }],
    })
    let near = await tool('number_find')
    assertStringIncludes(
      near,
      'On offer near area code 269 (home, from your phone)',
    )
    assertStringIncludes(near, offer)
    await stamp(env, {
      entities: [{
        entity: { eid: locatedEid(me, 'home', 'said') },
        located: {
          person: me,
          kind: 'home',
          source: 'said',
          city: 'Battle Creek',
          region: 'MI',
          country: 'US',
        },
      }],
    })
    assertStringIncludes(
      await tool('number_find'),
      'On offer near Battle Creek, MI (home, as you said)',
    )
    // A city with nothing on offer widens to its state.
    let saidHome = (city: string) =>
      stamp(env, {
        entities: [{
          entity: { eid: locatedEid(me, 'home', 'said') },
          located: { person: me, kind: 'home', source: 'said', city },
        }],
      })
    await saidHome('Paw Paw')
    assertStringIncludes(
      await tool('number_find'),
      'On offer near MI (home, as you said)',
    )
    await stamp(env, { entities: [{ entity: { eid: me }, phone: null }] })
    await assertRejects(
      () => tool('number_buy', { number: '+12695550000' }),
      Error,
      `On offer in 269: ${LOCAL} ($0.40 up front and $2.10 per month)`,
    )
    assertStringIncludes(
      await tool('number_buy', { number: LOCAL }),
      '$2.50 of it from this month',
    )
    assertEquals((await k.dir.at(eids[slug]))?.meter?.texts, 2.5)
    assertEquals(vms.held.get('2692015487')?.routing, 'account:100_y2692015487')
    let [bought] = await k.dir.lines({ eid: eids[slug] })
    assertEquals(bought.monthly, 2.1)
    await stamp(env, {
      entities: [{
        entity: { eid: bought.eid },
        phone_line: { legacy_seat: null },
      }],
    })

    // voip.ms slow to set its texts: assigned all the same, and pointed by
    // the next hour's upkeep.
    vms.slow = 2
    assertStringIncludes(
      await tool('number_assign', { number: LOCAL }),
      'arrive once it has, within the hour',
    )
    assertEquals(vms.held.get('2692015487')?.callback, undefined)
    assertEquals(await pointed(keeping(env)), 1)
    assert(vms.held.get('2692015487')?.callback)
    assertEquals((await k.dir.textSpace(LOCAL))?.sender, {
      via: 'voipms',
      number: LOCAL,
    })
    assertStringIncludes(
      await tool('number_status'),
      'approved for calls, texts to people who know it',
    )
    let [original] = vms.accounts.values()
    let answer = await tool('number_status', { number: LOCAL, login: true })
    assert(!answer.includes(original.password))
    let loginUrl = new URL(answer.match(/https?:\/\/[^)]+/)![0])
    let pathOfLogin = loginUrl.pathname + loginUrl.search
    let form = await k.at('yaks.app', pathOfLogin, { headers: { cookie } })
    assertStringIncludes(await form.text(), 'Show my sign-in')
    let signIn = await k.at('yaks.app', pathOfLogin, {
      method: 'POST',
      headers: { cookie },
    })
    assertEquals(signIn.headers.get('cache-control'), 'private, no-store')
    assertStringIncludes(await signIn.text(), original.password)

    let another = await browserSignIn(k)
    let seat = crypto.randomUUID()
    let setSeat = (role: string) =>
      stamp(env, {
        entities: [{
          entity: { eid: seat },
          member: { space: eids[slug], person: another.person, role },
        }],
      }).then(() => k.settled())
    await setSeat('owner')
    let theirLogin = () =>
      k.at('yaks.app', pathOfLogin, {
        method: 'POST',
        headers: { cookie: another.cookie },
      })
    let second = await theirLogin()
    let secondBody = await second.text()
    let other = [...vms.accounts.values()].find((a) =>
      a.account != original.account
    )!
    assertStringIncludes(secondBody, other.password)
    assert(!secondBody.includes(original.password))
    assertEquals(vms.held.get('2692015487')!.routing, 'grp:1')
    assertEquals(vms.groups.get('1')!.members.split(';').length, 2)
    await setSeat('editor')
    assertEquals([...vms.accounts.values()], [original])
    assertEquals(vms.groups.size, 0)
    assertEquals(
      vms.held.get('2692015487')!.routing,
      `account:${original.account}`,
    )
    let demoted = await theirLogin()
    assertEquals(demoted.status, 404)
    await demoted.body?.cancel()

    // A text to it reaches the space at the callback voip.ms was given; a
    // HELP is answered from the number itself.
    let callback = new URL(vms.held.get('2692015487')!.callback!)
    let path = callback.pathname
    let ids: string[] = []
    let reach = (to: string, text: string) => {
      ids.push(crypto.randomUUID())
      return k.at(
        'yaks.app',
        `${path}?id=${ids.at(-1)}&from=2695550142&to=${to}&message=${text}`,
      )
    }
    assertEquals((await reach('2695559999', 'HELP')).status, 403)
    assertEquals((await reach('2692015487', 'HELP')).status, 200)
    // Its callback names no pictures: the platform's account is asked for
    // each text's.
    assertEquals(
      vms.asked.filter((q) => q.get('method') == 'getMediaMMS')
        .map((q) => [q.get('api_username'), q.get('id')]),
      ids.map((id) => ['us@example.com', id]),
    )
    let sent = vms.asked.find((q) => q.get('method') == 'sendSMS')
    assertEquals(
      [sent?.get('did'), sent?.get('dst')],
      ['2692015487', '2695550142'],
    )
    assertEquals(
      (await k.at('yaks.app', '/voipms/not-a-ticket?id=1&to=1')).status,
      403,
    )

    // On a number approved only for texts to people who know it, a
    // stranger's text signs nobody up: the space's guest helper answers it
    // from the number, and the owner is not told of it.
    let toThem = () =>
      vms.asked.filter((q) =>
        q.get('method') == 'sendSMS' && q.get('dst') == '2695550142'
      )
    let texts = toThem().length
    assertEquals(
      (await reach('2692015487', 'When%20is%20the%20meeting%3F')).status,
      200,
    )
    let answered = await until(() => toThem()[texts], {
      label: 'the guest helper answering the text',
    })
    assertEquals(answered.get('did'), '2692015487')
    let home = (await k.dir.space(slug))!
    let [owner] = await k.dir.owners(home)
    let read = await k.builder(home.eid).fetch(
      new Request('https://builder/api/query', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-yak-person': owner,
          'x-space-eid': home.eid,
        },
        body: JSON.stringify({ q: updatesRead({ space: home.eid }) }),
      }),
    )
    let updates = updatesFound(await read.json())!.updates!
    assertEquals(
      updates.filter((u) => u.words.includes('When is the meeting')),
      [],
    )

    // Its calls ring a softphone, so there are none to point.
    await assertRejects(
      () => tool('number_assign', { number: LOCAL, calls: 'operator' }),
      Error,
      'calls ring its softphone',
    )
    await tool('number_assign', { number: LOCAL, campaign: 'CX1' })
    assertStringIncludes(
      await tool('number_status'),
      'texts to many people (10DLC campaign CX1)',
    )

    // Its calls are charged once each, at voip.ms's price and our share.
    let spent = async () => (await k.dir.at(eids[slug]))?.meter?.texts ?? 0
    let before = await spent()
    let soon = new Date(Date.now() + 60_000).toISOString()
    vms.cdr = [
      { destination: '2692015487', account: '100', total: '0.0072' },
      { destination: '2695550142', account: '100_y2692015487', total: '0.01' },
      { destination: '2695550142', account: other.account, total: '0.01' },
      { destination: '2695550100', account: '100_other', total: '5' },
    ].map((c, i) => ({
      ...c,
      uniqueid: String(i),
      seconds: '60',
      date: soon.slice(0, 19).replace('T', ' '),
    }))
    assertEquals(await minutes(keeping(env), new Date()), 3)
    assertEquals(await minutes(keeping(env), new Date()), 0)
    assertEquals(
      Number((await spent() - before).toFixed(6)),
      usage(0.0072) + 2 * usage(0.01),
    )

    let space = (await k.dir.space(slug))!
    await tool('number_release', { number: LOCAL })
    await released(keeping(env), (await k.dir.lines(space))[0])
    assertEquals(vms.held.size, 0)
    assertEquals(vms.accounts.size, 0)
  } finally {
    await k.stop()
  }
})

let retryRelease = async (
  k: Awaited<ReturnType<typeof fresh>>,
  env: Env,
  line: string,
) => {
  let [release] = await k.dir.read(q`.phone_release.line=${line}&?wake`)
  assert(release.wake)
  await stamp(env, {
    entities: [{
      entity: release.entity,
      wake: { at: new Date().toISOString() },
    }],
  })
  await until(
    async () => !(await k.dir.read(q`.phone_release.line=${line}`)).length,
    { label: 'the carrier release retried from its wake' },
  )
}

let localLine = async (vars: Partial<Env> = {}) => {
  let env!: Env
  let k = await fresh(vars, (e) => {
    env = e
    Object.assign(e, {
      VOIPMS_API: voipmsApi.url,
      VOIPMS_USERNAME: 'us@example.com',
      VOIPMS_API_PASSWORD: 'pw',
    })
  })
  let slug = unique('release')
  let { cookie, person } = await seed(k, [{ slug, apps: [] }])
  let agent = connector(k, cookie)
  let tool = (name: string, args: Record<string, unknown> = {}) =>
    agent.tool(name, { space: slug, ...args })
  let space = (await k.dir.space(slug))!
  // The hourly upkeep asks the carrier about every line, so an hour that turns
  // while a test counts the carrier's calls would add its own.
  await stamp(env, {
    entities: [{ entity: { eid: 'yak-meter' }, wake: { at: null } }],
  })
  await tool('number_buy', { number: LOCAL })
  let [line] = await k.dir.lines(space)
  let release = () => tool('number_release', { number: LOCAL })
  let stop = async () => {
    await k.stop()
    vms.held.clear()
    vms.accounts.clear()
    vms.groups.clear()
    vms.slowRestriction = false
    vms.slowCancel = null
    vms.slowGroups = 0
    vms.cdr = []
  }
  return { k, env, space, line, release, tool, cookie, person, stop }
}

test('a slow outbound shut is reported in the trash and retried by the release wake', async () => {
  let { k, env, space, line, release, tool, person, stop } = await localLine()
  try {
    let [sub] = vms.accounts.values()
    let password = sub.password
    vms.slowRestriction = true
    let answer = await release()
    assertEquals(vms.held.get('2692015487')?.routing, 'sys:hangup')
    assertEquals(sub.only, undefined)
    assertStringIncludes(answer, 'Incoming calls have stopped.')
    assertStringIncludes(answer, 'Outgoing calls should stop shortly')
    assertStringIncludes(
      await tool('number_status'),
      'Incoming calls have stopped.',
    )
    assertStringIncludes(
      await tool('number_status'),
      'Outgoing calls should stop shortly',
    )

    let [job] = await k.dir.read(q`.phone_release.line=${line.eid}&?wake`)
    let started = Date.parse((job.phone_release as { at: string }).at)
    let wake = job.wake as { at: string; every: string }
    let first = Date.parse(wake.at)
    assertEquals(first - started, 60_000)
    assertEquals(Date.parse(next(wake.every, first)!) - first, 60_000)
    vms.slowRestriction = false
    await retryRelease(k, env, line.eid)
    assertEquals(sub.only, '192.0.2.1')
    assertStringIncludes(
      await tool('number_status'),
      'Incoming and outgoing calls have stopped.',
    )
    let [trashed] = await k.dir.lines(space)
    await restoredNumber(env, k.dir, trashed, { person, role: 'owner' })
    assertEquals(vms.accounts.size, 1)
    assertEquals(sub.only, undefined)
    assertEquals(sub.password, password)
    assertEquals(vms.held.get('2692015487')?.routing, `account:${sub.account}`)
    assertEquals(trashed.eid, line.eid)
  } finally {
    await stop()
  }
})

test('a carrier-confirmed return leaves the trash and stops monthly billing even while SIP cleanup retries', async () => {
  let { k, env, space, line, release, tool, cookie, person, stop } =
    await localLine({ BACKUP_ERASURES: '1' })
  let box = excluding(env, k.dir)!
  try {
    // A line bought at the previous rate keeps that price until returned.
    await stamp(env, {
      entities: [{ entity: { eid: line.eid }, phone_line: { monthly: 4.1 } }],
    })
    let [sub] = vms.accounts.values()
    vms.slowRestriction = true
    await release()
    let t = await ticket(
      'numbererase',
      space,
      line.eid,
      person,
      env.SESSION_SECRET!,
    )
    let press = () =>
      k.at(
        'yaks.app',
        new URL(door(space.slug, 'numbererase', line.eid)).pathname,
        {
          method: 'POST',
          headers: { cookie },
          body: new URLSearchParams({ t }),
        },
      )
    vms.slowRestriction = false
    vms.slowCancel = 'held'
    assertStringIncludes(await (await press()).text(), 'still returning')
    assertEquals(vms.held.size, 1)
    assertEquals(await box.next(), undefined)
    assertEquals(sub.only, '192.0.2.1')
    assertStringIncludes(await tool('number_status'), '$4.10 per month')

    vms.groups.set('1', { ring_group: '1', name: 'y2692015487', members: '' })
    vms.slowGroups = 2
    vms.slowCancel = 'returned'
    let cancellations = () =>
      vms.asked.filter((p) => p.get('method') == 'cancelDID').length
    let before = cancellations()
    let response = await press()
    assertEquals(response.status, 200)
    let answer = await response.text()
    assertEquals(vms.held.size, 0)
    assertEquals(vms.groups.size, 1)
    assertStringIncludes(await tool('number_status'), 'holds no number')
    assertStringIncludes(answer, 'costs nothing from now on')
    assertEquals(await k.dir.read(q`.entity.eid=${line.eid}&.wake`), [])

    let event = (await box.next())!
    assertEquals(event.addresses, [{ kind: 'number', id: line.eid }])
    await box.sent(event.id)
    assertEquals((await box.cut('probe')).through, 0)
    await retryRelease(k, env, line.eid)
    assertEquals((await box.cut('probe')).through, 1)
    assertEquals(await box.next(), undefined)
    assertEquals(cancellations(), before + 1)
    assertEquals(vms.groups.size, 0)
    assertEquals(vms.accounts.size, 0)
    assertEquals(await k.dir.trash([line.eid]), [])
  } finally {
    await stop()
  }
})

test('space erasure queues a number return without asking the carrier', async () => {
  let { k, env, space, line, cookie, person, stop } = await localLine({
    BACKUP_ERASURES: '1',
  })
  try {
    await stamp(env, {
      entities: [{ entity: { eid: space.eid }, trashed: {} }],
    })
    vms.slowCancel = 'held'
    let before = vms.asked.length
    let response = await k.at('yaks.app', `/space/${space.slug}/delete`, {
      method: 'POST',
      headers: { cookie },
      body: new URLSearchParams({
        t: await spaceTicket(space, person, env.SESSION_SECRET!, true),
      }),
    })
    let page = await response.text()
    assertEquals(response.status, 200, page)
    assertStringIncludes(page, `${space.slug}.yaks.app is gone`)
    assertStringIncludes(page, '(269) 201-5487')
    assertStringIncludes(page, 'automatically')
    assertEquals(vms.asked.length, before)
    assertEquals(await k.dir.at(space.eid), null)
    assertEquals(vms.held.size, 1)

    let [job] = await k.dir.read(q`.phone_release.line=${line.eid}&?wake`)
    assertEquals(await finishRelease(keeping(env), job.entity.eid), false)
    assertEquals(vms.held.get('2692015487')?.routing, 'sys:hangup')
    assertEquals([...vms.accounts.values()][0]?.only, '192.0.2.1')
    let spent = async () => (await k.dir.space('yak'))?.meter?.texts ?? 0
    let previous = await spent()
    await stamp(env, {
      entities: [{
        entity: { eid: line.eid },
        wake: { at: new Date().toISOString() },
      }],
    })
    await until(async () => await spent() > previous, {
      label: 'the retained line’s monthly charge reached the platform',
    })
    assertEquals(await spent() - previous, line.monthly)
    assertEquals(await k.dir.read(q`.entity.eid=${space.eid}`), [])

    vms.slowCancel = null
    await retryRelease(k, env, line.eid)
    assertEquals(vms.held.size, 0)
    assertEquals(vms.accounts.size, 0)
    assertEquals(await k.dir.read(q`.entity.eid=${line.eid}`), [])
    assertEquals(await k.dir.trash([line.eid]), [])
    let box = excluding(env, k.dir)!
    let event = (await box.next())!
    assertEquals(event.addresses, [{ kind: 'space', id: space.eid }])
    await box.sent(event.id)
    assertEquals(await box.next(), undefined)
  } finally {
    await stop()
  }
})

test('account purge reports its pending number return and still removes the account', async () => {
  let { k, env, space, line, person, stop } = await localLine()
  try {
    let address = `${space.slug}@bot.yak.sh`
    let earlier = keyed('signin_email', person, `old-${address}`)
    await stamp(env, {
      entities: [{ entity: { eid: person }, email: { address } }, earlier],
    })
    let [owner] = await k.dir.owners((await k.dir.space('yak'))!)
    let who = { person: owner, role: 'owner' as const }
    await closed(env, k.dir, address, who)
    vms.slowCancel = 'held'
    let before = vms.asked.length
    let response = await k.at(
      'yaks.app',
      `/space/yak/confirm/account/${person}`,
      {
        method: 'POST',
        headers: { cookie: await signedIn(k, owner) },
        body: new URLSearchParams({ confirm: person }),
      },
    )
    let page = await response.text()
    assertEquals(response.status, 200, page)
    assertStringIncludes(page, `${person} is erased from the trash`)
    assertStringIncludes(page, '(269) 201-5487')
    assertStringIncludes(page, 'automatically')
    assertEquals(vms.asked.length, before)
    assertEquals(await k.dir.at(space.eid), null)
    assertEquals(await k.dir.emailAt(person), null)
    // The address they signed in with before goes with them.
    assertEquals(
      await meta(env).query(q`.entity.eid=${earlier.entity.eid}`),
      [],
    )
    vms.slowCancel = null
    await retryRelease(k, env, line.eid)
    assertEquals(vms.held.size, 0)
  } finally {
    await stop()
  }
})

test('a spent budget and the trash both keep the sign-in a softphone holds', async () => {
  let env!: Env
  let k = await fresh({}, (e) => {
    env = e
    Object.assign(e, {
      VOIPMS_API: voipmsApi.url,
      VOIPMS_USERNAME: 'us@example.com',
      VOIPMS_API_PASSWORD: 'pw',
    })
  })
  try {
    let slug = unique('calls')
    let { cookie, eids, person } = await seed(k, [{ slug, apps: [] }])
    let agent = connector(k, cookie)
    let tool = (name: string, args: Record<string, unknown> = {}) =>
      agent.tool(name, { space: slug, ...args })
    vms.cdr = []
    vms.passwords = []
    vms.unansweredOrder = true
    try {
      assertStringIncludes(
        await tool('number_buy', { number: LOCAL }),
        'still confirming',
      )
      assertStringIncludes(
        await tool('number_buy', { number: LOCAL }),
        'still confirming',
      )
    } finally {
      vms.unansweredOrder = false
    }
    await orders(keeping(env), new Date())
    let [ordering] = await k.dir.lines({ eid: eids[slug] })
    assert(ordering.ordering)
    vms.held.set('2692015487', { routing: 'sys:hangup' })
    await orders(keeping(env), new Date())
    let [ordered] = await k.dir.lines({ eid: eids[slug] })
    assert(!ordered.ordering)
    assertEquals((await k.dir.at(eids[slug]))?.meter?.texts, 2.5)
    // An order and a reveal share the provider submission window.
    await allowed(keeping(env), new Date())
    assertEquals(vms.accounts.size, 0)
    let [attempt] = await k.dir.read(q`.phone_login.line=${ordered.eid}`)
    await stamp(env, {
      entities: [{
        entity: attempt.entity,
        phone_login: { attempted: '2000-01-01T00:00:00.000Z' },
      }],
    })
    let budget = (dollars: number) =>
      stamp(env, {
        entities: [{ entity: { eid: eids[slug] }, budget: { dollars } }],
      })
    let ways = () => {
      let [sub] = vms.accounts.values()
      return {
        in: !!sub &&
          vms.held.get('2692015487')?.routing == `account:${sub.account}`,
        out: !!sub && !sub.only,
      }
    }
    let hour = async () => {
      await minutes(keeping(env), new Date())
      await allowed(keeping(env), new Date())
      return ways()
    }
    assertEquals(await hour(), { in: true, out: true })
    let [original] = vms.accounts.values()

    // A call past what is left of the budget: noticed the next hour, and no
    // call goes out until the budget has room again.
    await budget(5)
    vms.cdr = [{
      uniqueid: 'over',
      destination: '2695550142',
      account: '100_y2692015487',
      total: '100',
      seconds: '6000',
      date: new Date(Date.now() + 60_000).toISOString().slice(0, 19)
        .replace('T', ' '),
    }]
    assertEquals(await hour(), { in: true, out: false })
    assertEquals(await hour(), { in: true, out: false })
    await budget(1000)
    assertEquals(await hour(), { in: true, out: true })

    // In the trash it takes and makes no call, and restored, it does again.
    let space = (await k.dir.space(slug))!
    vms.slowHangup = 2
    assertStringIncludes(
      await tool('number_release', { number: LOCAL }),
      'Incoming calls should stop shortly. Outgoing calls have stopped.',
    )
    let [line] = await k.dir.lines(space)
    assert(line.trashed)
    await retryRelease(k, env, line.eid)
    assertEquals(vms.held.get('2692015487')?.routing, 'sys:hangup')
    assertEquals(vms.accounts.size, 1)
    assertEquals(ways(), { in: false, out: false })
    assertEquals(await hour(), { in: false, out: false })
    await restoredNumber(env, k.dir, line, { person, role: 'owner' })
    assertEquals(ways(), { in: true, out: true })

    // Neither stop changed the password.
    assert(vms.passwords.length)
    assertEquals(new Set(vms.passwords), new Set([original.password]))
    assertEquals([...vms.accounts.values()].map((a) => a.password), [
      original.password,
    ])

    // The permanent return cancels the DID before looking up a detached group.
    await tool('number_release', { number: LOCAL })
    vms.groups.set('1', { ring_group: '1', name: 'y2692015487', members: '' })
    vms.slowGroups = 2
    let t = await ticket(
      'numbererase',
      space,
      line.eid,
      person,
      env.SESSION_SECRET!,
    )
    let response = await k.at(
      'yaks.app',
      new URL(door(slug, 'numbererase', line.eid)).pathname,
      {
        method: 'POST',
        headers: { cookie },
        body: new URLSearchParams({ t }),
      },
    )
    assertStringIncludes(await response.text(), 'costs nothing from now on')
    assertEquals(await k.dir.lines(space), [])
    assertEquals(vms.held.size, 0)
    assertEquals(vms.groups.size, 1)
    await retryRelease(k, env, line.eid)
    assertEquals(vms.groups.size, 0)
    assertEquals(vms.accounts.size, 0)
    assertEquals(await k.dir.lines(space), [])
    assertEquals(await k.dir.trash([line.eid]), [])
  } finally {
    await k.stop()
    await voipmsApi.stop()
  }
})
