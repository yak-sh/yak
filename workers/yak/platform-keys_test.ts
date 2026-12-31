// yaks.app's own keys (@yaks/connections/platform-keys): a connection of the `yak` space that
// its `platform` app uses under a name answers that name over the Worker
// secret of it, which answers alone until one is given; and ElevenLabs speaks
// on that key for a space without its own account, charged to the space.
import { assert, assertEquals, assertRejects } from '@std/assert'
import { connect, need } from '@yaks/connections'
import { type D1Like, d1Vault } from '@yaks/d1'
import { mint } from '@yaks/graph'
import { budget, monthOf } from '@yaks/billing/meter'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { line } from '@yaks/query'
import { secretEid } from '@yaks/secrets'
import { ELEVENLABS } from '@yaks/speech'
import { clock, test } from '@yaks/testing'
import { within } from '@yaks/workerd/defects'
import { d1, interceptAll } from '../../packages/d1/testing.ts'
import { connecting, ctxOf } from './connections.ts'
import { comp } from '@yaks/connections/connection-reads'
import {
  directoryOf,
  fetch as directoryFetch,
  seeding,
  stamp,
} from './directory.ts'
import { FENCE_WAIT } from '@yaks/directory/directory-copy'
import { servingCopy } from '../../packages/directory/testing.ts'
import { endpoints } from './endpoints.ts'
import { meta } from './speaks.ts'
import { invokePackage } from './package-tools.ts'
import { payments, sandboxPayments } from './payments.ts'
import { phoneAddress, phoneNamed, phoneOf, textable } from './phones.ts'
import { keyed, platformKeys } from './platform-keys.ts'
import { connector, fresh as kernel, signIn } from './probe.ts'
import type { Env } from './env.ts'
import { speaking } from './speech.ts'
import { platform } from './testing.ts'
import { vaultOf } from '@yaks/connections/vault'

let asked: string[] = []
let eleven = endpoints(globalThis).open((req) => {
  asked.push(req.headers.get('xi-api-key') ?? '')
  return Promise.resolve(new Response(new Uint8Array([0xff, 0xfb, 1, 2])))
})
let mailSent: (string | null)[] = []
let vaultDb = d1()
let p = platform('platform keys', {
  VAULT: vaultDb as unknown as D1Like,
  VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
  MAIL_VIA: 'resend',
  MAIL_FETCH: (input, init) => {
    mailSent.push(new Request(input, init).headers.get('authorization'))
    return Promise.resolve(Response.json({ id: 'accepted' }))
  },
})
let c = ctxOf(p.env)
// The directory's own rows, the `yak` space and its `platform` app among them.
await seeding(meta(p.env))

// The platform app's connection through `integration`, read as `binding`.
let given = async (
  integration: string,
  binding: string,
  key: string,
  hosts?: string[],
) => {
  let [app] = await c.graph.read(line`.app.store=${PLATFORM_STORE}&*`)
  let made = await c.graph.apply(
    await need(c.graph.read, {
      owner: String((app.app as { space: string }).space),
      app: app.entity.eid,
      integration,
      binding,
      hosts,
    }),
  )
  let connection = made.find((b) => b.connection)!
  await connect(c, connection.entity.eid, { key })
  return String(comp(connection, 'secret').name)
}

// A fresh env, as a new isolate is handed one.
let fresh = (vars: object = {}) => ({ ...p.env, ...vars })

test('reading a phone address or looking for an unknown provider does not read credentials', async () => {
  let env = fresh({ PHONE_SENDER: { via: 'telnyx', number: '+18885550100' } })
  let { STORE } = env
  let reads = 0
  env.STORE = {
    ...STORE,
    get: (id) => {
      reads++
      return STORE.get(id)
    },
  }
  assertEquals(await phoneNamed(env, 'unconfigured'), undefined)
  assertEquals(await phoneAddress(env), {
    number: '+18885550100',
    calling: true,
  })
  assertEquals(reads, 0)
})

