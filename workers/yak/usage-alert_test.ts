// Usage warnings through their pure decision and the hourly meter door.
import { test } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { type Hour, type Usage, warning } from '@yaks/billing/usage-alert'
import { API } from '@yaks/cloudflare/analytics'
import { sweep } from './usage-testing.ts'
import { kernelTime, platform } from './testing.ts'
import { KERNEL } from '@yaks/store/meta'
import { meta } from './speaks.ts'

let at = (hour: number) =>
  new Date(`2026-09-28T${String(hour).padStart(2, '0')}:00:00Z`)
let counts = {
  requests: 0,
  rows_read: 0,
  rows_written: 0,
  duration: 0,
  workers: 0,
  cpu: 0,
}
let usage = (hour: number, values: Partial<Usage> = {}): Usage => ({
  month: '2026-09-05T00:00:00.000Z',
  at: at(hour).toISOString(),
  ...counts,
  ...values,
})
let hourly = (hour: number, values: Partial<Hour> = {}): Hour => ({
  since: at(hour - 2).toISOString(),
  until: at(hour - 1).toISOString(),
  ...counts,
  ...values,
})

test('account warning rises once per threshold and rearms after a rate spike', () => {
  let first = warning(usage(10, { rows_read: 20e9 }), hourly(10), null)
  assertStringIncludes(
    first.body,
    '20,000,000,000 of 25,000,000,000 included (near)',
  )
  assertEquals(
    warning(
      usage(10, { rows_read: 20e9 }),
      hourly(10),
      first.next,
    ).body,
    '',
  )
  let over = warning(
    usage(11, { rows_read: 25e9 }),
    hourly(11, { rows_read: 5e9 }),
    first.next,
  )
  assertStringIncludes(over.body, '(over)')
  assertStringIncludes(over.body, 'Recent rate projects')
  assertEquals(
    warning(
      usage(12, { rows_read: 25e9 }),
      hourly(12, { rows_read: 5e9 }),
      over.next,
    ).body,
    '',
  )
  let quiet = warning(usage(12), hourly(12), over.next)
  assertEquals(quiet.next.rate, '')
  assertStringIncludes(
    warning(usage(13), hourly(13, { rows_read: 2e9 }), quiet.next).body,
    'Recent rate projects',
  )
  assert(
    warning(
      { ...usage(1), month: '2026-10-05T00:00:00.000Z', rows_read: 20e9 },
      null,
      over.next,
    ).body,
  )
  let requests = warning(usage(10, { requests: 800_000 }), null, null)
  assertStringIncludes(requests.body, '800,000 raw')
  assertStringIncludes(requests.body, 'early-warning proxy')
})

test('a storm of rows written is a letter, priced a thousand times a row read', () => {
  let storm = warning(usage(11), hourly(11, { rows_written: 5e6 }), null)
  assertStringIncludes(storm.body, 'Recent rate projects up to $120 per day')
  assertStringIncludes(
    storm.body,
    `hour from ${at(9).toISOString()} to ${at(10).toISOString()}`,
  )
  assertEquals(
    warning(usage(11), hourly(11, { rows_read: 5e6 }), null).body,
    '',
  )
  assertStringIncludes(
    warning(usage(10, { rows_written: 40e6 }), null, null).body,
    'DO rows written: 40,000,000 of 50,000,000 included (near)',
  )
  assertEquals(
    warning(usage(11, { rows_written: 30e6 }), null, null).body,
    '',
  )
})

test('a spike of visits through the Workers is a letter before it is money', () => {
  let near = warning(usage(10, { workers: 8_000_000 }), null, null)
  assertStringIncludes(near.body, 'Workers requests: 8,000,000 of 10,000,000')
  let spike = warning(
    usage(11, { workers: 12_000_000, cpu: 20_000_000 }),
    hourly(11, { workers: 4_000_000, cpu: 20_000_000 }),
    near.next,
  )
  assertStringIncludes(spike.body, 'Workers requests: 12,000,000')
  assertStringIncludes(spike.body, 'Recent rate projects up to $')
  assertEquals(
    warning(usage(11, { workers: 8_000_000 }), null, near.next).body,
    '',
  )
})

