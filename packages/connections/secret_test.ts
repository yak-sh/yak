// `yak secret set|list|remove` and `yak auth <name> --key` keep one key the
// same way, in a ram vault.
import { compose } from '@yaks/cli/host'
import { type Comp, mint } from '@yaks/graph'
import { revealOf } from '@yaks/secrets'
import { equal, match, ok, test } from '@yaks/testing'
import { commands } from './cli.ts'
import { authIO } from './authorize_cli.ts'
import { send } from './auth_command.ts'
import { integrationEid } from './identity.ts'
import { install } from './integrations.ts'
import { boundsEid } from './limits.ts'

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

test('secret verbs given --app call the host tool of the same name, the value never a word', async () => {
  let calls: unknown[] = []
  let tools = [{
    name: 'secret_set',
    inputSchema: {
      type: 'object',
      properties: {
        app: { type: 'string' },
        name: { type: 'string' },
        value: { type: 'string', secret: true },
      },
      required: ['app', 'name', 'value'],
    },
  }, {
    name: 'secret_list',
    inputSchema: {
      type: 'object',
      properties: { app: { type: 'string' } },
      required: ['app'],
    },
  }]
  let ask = (method: string, params?: unknown) => {
    if (method == 'tools/list') return Promise.resolve({ tools })
    calls.push(params)
    return Promise.resolve({ content: [{ type: 'text', text: 'done' }] })
  }
  let said: string[] = []
  let context = {
    ask,
    reads: { file: () => '', stdin: () => '', hidden: () => 'typed' },
    out: (line: string) => said.push(line),
    note: (line: string) => said.push(line),
  } as unknown as Parameters<Run>[2]
  let host = undefined as unknown as Parameters<Run>[1]
  let named = (name: string) => commands.find((c) => c.name == name)!
  equal(
    await named('secret_set').run(
      { name: 'WEATHER_KEY', value: 'sk-w', app: 'ada/notes' },
      host,
      context,
    ),
    0,
  )
  equal(await named('secret_list').run({ app: 'ada/notes' }, host, context), 0)
  equal(calls, [{
    name: 'secret_set',
    arguments: { app: 'ada/notes', name: 'WEATHER_KEY', value: 'sk-w' },
  }, { name: 'secret_list', arguments: { app: 'ada/notes' } }])
  equal(said, ['done', 'done'])
})

test('a key kept under a title fills that integration and sends to its hosts alone', async () => {
  let person = mint()
  let host = await open(person)
  try {
    await host.graph.apply([{
      entity: { eid: integrationEid('bank') },
      integration: {
        name: 'bank',
        title: 'Bank',
        hosts: ['api.bank.test'],
        owner: person,
      },
    }])
    await run(host, 'secret set', { name: 'BANK', value: 'sk-bank' })
    equal(await run(host, 'secret list'), 'bank')
    let sent: (string | null)[] = []
    let fetch = (_url: unknown, init?: RequestInit) => {
      sent.push(new Headers(init?.headers).get('authorization'))
      return Promise.resolve(new Response('ok'))
    }
    let to = (url: string) =>
      send(host, 'Bank', new Request(url), undefined, fetch)
    equal(await (await to('https://api.bank.test/accounts')).text(), 'ok')
    ok(await to('https://elsewhere.test/').catch((e) => e) instanceof Error)
    equal(sent, ['Bearer sk-bank'])
  } finally {
    await host.close()
  }
})

test('auth --key --mints keeps what the key may mint in the vault, and asks before the paste', async () => {
  let host = await open(mint())
  let { say, hidden } = authIO
  let pastes = 0
  authIO.say = () => {}
  authIO.hidden = () => (pastes++, Promise.resolve('cf-master'))
  let auth = (mints: unknown) =>
    run(host, 'auth', {
      name: 'cloudflare',
      key: true,
      mints: JSON.stringify(mints),
    })
  let bounds = { accounts: ['acc'], permissions: ['CI Read'], longest: '90d' }
  try {
    await host.graph.apply(await install(host.graph.read), { trusted: true })
    let refused = await auth({ accounts: ['acc'] }).catch((e) => e)
    ok(refused instanceof Error)
    equal(pastes, 0)
    await auth(bounds)
    let [row] = await host.graph.read('.minting&*')
    equal(row.minting, bounds)
    let kept = await host.vault.read(boundsEid(row.entity.eid))
    equal(kept?.terms, {
      ...bounds,
      integration: 'cloudflare',
      sent: ['api.cloudflare.com'],
    })
  } finally {
    Object.assign(authIO, { say, hidden })
    await host.close()
  }
})