test('the OAuth sign-in form uses the platform vault for sign-in mail', async () => {
  await given('resend-bot', 'RESEND_PLATFORM_TOKEN', 'mail-key', [
    'api.resend.com',
  ])
  let { handler } = await import('./kernel.ts')
  let response = await handler.fetch(
    new Request('https://yaks.app/login', {
      method: 'POST',
      body: new URLSearchParams({ address: 'login@example.test' }),
    }),
    fresh(),
  )
  assertEquals(response.status, 200)
  await response.text()
  await p.settled()
  assertEquals(mailSent, ['Bearer mail-key'])
})

test('payments charge and invoice with the Stripe keys given as connections', async () => {
  let env = fresh({ STRIPE_KEY: 'rk_test_live' })
  assertEquals((await sandboxPayments(env)).shops.on(), false)
  assertEquals((await payments(env)).plans.invoicingOn?.(), false)
  await given('stripe-sandbox', 'STRIPE_SANDBOX_KEY', 'rk_test_pasted', [
    'api.stripe.com',
  ])
  await given('stripe-invoices', 'STRIPE_INVOICE_KEY', 'rk_test_invoices', [
    'api.stripe.com',
  ])
  let next = fresh({ STRIPE_KEY: 'rk_test_live' })
  assertEquals((await sandboxPayments(next)).shops.on(), true)
  assertEquals((await payments(next)).plans.invoicingOn?.(), true)
})

test('a Worker secret answers until its connection is given, and the connection over it after', async () => {
  let env = fresh({ ANTHROPIC_API_KEY: 'secret' })
  assertEquals((await keyed(env)).ANTHROPIC_API_KEY, 'secret')
  await given('anthropic', 'ANTHROPIC_API_KEY', 'pasted')
  let dropped = 0
  let next = fresh({
    ANTHROPIC_API_KEY: 'secret',
    VAULT: interceptAll(vaultDb, (sql) => {
      if (sql.includes('"yak_vault"') && dropped++ == 0) {
        throw Error('D1_ERROR: Network connection lost.')
      }
    }),
  })
  let key = () => keyed(next).then((env) => env.ANTHROPIC_API_KEY)
  assertEquals(await Promise.all([key(), key()]), ['pasted', 'pasted'])
  assertEquals({ ...await keyed(next) }.ANTHROPIC_API_KEY, 'pasted')
})

test('a cold key read that fails is shared by those waiting on it, and the next ask reads again', async () => {
  await given('probe-cold', 'PROBE_COLD', 'given', ['cold.example.test'])
  let down = true, reads = 0
  let env = fresh({
    PROBE_COLD: 'secret',
    VAULT: interceptAll(vaultDb, (sql) => {
      if (!sql.includes('"yak_vault"')) return
      reads++
      if (down) {
        throw Error(
          'D1_ERROR: D1 DB exceeded its CPU time limit and was reset.',
        )
      }
    }),
  })
  let key = () =>
    keyed<Record<string, unknown>>(env).then((env) => env.PROBE_COLD)
  assertEquals(await Promise.all([key(), key()]), ['secret', 'secret'])
  assertEquals(reads, 1)
  down = false
  assertEquals(await key(), 'given')
})