test('hourly account alert is mailed once and kept on the wake row', async () => {
  let p = platform('account usage alert', {
    // The directory's own hourly reading never comes due among these.
    CLOCK: { ...kernelTime, now: () => +at(10) },
    CF_ACCOUNT: 'account',
    CF_ANALYTICS_TOKEN: 'read-only',
    CF_BILLING_DAY: '5',
    MAIL_TOKEN: 'test',
    MAIL_API: 'https://mail.invalid',
  })
  await meta(p.env).apply([{
    entity: { eid: 'yak-meter' },
    account_alert: { month: '2026-09', rows_read: 'over' },
  }], KERNEL)
  let sent: { to: string[]; text: string; reply_to: string }[] = []
  let windows: [string, string][] = []
  let total = 20e9
  let was = globalThis.fetch
  globalThis.fetch = (url, init) => {
    if (url == `${API}/graphql`) {
      let { variables } = JSON.parse(String(init?.body))
      let until = Date.parse(variables.until)
      windows.push([variables.since, variables.accountSince])
      assertEquals(Date.parse(variables.hourUntil), until - 3_600_000)
      assertEquals(Date.parse(variables.hourSince), until - 2 * 3_600_000)
      return Promise.resolve(Response.json({
        data: {
          viewer: {
            accounts: [{
              durableObjectsInvocationsAdaptiveGroups: [],
              durableObjectsPeriodicGroups: [],
              accountInvocations: [{ sum: { requests: 100 } }],
              accountPeriodic: total
                ? [{ sum: { rowsRead: total, duration: 100 } }]
                : [],
              hourInvocations: [{
                dimensions: { type: 'hibernation' },
                sum: { requests: 40e6 },
              }],
              hourPeriodic: [{ sum: { inboundWebsocketMsgCount: 20e6 } }],
              hourWorkers: [],
            }],
          },
        },
      }))
    }
    sent.push(JSON.parse(String(init?.body)))
    return Promise.resolve(Response.json({ success: true }))
  }
  // An hour's sweep, and the letter it wrote sent by the directory's pool.
  let swept = async (now: number | Date) => {
    await sweep(p.env, typeof now == 'number' ? at(now) : now)
    await p.settled()
  }
  try {
    await swept(10)
    await swept(10)
    assertEquals(sent.length, 1)
    assertEquals(sent[0].to, ['hello@bot.yak.sh'])
    assertStringIncludes(sent[0].text, 'DO rows read')
    assertEquals(sent[0].reply_to, 'noreply@bot.yak.sh')
    total = 25e9
    await swept(11)
    assertEquals(sent.length, 2)
    let [row] = await meta(p.env).query('.entity.eid=yak-meter')
    assertEquals((row.account_alert as { rows_read: string }).rows_read, 'over')
    total = 20e9
    await swept(12)
    total = 25e9
    await swept(13)
    assertEquals(sent.length, 2)
    assert(
      sent.every((letter) => !letter.text.includes('Recent rate projects')),
    )
    windows.length = 0
    await swept(new Date('2026-10-01T05:00:00Z'))
    await swept(new Date('2026-10-04T23:00:00Z'))
    assertEquals(sent.length, 2)
    total = 0
    await swept(new Date('2026-10-05T00:00:00Z'))
    assertEquals(sent.length, 2)
    let [rollover] = await meta(p.env).query('.entity.eid=yak-meter')
    assertEquals(
      (rollover.account_usage as Usage).rows_read,
      0,
    )
    total = 20e9
    await swept(new Date('2026-10-05T05:00:00Z'))
    assertEquals(windows, [
      ['2026-10-01T00:00:00Z', '2026-09-05T00:00:00.000Z'],
      ['2026-10-01T00:00:00Z', '2026-09-05T00:00:00.000Z'],
      ['2026-10-01T00:00:00Z', '2026-10-05T00:00:00.000Z'],
      ['2026-10-01T00:00:00Z', '2026-10-05T00:00:00.000Z'],
    ])
    assertEquals(sent.length, 3)
    assertStringIncludes(
      sent[2].text,
      'billing period beginning 2026-10-05T00:00:00.000Z',
    )
  } finally {
    globalThis.fetch = was
  }
})
