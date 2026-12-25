// Each account's status-line reading is kept as its own plan's.
import * as io from '@yaks/file/io'
import { memory } from '@yaks/file/memory'
import { system } from '@yaks/fp'
import { equal, test } from '@yaks/testing'
import { link } from '@yaks/edge'
import { type Bundle, type Comp, graph as open } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { accountEid, limitEid } from '@yaks/model'
import { sessions } from './plugin.ts'
import { pages, transcripts } from './testing.ts'
import { cached, meter, read } from './usage.ts'

let fresh = () =>
  open({ vocab: pages, storage: transcripts(pages), plugins: [sessions()] })

test("each account's newest status-line reading is kept as its own", async () => {
  let graph = fresh()
  let dir = memory()
  let file = (name: string, used: number, at: number, of?: string) =>
    io.writeTextFileSync(
      `${dir}/usage.${name}`,
      `SEVEN_DAY_PCT=${used}\nFIVE_HOUR_PCT=7\nUPDATED_AT=${at}\n` +
        (of ? `CLAUDE_CONFIG_DIR=${of}\n` : ''),
    )
  try {
    let claude = identityEid('provider', ['claude'])
    let name = 'claude-fable-5-2'
    let fable = identityEid('model', [name])
    await graph.apply([
      { entity: { eid: claude }, provider: { name: 'claude' } },
      { entity: { eid: fable }, model: { name, grade: 'frontier' } },
      {
        ...link(claude, 'serves', fable),
        serves: { name },
      },
    ], { trusted: true })
    file('a', 40, 1792531227)
    file('b.claude-teams', 5, 1792531230, '/u/.claude-teams')
    let plan = (home: string) =>
      io.writeTextFileSync(
        `${dir}/plan.claude-teams`,
        `CLAUDE_CONFIG_DIR=${home}\n` +
          'SEVEN_DAY_PCT=100\nSEVEN_DAY_RESET=1793098800\nFIVE_HOUR_PCT=42\nFIVE_HOUR_RESET=1792534900\n' +
          'FABLE_PCT=0\nFABLE_RESET=1793098790\nOVERAGE_ENABLED=false\nUPDATED_AT=1792531229\n',
      )
    let account = accountEid('/u/.claude-teams')
    let limits = (rows: Bundle[]) =>
      rows.map((b) => b.rate_limit as Comp | undefined)
        .filter((r) => r?.account == account)
    let meters = (rows: ReturnType<typeof limits>) => ({
      week: rows.find((r) => r?.window == 10080 && !r.model),
      hours: rows.find((r) => r?.window == 300),
      fable: rows.find((r) => r?.model == fable),
    })
    plan('/other/.claude-teams')
    let mismatched = (await cached(graph, dir)).map((b) => b.rate_limit as Comp)
    equal(mismatched.some((r) => r?.overage != null || r?.model != null), false)
    plan('/u/.claude-teams')
    await read(graph, dir)
    let kept = meters(limits(await graph.read('.rate_limit *')))
    equal(kept.week?.used, 5)
    equal(kept.week?.overage, false)
    equal(kept.week?.overage_at, new Date(1792531229 * 1000).toISOString())
    equal(kept.hours?.used, 7)
    equal(kept.fable?.used, 0)
    equal(kept.fable?.resets, new Date(1793098790 * 1000).toISOString())
    await read(graph, dir)
    equal(meters(limits(await graph.read('.rate_limit *'))), kept)
    let history = async () =>
      (await graph.read(
        '.rate_reading.limit.rate_limit.window=10080 !rate_reading.limit.rate_limit.model .fields=rate_reading',
      )).map((b) => b.rate_reading as Comp)
    let of = (await graph.read('.rate_limit .fields=rate_limit')).find((b) =>
      (b.rate_limit as Comp).account == account &&
      (b.rate_limit as Comp).window == 10080 &&
      !(b.rate_limit as Comp).model
    )!.entity.eid
    let points = async () =>
      (await history()).filter((r) =>
        r.limit == of
      )
        .map((r) => r.used).sort((a, b) => Number(a) - Number(b))
    equal(await points(), [5, 100])
    file('b.claude-teams', 28, 1792531240, '/u/.claude-teams')
    await read(graph, dir)
    equal(await points(), [5, 28, 100])
    equal(meters(limits(await graph.read('.rate_limit *'))).week?.used, 28)
  } finally {
    io.removeSync(dir, { recursive: true })
  }
})