test('platform credentials use the vault while their directory metadata answers from the copy', async () => {
  let name = await given('probe-copy', 'PROBE_COPY', 'earlier', [
    'copy.example.test',
  ])
  let copy = servingCopy()
  let publish = copy.publish!
  let bodies: string[] = []
  copy.publish = (...entry) => {
    bodies.push(entry[2])
    return publish(...entry)
  }
  let time = clock(Date.now())
  let paused = false
  let retained: Promise<void>[] = []
  // A paused route returns only after the copy had its entire read window.
  let env = fresh({
    CLOCK: time,
    DIRECTORY: {
      fetch: (req: Request) =>
        paused
          ? time.advance(FENCE_WAIT).then(() =>
            new Response('directory still paused', { status: 504 })
          )
          : directoryFetch(req, p.env),
    },
    SERVING_COPY: { idFromName: (name: string) => name, get: () => copy },
  })
  let keys = () =>
    within(env, {}, () => platformKeys(env), undefined, {
      retain: (work) => void retained.push(work),
    })
  assertEquals((await keys()).PROBE_COPY, 'earlier')
  await Promise.all(retained)
  assert(bodies.length > 0)
  assert(bodies.every((body) => !body.includes('earlier')))

  let vault = vaultOf(p.env),
    eid = secretEid(name),
    saved = await vault.read(eid)
  assert(saved)
  await vault.seal(eid, { ...saved, value: 'rotated' })
  paused = true
  assertEquals((await keys()).PROBE_COPY, 'rotated')
})

test('a cold key refresh reads the vault once and keeps other bindings when one key cannot open', async () => {
  let unread = await given('probe-unread', 'PROBE_UNREAD', 'unread', [
    'unread.example.test',
  ])
  await given('probe-key', 'PROBE_KEY', 'available', ['key.example.test'])
  let eid = secretEid(unread)
  let vault = vaultOf(p.env)
  let kept = await vault.read(eid)
  assert(kept)
  let other = crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    [
      'encrypt',
      'decrypt',
    ],
  )
  await d1Vault(vaultDb, other).seal(eid, kept)
  try {
    let reads = 0
    let env: Record<string, unknown> = await keyed(fresh({
      VAULT: interceptAll(vaultDb, (sql) => {
        if (sql.includes('"yak_vault"')) reads++
      }),
    }))
    assertEquals([env.PROBE_UNREAD, env.PROBE_KEY], [undefined, 'available'])
    assertEquals(reads, 1)
  } finally {
    await vault.seal(eid, kept)
  }
})

test('Telnyx can send a platform text on the connection alone', async () => {
  await given('telnyx-platform', 'TELNYX_API_KEY', 'text-key', [
    'api.telnyx.com',
  ])
  let from = '+18885550100'
  let to = '+12695550142'
  let telnyx = endpoints(globalThis).open(async (req) => {
    assertEquals(new URL(req.url).pathname, '/messages')
    assertEquals(req.headers.get('authorization'), 'Bearer text-key')
    assertEquals(await req.json(), { from, to, text: 'Hello' })
    return Response.json({ data: { id: 'accepted' } })
  })
  try {
    let env = fresh({
      TELNYX_API: telnyx.url,
      PHONE_SENDER: { via: 'telnyx', number: from },
      TEXT_SIGNUP: 'on',
    })
    assertEquals(await textable(env), true)
    assertEquals(await (await phoneOf(env)).send({ to, text: 'Hello' }), {
      id: 'accepted',
      via: 'telnyx',
      from,
    })
  } finally {
    await telnyx.stop()
  }
})

