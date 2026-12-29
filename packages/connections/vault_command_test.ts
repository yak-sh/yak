// `yak vault restore|open|check` over an export of one in-memory vault and
// graph, put into or compared with others.
import { compose } from '@yaks/cli/host'
import { type Bundle, mint } from '@yaks/graph'
import { reveal, sealed } from '@yaks/secrets'
import { exported, packed } from '@yaks/secrets/export'
import { d1Vault, vaultKey } from '@yaks/d1'
import { cleanup, equal, match, ok, test } from '@yaks/testing'
import { generateIdentity, identityToRecipient } from 'age-encryption'
import { d1Api } from '../cloudflare/testing-d1.ts'
import { d1 } from '../d1/testing.ts'
import { commands } from './cli.ts'
import { call, connect, need } from './connections.ts'
import { trying } from './exported.ts'
import { limitCalls } from './limits.ts'

type Run = (typeof commands)[number]['run']
type Host = Parameters<Run>[1]

let compositions: { close: () => unknown }[] = []
let open = async (person = mint()) => {
  let host = await compose({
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
  compositions.push(host)
  return { host: host as Host, person }
}

// A service as custom integration `name`, connected with `key`.
let give = async (
  { host, person }: { host: Host; person: string },
  name: string,
  key: string,
  calls?: string[],
) => {
  let at = `api.${name}.example`
  let [b] = await host.graph.apply(
    await need(host.graph.read, {
      owner: person,
      integration: name,
      hosts: [at],
      check: `GET https://${at}/me`,
    }),
  )
  let c = {
    graph: {
      read: host.graph.read,
      apply: (rows: Bundle[]) => host.graph.apply(rows, { trusted: true }),
    },
    vault: host.vault,
  }
  if (calls) await limitCalls(c, b.entity.eid, calls)
  await connect({ graph: host.graph, vault: host.vault }, b.entity.eid, { key })
  return b.entity.eid
}

let identity = await generateIdentity()
let recipient = await identityToRecipient(identity)
let ME = 'GET https://api.github.example/me'

let source = await open()
await give(source, 'github', 'sk-github', [ME])
await give(source, 'cloudy', 'sk-cloudy')
await source.host.graph.apply([sealed('PLAIN', 'sk-plain')])
let text = await exported(source.host.vault, [recipient])
let VALUES = ['sk-github', 'sk-cloudy', 'sk-plain', identity]

let run = async (
  host: Host,
  verb: string,
  args: Record<string, unknown> = {},
  { stdin = identity, ask, file = text }: {
    stdin?: string
    ask?: (method: string, params?: unknown) => Promise<unknown>
    file?: string
  } = {},
) => {
  let said: string[] = []
  let context = {
    out: (line: string) => said.push(line),
    note: (line: string) => said.push(line),
    reads: { file: () => file, stdin: () => stdin },
    ask,
  } as unknown as Parameters<Run>[2]
  let code: number | undefined
  try {
    code = await commands.find((c) => c.name == `vault_${verb}`)!
      .run({ file: 'vault.age', ...args }, host, context)
  } catch (e) {
    said.push(String((e as Error).message))
  }
  let words = said.join('\n')
  // Whatever happened, no value and no identity is said.
  equal(VALUES.filter((v) => words.includes(v)), [])
  return { code, words }
}

let empty = await open()
test('vault restore brings back every secret and the salt', async () => {
  let { code, words } = await run(empty.host, 'restore')
  equal(code, 0)
  match(words, /github/)
  match(words, /PLAIN/)
  equal(
    new Map(await empty.host.vault.all()),
    new Map(await source.host.vault.all()),
  )
  equal(await empty.host.vault.salt(), await source.host.vault.salt())
  // Again, as after one that stopped partway.
  equal((await run(empty.host, 'restore')).code, 0)
})

let used = await open()
await used.host.graph.apply([sealed('OTHER', 'other')])
test('vault restore leaves a vault in use alone unless told to replace', async () => {
  let salt = await used.host.vault.salt()
  let { code, words } = await run(used.host, 'restore')
  equal(code, undefined)
  match(words, /already keeps 1 key /)
  equal((await used.host.vault.all()).length, 1)
  equal(await used.host.vault.salt(), salt)
  equal((await run(used.host, 'restore', { replace: true })).code, 0)
  equal(await reveal(used.host.vault, 'OTHER'), 'other')
  equal(await reveal(used.host.vault, 'PLAIN'), 'sk-plain')
})

let rotated = await open()
test('vault restore leaves a key changed since the export alone unless told to replace', async () => {
  equal((await run(rotated.host, 'restore')).code, 0)
  await rotated.host.graph.apply([sealed('PLAIN', 'sk-rotated')])
  let { code, words } = await run(rotated.host, 'restore')
  equal(code, undefined)
  match(words, /1 key changed since/)
  equal(await reveal(rotated.host.vault, 'PLAIN'), 'sk-rotated')
})

let shared = await open()
await shared.host.graph.apply([sealed('OTHER', 'other')])
test('vault restore adds an export without a salt to a vault in use, and names the Worker secrets it leaves out', async () => {
  let salt = await shared.host.vault.salt()
  let file = await packed({
    secrets: await source.host.vault.all(),
    worker: { VAULT_KEY: 'the-old-key', MAIL_TOKEN: 'mail-value' },
  }, [recipient])
  let { code, words } = await run(shared.host, 'restore', {}, { file })
  equal(code, 0)
  equal(await shared.host.vault.salt(), salt)
  equal(await reveal(shared.host.vault, 'OTHER'), 'other')
  equal(await reveal(shared.host.vault, 'PLAIN'), 'sk-plain')
  match(words, /MAIL_TOKEN, VAULT_KEY/)
  ok(!/the-old-key|mail-value/.test(words))
  ok(!JSON.stringify(await shared.host.vault.all()).includes('the-old-key'))
})

let db = d1()
let KEY = btoa(
  String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))),
)
let D1 = `${'a'.repeat(32)}/${'b'.repeat(8)}-${'b'.repeat(4)}-${
  'b'.repeat(4)
}-${'b'.repeat(4)}-${'b'.repeat(12)}`
test('vault restore --d1 fills a new database under the new key', async () => {
  let host = { ...source.host, fetch: d1Api(db) } as Host
  let { code } = await run(host, 'restore', { d1: D1 }, {
    stdin: `# made today\n${identity}\n${KEY}\ntoken\n`,
  })
  equal(code, 0)
  let kept = d1Vault(db, vaultKey(KEY))
  equal(new Map(await kept.all()), new Map(await source.host.vault.all()))
  equal(await kept.salt(), await source.host.vault.salt())
  let other = btoa(String.fromCharCode(...new Uint8Array(32)))
  let wrong = await run(host, 'restore', { d1: D1 }, {
    stdin: `${identity}\n${other}\ntoken\n`,
  })
  match(wrong.words, /another key encrypted/)
})