test("each account's provider is asked for its meters without a session", async () => {
  let graph = fresh()
  let dir = memory()
  let now = Date.parse('2026-12-21T17:00:00Z')
  let codex = identityEid('provider', ['codex'])
  let claude = identityEid('provider', ['claude'])
  let homes = {
    codex: `${dir}/.codex`,
    claude: `${dir}/.claude`,
    gone: `${dir}/.gone`,
  }
  io.mkdirSync(homes.codex)
  io.mkdirSync(homes.claude)
  io.writeTextFileSync(
    `${homes.codex}/auth.json`,
    '{"tokens":{"access_token":"t","account_id":"a"}}',
  )
  io.writeTextFileSync(
    `${homes.claude}/.credentials.json`,
    `{"claudeAiOauth":{"accessToken":"t","expiresAt":${now - 1}}}`,
  )
  let kept = identityEid('connection', ['claude-personal'])
  try {
    await graph.apply([
      { entity: { eid: codex }, provider: { name: 'codex' } },
      { entity: { eid: claude }, provider: { name: 'claude' } },
      {
        entity: { eid: accountEid(homes.codex) },
        account: { home: homes.codex, provider: codex },
      },
      {
        entity: { eid: accountEid(homes.claude) },
        account: { home: homes.claude, provider: claude, token: kept },
      },
      {
        entity: { eid: accountEid(homes.gone) },
        account: { home: homes.gone, provider: codex },
      },
    ], { trusted: true })
    let asked: string[] = []
    let get = ((url: string, init: RequestInit) => {
      let h = init.headers as Record<string, string>
      asked.push(`${url} ${h['chatgpt-account-id'] ?? h.authorization}`)
      return Promise.resolve(
        url.endsWith('/v1/messages')
          ? new Response('{}', {
            status: 429,
            headers: {
              'anthropic-ratelimit-unified-7d-utilization': '1.0',
              'anthropic-ratelimit-unified-7d-reset': '1798333200',
              'anthropic-ratelimit-unified-overage-status': overage,
            },
          })
          : Response.json({
            rate_limit: {
              primary_window: {
                used_percent: 1,
                limit_window_seconds: 604800,
                reset_at: 1798324783,
              },
            },
          }),
      )
    }) as typeof fetch
    let overage = 'allowed'
    let token = (c: string) => Promise.resolve(c == kept ? 'long' : undefined)
    equal(await meter(graph, get, now, undefined, token), [])
    // The expired Claude sign-in asks with its long-lived token; the missing
    // home asks nothing.
    equal(asked.sort(), [
      'https://api.anthropic.com/v1/messages Bearer long',
      'https://chatgpt.com/backend-api/wham/usage a',
    ])
    let used = async () =>
      Object.fromEntries(
        (await graph.read('.rate_limit .fields=rate_limit')).map((b) => {
          let r = b.rate_limit as Comp
          return [String(r.account), r.used]
        }),
      )
    equal(await used(), {
      [accountEid(homes.codex)]: 1,
      [accountEid(homes.claude)]: 100,
    })
    // A week used up, not yet reset and payable past sends no request.
    asked = []
    await meter(graph, get, now, undefined, token)
    equal(asked, ['https://chatgpt.com/backend-api/wham/usage a'])
    // Where usage past the limit is refused, a request costs nothing.
    overage = 'rejected'
    await graph.apply([{
      entity: { eid: limitEid(claude, 10080, accountEid(homes.claude)) },
      rate_limit: { overage: false },
    }], { trusted: true })
    asked = []
    await meter(graph, get, now, undefined, token)
    equal(asked.length, 2)
    let failing = (() =>
      Promise.resolve(new Response('', { status: 500 }))) as typeof fetch
    // An expired sign-in with no token to ask with is a failure too, and so
    // is an answer that carries no meters.
    let empty = (() =>
      Promise.resolve(Response.json({}, { status: 429 }))) as typeof fetch
    let why = async (get: typeof fetch, held?: typeof token) =>
      (await meter(graph, get, now, undefined, held)).map((f) =>
        f.account
      )
        .sort()
    let both = [homes.claude, homes.codex].sort()
    equal(await why(failing), both)
    equal(await why(empty, token), both)
    // A read of the meters is sent once more; a probe, which may be paid
    // for, is sent once.
    let sent: string[] = [], failures = 0
    let down = ((url: string) => {
      sent.push(new URL(url).pathname)
      return Promise.resolve(new Response('', { status: 503 }))
    }) as typeof fetch
    await meter(graph, down, now, undefined, token, {
      clock: { ...system, pause: () => Promise.resolve() },
      observe: () => void failures++,
    })
    equal(sent.sort(), [
      '/backend-api/wham/usage',
      '/backend-api/wham/usage',
      '/v1/messages',
    ])
    equal(failures, 3)
  } finally {
    io.removeSync(dir, { recursive: true })
  }
})
