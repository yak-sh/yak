import { equal, ok, test } from '@yaks/testing'
import { compose } from './host.ts'
import { operations } from './operations.ts'
import { connect, text } from '../mcp/testing.ts'

test('host operations answer through MCP without a CLI plugin', async () => {
  let host = await compose(
    { db: ':memory:', plugins: ['@yaks/kernel', '@yaks/tools'] },
    ['graph'],
    undefined,
    { process: false },
  )
  let calls: [string, string[]][] = []
  let config = await Deno.makeTempFile({ suffix: '.json' })
  await Deno.writeTextFile(config, '{"plugins": []}')
  ok(
    host.anatomy().tools.some((t) =>
      t.name == 'restart' && t.package == '@yaks/cli'
    ),
  )
  let tools = operations(host, {
    config,
    runtimeDir: '/unused',
    run: (command, args) => {
      calls.push([command, args])
      return Promise.resolve({ code: 0, stdout: '', stderr: '' })
    },
  })
  host.registry.replace('@yaks/cli', tools)
  equal(host.registry.describe('restart')?.provider, '@yaks/cli')
  let client = await connect({ graph: host.graph, runner: host.runner })
  try {
    let listed = (await client.listTools()).tools.map((t: { name: string }) =>
      t.name
    )
    ok(listed.includes('help') && listed.includes('restart'))
    let all = await client.callTool({ name: 'help', arguments: {} })
    ok(text(all).includes('restart'))
    let detail = await client.callTool({
      name: 'help',
      arguments: { words: ['restart'] },
    })
    ok(text(detail).includes('ready replacements'))
    let checked = await client.callTool({
      name: 'help',
      arguments: { check: 'Run `yak restart`,\nthen `yak restrat`.' },
    })
    equal(text(checked), '2  yak restrat  (did you mean: yak restart?)')
    // A role the box has none of is refused at once, queueing nothing.
    let unknown = await client.callTool({
      name: 'restart',
      arguments: { replace: ['serve'] },
    })
    equal(unknown.isError, true)
    ok(text(unknown).includes('the roles are yak-work'))
    equal(calls, [])
    let restarted = await client.callTool({
      name: 'restart',
      arguments: { replace: ['web'] },
    })
    equal(restarted.isError, undefined)
    ok(text(restarted).includes('Restart queued'))
    // The handover runs from the checkout's yak, the tree a replacement runs.
    let [[command, args]] = calls
    equal(command, 'systemd-run')
    equal(args.slice(-7), [
      new URL('./yak.ts', import.meta.url).href,
      '--config',
      config,
      'restart',
      '--handover',
      '--replace',
      'web',
    ])
  } finally {
    await client.close()
    await host.close()
    await Deno.remove(config)
  }
})
