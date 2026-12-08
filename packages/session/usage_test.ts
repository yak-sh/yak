// Each account's status-line reading is kept as its own plan's.
import { equal, test } from '@yaks/testing'
import { compose } from '@yaks/cli/host'
import { accountEid } from '@yaks/model'
import { read } from './usage.ts'

test("each account's newest status-line reading is kept as its own", async () => {
  let { graph } = await compose({
    db: ':memory:',
    person: 'owner',
    plugins: ['@yaks/kernel', '@yaks/id', '@yaks/session', '@yaks/model'],
  }, ['graph'])
  let dir = Deno.makeTempDirSync({ prefix: 'usage-' })
  let file = (name: string, used: number, at: number, of?: string) =>
    Deno.writeTextFileSync(
      `${dir}/usage.${name}`,
      `SEVEN_DAY_PCT=${used}\nFIVE_HOUR_PCT=7\nUPDATED_AT=${at}\n` +
        (of ? `CLAUDE_CONFIG_DIR=${of}\n` : ''),
    )
  try {
    file('a', 40, 1792531227)
    file('b.claude-teams', 5, 1792531228, '/u/.claude-teams')
    Deno.writeTextFileSync(
      `${dir}/plan.claude-teams`,
      'SEVEN_DAY_PCT=100\nSEVEN_DAY_RESET=1793098800\nFIVE_HOUR_PCT=42\nFIVE_HOUR_RESET=1792534900\nUPDATED_AT=1792531229\n',
    )
    await read(graph, dir)
    await read(graph, dir)
    let used = new Map(
      (await graph.read('.rate_limit *')).map((b) => {
        let r = b.rate_limit as {
          account: string
          used: number
          window: number
        }
        return [`${r.account}/${r.window}`, r.used]
      }),
    )
    equal(used.get(`${accountEid('/u/.claude-teams')}/10080`), 100)
    equal(used.get(`${accountEid('/u/.claude-teams')}/300`), 42)
    equal(used.size, 4)
  } finally {
    Deno.removeSync(dir, { recursive: true })
  }
})
