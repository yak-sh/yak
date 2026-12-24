// A config that already offered local release serving keeps the command after
// its implementation moves to a separate plugin.
import { equal, test } from '@yaks/testing'
import { cli, helpTool } from './run.ts'
import { commands } from './subcommands.ts'

test('release serve help works with platform alone or an explicit release plugin', async () => {
  let dir = await Deno.makeTempDir()
  try {
    for (
      let plugins of [['@yaks/platform'], ['@yaks/platform', '@yaks/release']]
    ) {
      let config = `${dir}/yak.json`
      await Deno.writeTextFile(
        config,
        JSON.stringify({ db: ':memory:', plugins }),
      )
      let said: string[] = []
      let code = await cli([helpTool()], {
        argv: ['--config', config, 'help', 'release', 'serve'],
        out: (line) => said.push(line),
        note: (line) => said.push(line),
        more: commands,
        env: () => undefined,
      })
      equal(code, 0)
      equal(said.join('\n').includes('yak release serve <dir>'), true)
    }
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
})