let box = await open()
test('vault open keeps the named keys, sent only where they were given for', async () => {
  let { code, words } = await run(box.host, 'open', { only: ['github,PLAIN'] })
  equal(code, 0)
  match(words, /github/)
  equal(/cloudy/.test(words), false)
  equal(await reveal(box.host.vault, 'PLAIN'), 'sk-plain')
  let rows = await box.host.graph.read('.connection&.secret.value&*')
  equal(rows.length, 1)
  let sent: string[] = []
  let c = {
    graph: box.host.graph,
    vault: box.host.vault,
    fetch: ((url: string, init: RequestInit) => {
      sent.push(`${url} ${new Headers(init.headers).get('authorization')}`)
      return Promise.resolve(new Response('{}'))
    }) as typeof fetch,
  }
  let to = (url: string) =>
    call(c, rows[0].entity.eid, new Request(url)).then(() => 'sent', () => 'no')
  equal(await to('https://api.github.example/me'), 'sent')
  equal(await to('https://api.github.example/keys'), 'no')
  equal(await to('https://elsewhere.example/me'), 'no')
  equal(sent, ['https://api.github.example/me Bearer sk-github'])
})

let owned = await open()
await give(owned, 'github', 'sk-own')
test('vault open leaves a key the box already keeps for that service', async () => {
  let { code, words } = await run(owned.host, 'open', { only: ['github'] })
  equal(code, undefined)
  match(words, /already keeps github/)
  let rows = await owned.host.graph.read('.connection&.secret.value&*')
  equal(rows.length, 1)
})

