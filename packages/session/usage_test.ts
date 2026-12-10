// Each account's status-line reading is kept as its own plan's.
import { equal, test } from '@yaks/testing'
import { compose } from '@yaks/cli/host'
import { link } from '@yaks/edge'
import type { Bundle, Comp } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { accountEid } from '@yaks/model'
import { cached, read } from './usage.ts'

test("each account's newest status-line reading is kept as its own", async () => {
  let { graph } = await compose({
    db: ':memory:',
    person: 'owner',
    plugins: [
      '@yaks/kernel',
      '@yaks/id',
      '@yaks/session',
      '@yaks/model',
      '@yaks/edge',
      '@yaks/provenance',
    ],
  }, ['graph'])
  let dir = Deno.makeTempDirSync({ prefix: 'usage-' })
  let file = (name: string, used: number, at: number, of?: string) =>
    Deno.writeTextFileSync(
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
      Deno.writeTextFileSync(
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
  } finally {
    Deno.removeSync(dir, { recursive: true })
  }
})