test('four OpenAI project keys can be requested and pasted separately, each over its Worker secret', async () => {
  let dir = directoryOf(p.env.STORE)
  let space = (await dir.space('yak'))!
  let person = mint()
  let who = { person, role: 'owner' as const }
  await stamp(p.env, {
    entities: [
      { entity: { eid: person }, person: {} },
      {
        entity: { eid: mint() },
        member: { space: space.eid, person, role: 'owner' },
      },
    ],
  })
  let bindings = [
    'OPENAI_API_KEY',
    'OPENAI_VOICE_KEY',
    'OPENAI_MODELS_KEY',
    'OPENAI_OPERATOR_API_KEY',
  ]
  let fallback = Object.fromEntries(
    bindings.map((binding) => [binding, 'fallback']),
  )
  let ask = async (binding: string) => {
    let made = await invokePackage(
      { env: p.env, dir, person },
      'connection_need',
      {
        space: 'yak',
        app: 'platform',
        owner: 'yak',
        integration: 'openai-api',
        binding,
        separate: true,
        why: { does: 'Runs the platform.' },
      },
    )
    let connection = made.find((b) => b.connection)!
    assertEquals(comp(connection, 'connection').integration, 'openai-api')
    return connection.entity.eid
  }
  let requests = []
  for (let binding of bindings) requests.push(await ask(binding))
  assertEquals(new Set(requests).size, 4)
  assertEquals(await ask(bindings[0]), requests[0])
  for (let [index, binding] of bindings.entries()) {
    let fields = new FormData()
    fields.set('do', 'key')
    fields.set('connection', requests[index])
    fields.set('key', `key-${index}`)
    let said = await connecting(
      new Request('https://yaks.app/manage/yak/connections'),
      p.env,
      space,
      who,
      fields,
    )
    if (said instanceof Response) {
      throw new Error(`Unexpected response ${said.status}`)
    }
    if (said.no) throw new Error(said.say)
    fallback[binding] = `key-${index}`
    let env = await keyed(
      fresh(
        Object.fromEntries(bindings.map((binding) => [binding, 'fallback'])),
      ),
    )
    assertEquals(
      Object.fromEntries(
        bindings.map((binding) => [binding, env[binding as keyof typeof env]]),
      ),
      fallback,
    )
  }
})

let workerKeys = {
  OPENAI_API_KEY: 'images-key',
  OPENAI_VOICE_KEY: 'voice-key',
  OPENAI_MODELS_KEY: 'models-key',
  OPENAI_OPERATOR_API_KEY: 'operator-key',
}
let importedFrom!: Env
let k = await kernel({
  ...workerKeys,
  VAULT: d1() as unknown as D1Like,
  VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
}, (env) => importedFrom = env)
let platformAdmin = connector(k, k.owner.cookie)
let stranger = connector(k, (await signIn(k, 'key-import@example.test')).cookie)

test('only the platform admin can import a Worker binding', async () => {
  await assertRejects(
    () =>
      stranger.tool('platform_connection_import', {
        binding: 'OPENAI_API_KEY',
      }),
    Error,
    'Platform admin sign-in required',
  )
  await assertRejects(
    () =>
      platformAdmin.tool('platform_connection_import', {
        binding: 'SESSION_SECRET',
      }),
    Error,
    'Choose a supported platform provider binding',
  )
})

test('platform credential import fills existing requests and serves all four keys without Worker bindings', async () => {
  for (let [binding, key] of Object.entries(workerKeys)) {
    let made = await invokePackage(
      { env: importedFrom, dir: k.dir, person: k.owner.person },
      'connection_need',
      {
        space: 'yak',
        app: 'platform',
        owner: 'yak',
        integration: 'openai-api',
        binding,
        separate: true,
        why: { does: 'Runs the platform.' },
      },
    )
    let connection = made.find((b) => b.connection)!.entity.eid
    let answer = () =>
      platformAdmin.answer('platform_connection_import', { binding })
    let imported = await answer()
    assertEquals(imported.value, {
      binding,
      connection,
      status: 'imported',
      workerMatches: true,
    })
    assertEquals(JSON.stringify(imported).includes(key), false)
    assertEquals((await answer()).value, {
      binding,
      connection,
      status: 'connected',
      workerMatches: true,
    })
  }
  let noWorkerKeys = { ...importedFrom } as Record<string, unknown>
  for (let binding of Object.keys(workerKeys)) delete noWorkerKeys[binding]
  let served = await keyed(noWorkerKeys)
  assertEquals(
    Object.fromEntries(
      Object.keys(workerKeys).map((binding) => [binding, served[binding]]),
    ),
    workerKeys,
  )
})