let bare = await open()
test('vault open keeps nothing when a name is not in the export', async () => {
  let { code, words } = await run(bare.host, 'open', {
    only: ['PLAIN', 'nowhere'],
  })
  equal(code, undefined)
  match(words, /holds no nowhere/)
  equal(await bare.host.vault.all(), [])
})

let grown = await open()
await give(grown, 'github', 'sk-github')
await give(grown, 'cloudy', 'sk-cloudy')
let before = await exported(grown.host.vault, [recipient])
await grown.host.graph.apply([sealed('LATER', 'later')])
test('vault check names what the export lacks and tries each key', async () => {
  let asked: string[] = []
  let host = {
    ...grown.host,
    fetch: ((r: Request) => {
      asked.push(`${r.url} ${r.headers.get('authorization')}`)
      let status = r.url.includes('cloudy') ? 401 : 200
      return Promise.resolve(new Response('sk-github', { status }))
    }) as typeof fetch,
  } as Host
  let { code, words } = await run(host, 'check', {}, { file: before })
  equal(code, 1)
  match(words, /Missing from the export: LATER/)
  match(words, /Checked, and works: github/)
  match(words, /Checked, and failed: cloudy, refused \(401\)/)
  equal(asked.sort(), [
    'https://api.cloudy.example/me Bearer sk-cloudy',
    'https://api.github.example/me Bearer sk-github',
  ])
})

test('a key of several fields is tried in the headers they name, and not at all where they name none', () => {
  let key = {
    eid: 'c',
    name: 'pair',
    secret: 'connection:c',
    value: '{"id":"half-1","secret":"half-2"}',
    connection: true,
    given: { integration: 'pair', hosts: ['api.pair.example'], endpoints: [] },
  }
  let tried = (header?: string) =>
    trying(key, {
      name: 'pair',
      hosts: ['api.pair.example'],
      check: 'GET https://api.pair.example/me',
      fields: ['id', 'secret'].map((name) => ({
        name,
        label: name,
        ...header ? { header: header + name } : {},
      })),
    })
  equal([...tried('x-')!.headers], [['x-id', 'half-1'], ['x-secret', 'half-2']])
  equal(tried(), undefined)
})

test('vault check --space compares with the connections the space lists', async () => {
  let rows = [
    ...await source.host.graph.read('.connection&*'),
    ...await source.host.graph.read('.integration'),
  ]
  let asked: unknown
  let host = {
    ...bare.host,
    fetch: (() => Promise.resolve(new Response('{}'))) as typeof fetch,
  } as Host
  let { code, words } = await run(host, 'check', { space: 'yak' }, {
    ask: (_method, params) => {
      asked = params
      return Promise.resolve({
        content: [],
        structuredContent: { result: rows },
      })
    },
  })
  equal(asked, { name: 'store_connection_list', arguments: { space: 'yak' } })
  equal(code, 0)
  match(words, /Checked, and works: cloudy, github/)
  match(words, /nothing to compare them with: PLAIN/)
})

test('an identity that is not one, or not the export’s, is never repeated', async () => {
  let typo = identity.slice(0, -1) + (identity.endsWith('Q') ? 'P' : 'Q')
  let { words } = await run(bare.host, 'check', {}, { stdin: typo })
  ok(!words.includes(typo))
  match(words, /not an age identity/)
  let other = await run(bare.host, 'check', {}, {
    stdin: await generateIdentity(),
  })
  match(other.words, /vault\.age did not open/)
})

cleanup(async () => {
  for (let host of compositions) await host.close()
})
