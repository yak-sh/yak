import { equal, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import type { CliCommand } from '@yaks/cli/host'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { kernelDoc } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { personaDoc } from '@yaks/persona/vocab'
import { toolsDoc } from '@yaks/tools/vocab'
import { provisionalDoc } from '@yaks/effects'
import { connectionsDoc } from '@yaks/connections'
import type { Host } from '@yaks/host'
import { integrationEid } from '@yaks/connections/identity'
import { ramVault, sealed, secrets, secretsDoc } from '@yaks/secrets'
import { CallError } from '@yaks/tools'
import { client, key } from './client.ts'
import { keepers } from './graph.ts'

let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  personaDoc,
  toolsDoc,
  provisionalDoc,
  connectionsDoc,
  secretsDoc,
])
let vault = ramVault()
let g = graph({
  storage: ram(vocab),
  vocab,
  plugins: [secrets(vault, (b) => g.apply(b, { trusted: true }), vocab)],
})
let host = { graph: g, vault, config: { person: 'owner' } } as Host
await host.graph.apply([
  { entity: { eid: 'owner' }, person: {} },
  {
    entity: { eid: integrationEid('yaks.app') },
    integration: { name: 'yaks.app', hosts: ['yaks.app'] },
  },
  {
    ...sealed('connection:admin', 'admin-bearer'),
    connection: {
      owner: 'owner',
      integration: 'yaks.app',
      account: 'admin@bot.yak.sh',
    },
  },
])

let context = (out: (line: string) => void) =>
  ({ out, as: 'admin' }) as Parameters<CliCommand['run']>[2]

// Keep a client from the op:// references `args` names, each read as
// `kept-<field>`: what was read, what was kept, and what was printed.
let keep = async (args: Record<string, string>) => {
  let refs: string[] = [], output: string[] = [], sent: unknown
  let run = client((ref) => {
    refs.push(ref)
    return Promise.resolve(`kept-${ref.split('/').at(-1)}`)
  })
  let fetch = globalThis.fetch
  globalThis.fetch = ((_url, init) => {
    equal(
      new Headers(init?.headers).get('authorization'),
      'Bearer admin-bearer',
    )
    sent = JSON.parse(String(init?.body)).params.arguments.bundles
    return Promise.resolve(
      Response.json({ result: { structuredContent: { result: [] } } }),
    )
  }) as typeof fetch
  try {
    equal(
      await run(args, host, context((line) => output.push(line))),
      0,
    )
  } finally {
    globalThis.fetch = fetch
  }
  let bundles = sent as { secret: { value: string } }[]
  return { refs, kept: JSON.parse(bundles[0].secret.value), output }
}

test('the terminal copies OAuth client values without printing them or recording a call', async () => {
  let { refs, kept, output } = await keep({
    name: 'slack',
    id: 'op://v/client/id',
    secret: 'op://v/client/secret',
    signing: 'op://v/client/signing',
  })
  equal(refs, [
    'op://v/client/id',
    'op://v/client/secret',
    'op://v/client/signing',
  ])
  equal(kept, {
    id: 'kept-id',
    secret: 'kept-secret',
    signing: 'kept-signing',
  })
  equal(output.length, 1)
  equal(output[0].includes('kept-'), false)
  equal(await host.graph.read('.call'), [])
})

test('a client that signs its own secret keeps its key, key id and issuer together', async () => {
  let { kept } = await keep({
    name: 'apple-signin',
    id: 'op://v/apple/id',
    key: 'op://v/apple/pem',
    kid: 'op://v/apple/kid',
    issuer: 'op://v/apple/team',
  })
  equal(kept, {
    id: 'kept-id',
    key: { id: 'kept-kid', issuer: 'kept-team', pem: 'kept-pem' },
  })
  await assertRejects(
    () =>
      Promise.resolve(
        client(() => Promise.resolve('x'))(
          { name: 'apple-signin', id: 'op://v/a/id', key: 'op://v/a/pem' },
          {} as Host,
          context(() => {}),
        ),
      ),
    CallError,
    'together',
  )
})

test('a client value typed as an argument is refused before accounts or 1Password are read', async () => {
  let reads = 0
  let run = client(() => (reads++, Promise.resolve('key')))
  await assertRejects(
    () =>
      Promise.resolve(
        run({ name: 'google', id: 'plaintext' }, {} as Host, context(() => {})),
      ),
    CallError,
    'op://',
  )
  equal(reads, 0)
})

test('a space’s connection key is read from 1Password and pressed on its page, never printed', async () => {
  let output: string[] = [], pressed: unknown
  let run = key((ref) => Promise.resolve(`kept-${ref.split('/').at(-1)}`))
  let fetch = globalThis.fetch
  globalThis.fetch = ((url, init) => {
    if (String(url).endsWith('/mcp')) {
      return Promise.resolve(Response.json({
        result: {
          structuredContent: {
            result: [{
              entity: { eid: 'lulu' },
              connection: { owner: { eid: 'crayons', name: 'crayons' } },
            }],
          },
        },
      }))
    }
    equal(new URL(String(url)).pathname, '/manage/account/reach/apply')
    let [act] = JSON.parse(String(init?.body))
    pressed = act.connectionAct
    return Promise.resolve(Response.json([{
      entity: act.entity,
      connectionActed: { say: 'Credentials saved.' },
    }]))
  }) as typeof fetch
  try {
    equal(
      await run(
        {
          connection: 'lulu',
          fields: JSON.stringify({
            client_key: 'op://v/lulu/username',
            client_secret: 'op://v/lulu/password',
          }),
        },
        host,
        context((line) => output.push(line)),
      ),
      0,
    )
    equal(pressed, {
      space: 'crayons',
      page: '/',
      form: {
        do: 'key',
        connection: 'lulu',
        'key.client_key': 'kept-username',
        'key.client_secret': 'kept-password',
      },
    })
    equal(output.length, 1)
    equal(output[0].includes('kept-'), false)
  } finally {
    globalThis.fetch = fetch
  }
})

test('a client ID pasted for an ask is registered under the client its place names, as the platform admin', async () => {
  let kept: unknown[] = []
  let keeper = keepers(host, {}, (...said) => {
    kept.push(said)
    return Promise.resolve([])
  })['oauth-client']
  await keeper.keep('x-ads', ' abc123 \n')
  equal(kept, [['admin-bearer', 'x-ads', { id: 'abc123' }]])
  await assertRejects(() => keeper.keep('x-ads', 'two words'))
  equal(kept.length, 1)
})