test('feedback titles and first answers use the Operator key held only by its connection', async () => {
  await platformAdmin.tool('platform_connection_import', {
    binding: 'OPENAI_OPERATOR_API_KEY',
  })
  let sent: { key: string | null; model: string }[] = []
  let env = { ...importedFrom } as Env
  for (let binding of Object.keys(workerKeys)) {
    delete env[binding as keyof typeof workerKeys]
  }
  env.MODEL_FETCH = async (input, init) => {
    let req = new Request(input, init)
    if (req.url.endsWith('/v1/models')) {
      return Response.json({
        data: ['gpt-6-luna', 'gpt-6.2-sol'].map((id) => ({
          id,
          context_length: 400_000,
        })),
      })
    }
    let { model } = await req.json()
    sent.push({ key: req.headers.get('authorization'), model })
    let event = {
      type: 'response.completed',
      response: {
        id: 'said',
        model,
        status: 'completed',
        output: [{
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text: 'Board scrolls sideways' }],
        }],
        usage: { input_tokens: 1, output_tokens: 1 },
      },
    }
    return new Response(`data: ${JSON.stringify(event)}\n\n`, {
      headers: { 'content-type': 'text/event-stream' },
    })
  }
  let { open, read } = await import('@yaks/feedback/support')
  let { summary } = await import('./support-title.ts')
  let words = 'The board scrolls sideways on a phone.'
  let thread = (await read(
    meta(env),
    await open(
      meta(env),
      { words, person: k.owner.person },
      { release: 'r', at: new Date().toISOString() },
      null,
      {},
    ),
  ))!
  assertEquals(
    await summary(env, k.dir, words, k.owner.person),
    'Board scrolls sideways',
  )
  let { firstAnswer } = await import('./support-reply.ts')
  let space = (await k.dir.own(k.owner.person))!
  assertEquals(
    await firstAnswer(env, space, 'board', thread, thread.eid),
    'Board scrolls sideways',
  )
  assertEquals(sent, [
    { key: 'Bearer operator-key', model: 'gpt-6-luna' },
    { key: 'Bearer operator-key', model: 'gpt-6.2-sol' },
  ])
})

test('keying is idempotent: an env and its keyed env key to one object', async () => {
  let env = fresh()
  let once = await keyed(env)
  assertEquals([await keyed(env) == once, await keyed(once) == once], [
    true,
    true,
  ])
})

test('overlapping cold callers load the platform credentials once', async () => {
  await given('deepgram', 'DEEPGRAM_API_KEY', 'speech-key')
  let env = fresh()
  let { STORE } = env
  let appReads = 0
  env.STORE = {
    ...STORE,
    get: (id) => {
      let store = STORE.get(id)
      return {
        ...store,
        fetch: (req) => {
          if (new URL(req.url).searchParams.get('q')?.includes('.app.store=')) {
            appReads++
          }
          return store.fetch(req)
        },
      }
    },
  }
  let [first, second] = await Promise.all([keyed(env), keyed(env)])
  assertEquals([first, second], [await keyed(env), first])
  assertEquals(first.DEEPGRAM_API_KEY, 'speech-key')
  assertEquals(appReads, 1)
})

test("ElevenLabs speaks on yaks.app's key for a space without its own, charged to the space", async () => {
  await given('elevenlabs', 'ELEVENLABS_API_KEY', 'platform-key')
  let eid = mint()
  let env = fresh({ SPEECH_API: eleven.url })
  await stamp(env, {
    entities: [{
      entity: { eid },
      space: { slug: 'stage-' + eid, store: eid },
      budget: { dollars: 1 },
      starter: { dollars: 0 },
      meter: { month: monthOf(new Date()), models: 0, files: 0 },
    }],
  })
  let dir = directoryOf(env.STORE)
  let said = await speaking(env, (await dir.at(eid))!, 'Ahoy there.', {
    provider: ELEVENLABS,
  })
  await said.body?.cancel()
  assertEquals(asked, ['platform-key'])
  assertEquals(budget((await dir.at(eid))!).spent > 0, true)
})
