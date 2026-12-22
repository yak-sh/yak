// `yak secret set|list|remove` and `yak auth <name> --key` keep one key the
// same way, in a ram vault.
import { compose } from '@yaks/cli/host'
import { type Comp, mint } from '@yaks/graph'
import { revealOf } from '@yaks/secrets'
import { equal, match, ok, test } from '@yaks/testing'
import { commands } from './cli.ts'
import { authIO } from './authorize_cli.ts'

let open = (person: string) =>
  compose({
    db: ':memory:',
    person,
    plugins: [
      '@yaks/kernel',
      '@yaks/provenance',
      '@yaks/id',
      '@yaks/doc',
      '@yaks/edge',
      '@yaks/effects',
      '@yaks/secrets',
      '@yaks/connections',
    ],
  }, ['graph'])

type Run = (typeof commands)[number]['run']
let run = async (
  host: Parameters<Run>[1],
  words: string,
  args: Record<string, unknown> = {},
) => {
  let said: string[] = []
  let command = commands.find((c) =>
    [c.noun, c.verb].filter(Boolean).join(' ') == words || c.name == words
  )!
  let context = {
    out: (line: string) => said.push(line),
    note: (line: string) => said.push(line),
  } as unknown as Parameters<Run>[2]
  equal(await command.run(args, host, context), 0)
  return said.join('\n')
}

test('secret set keeps a key the vault holds, list names it and remove disconnects it', async () => {
  let host = await open(mint())
  try {
    equal(
      await run(host, 'secret list'),
      "Nothing is kept in this box's vault.",
    )
    equal(
      await run(host, 'secret set', { name: 'probe', value: 'sk-probe' }),
      "probe is kept in this box's vault. Nothing reads it back.",
    )
    let [row] = await host.graph.read('.connection&*')
    equal((row.connection as Comp).integration, 'probe')
    equal(
      await revealOf(host.graph, host.vault, row.entity.eid),
      'sk-probe',
    )
    let listed = await run(host, 'secret list')
    equal(listed, 'probe')
    equal(
      await run(host, 'secret remove', { name: 'probe' }),
      "probe is no longer kept in this box's vault.",
    )
    equal((await host.graph.read('.connection')).length, 0)
    let refused = await run(host, 'secret remove', { name: 'probe' }).catch((
      e,
    ) => e)
    match(String(refused.message), /no key is kept as probe/)
  } finally {
    await host.close()
  }
})

test('auth --key keeps a pasted key as secret set does', async () => {
  let host = await open(mint())
  let { say, hidden } = authIO
  authIO.say = () => {}
  authIO.hidden = () => Promise.resolve('sk-pasted')
  try {
    equal(
      await run(host, 'auth', { name: 'probe', key: true }),
      'probe connected.',
    )
    equal(await run(host, 'secret list'), 'probe')
    let [row] = await host.graph.read('.connection&*')
    equal(
      await revealOf(host.graph, host.vault, row.entity.eid),
      'sk-pasted',
    )
    ok(await run(host, 'secret remove', { name: 'probe' }))
  } finally {
    Object.assign(authIO, { say, hidden })
    await host.close()
  }
})
