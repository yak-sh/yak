import { equal, test, throws } from '@yaks/testing'
import { numbers } from './mod.ts'

let number = '+18665550100'
let profile = 'profile'
let seat = 'owner'
let voice = {
  in: true,
  out: true,
  seats: [seat],
  requested: [seat],
  legacy: null,
}
let json = (data: unknown, total_pages = 1) =>
  Response.json({ data, meta: { total_pages } })

let carrier = (cap = true) => {
  let row: Record<string, unknown> | undefined
  let inbound = '+18665550999'
  let fetch: typeof globalThis.fetch = async (input, init) => {
    await Promise.resolve()
    let url = new URL(String(input))
    let body = JSON.parse(String(init?.body ?? 'null'))
    if (url.pathname.endsWith('/outbound_voice_profiles/profile')) {
      return json({
        enabled: true,
        daily_spend_limit_enabled: cap,
        daily_spend_limit: '5',
        max_destination_rate: 0.05,
        whitelisted_destinations: ['US'],
      })
    }
    if (url.pathname.endsWith('/phone_numbers')) {
      return json([{ id: 'did', phone_number: number, connection_id: inbound }])
    }
    if (!url.pathname.includes('/credential_connections')) {
      throw new Error(`Unexpected ${url}`)
    }
    switch (init?.method) {
      case 'POST':
        equal(body.active, false)
        equal(body.sip_uri_calling_preference, 'disabled')
        equal(body.outbound, {
          ani_override: number,
          ani_override_type: 'always',
          outbound_voice_profile_id: profile,
          channel_limit: 1,
        })
        equal(body.user_name.length, 32)
        row = { ...body, id: 'sip' }
        return json(row)
      case 'PATCH':
        row = { ...row, ...body }
        return json(row)
      case 'DELETE':
        equal(row?.active, false)
        row = undefined
        return json(null)
      default:
        return json(url.pathname.endsWith('/sip') ? row : row ? [row] : [])
    }
  }
  return {
    numbers: numbers({
      profile: 'messages',
      outbound: profile,
      calls: 'operator',
      key: 'x',
      fetch,
    }),
    row: () => row,
  }
}

test('a held number gets a reusable, outbound-only sign-in, without rerouting its incoming calls', async () => {
  let c = carrier()
  let n = c.numbers
  let login = await n.login!(number, seat, voice, () => Promise.resolve(true))
  equal(login.server, 'sip.telnyx.com')
  equal(c.row()?.active, true)
  equal(await n.login!(number, seat, voice), login)
  await n.allow!(number, voice)
  equal(c.row()?.active, true)
})

test('spent budget and trash disable an existing SIP credential; removing its owner revokes it', async () => {
  let c = carrier()
  let n = c.numbers
  await n.login!(number, seat, voice, () => Promise.resolve(true))
  let spent = { ...voice, out: false }
  await n.allow!(number, spent)
  equal(c.row()?.active, false)
  await throws(() => n.login!(number, seat, spent), /unavailable/)
  await n.allow!(number, voice)
  equal(c.row()?.active, true)
  await n.allow!(number, { ...spent, in: false })
  equal(c.row()?.active, false)
  await n.allow!(number, { ...voice, seats: [], revoked: [seat] })
  equal(c.row(), undefined)
})

test('an unlimited carrier profile cannot provision a sign-in', async () => {
  let c = carrier(false)
  await throws(
    () => c.numbers.login!(number, seat, voice, () => Promise.resolve(true)),
    /daily limit|capped/,
  )
  equal(c.row(), undefined)
})

test('only the held number’s outbound softphone minutes are returned for billing, even across duplicate pages', async () => {
  let since = '2026-12-01T08:00:00.000Z'
  let at = '2026-12-01T08:12:00.000Z'
  let record = {
    id: 'one',
    record_type: 'sip-trunking',
    finished_at: at,
    caller_number: number,
    outbound_profile_id: profile,
    direction: 'outbound',
    is_callcontrol: false,
    billed_sec: 60,
    cost: '0.005',
    currency: 'USD',
  }
  let fetch: typeof globalThis.fetch = (input) => {
    let u = new URL(String(input))
    equal(u.searchParams.get('filter[finished_at][gt]'), since)
    return Promise.resolve(
      u.searchParams.get('page[number]') == '1'
        ? json([record, { ...record, id: 'inbound', direction: 'inbound' }, {
          ...record,
          id: 'operator',
          is_callcontrol: true,
        }], 2)
        : json([
          record,
          { ...record, id: 'another-profile', outbound_profile_id: 'test' },
          { ...record, id: 'older', finished_at: since },
          { ...record, id: 'two', finished_at: '2026-12-01T08:01:00Z' },
        ], 2),
    )
  }
  let n = numbers({ profile: 'messages', outbound: profile, key: 'x', fetch })
  equal(await n.calls!(number, since), [
    { id: 'two', at: '2026-12-01T08:01:00.000Z', seconds: 60, cost: 0.005 },
    { id: 'one', at, seconds: 60, cost: 0.005 },
  ])
})
