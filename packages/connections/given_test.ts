// A key given for a task's ask: checked, kept where the ask says, and the task
// completed; a key the service refuses breaks the connection and leaves the
// task open; a keeper nobody lends fails the run. A sign-in is checked the
// same way, its effect owed by the grant it seals.

import { line } from '@yaks/query'
import { equal, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { kernelDoc } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { type Comp, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { effects as registry, provisionalDoc } from '@yaks/effects'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { ramVault, secrets, secretsDoc } from '@yaks/secrets'
import type { Keeper } from '@yaks/host/keepers'
import {
  begin,
  connect,
  connectionsDoc,
  install,
  need,
  registration,
} from './mod.ts'
import { limiting } from './limits.ts'
import { effects as connections } from './effects.ts'
import { given } from './given.ts'
import { refusedFor } from './answers.ts'

let mark = { component: true, type: 'object', properties: {} }
let vocab = loadVocab(
  [kernelDoc, provenanceDoc, edgeDoc, secretsDoc, provisionalDoc, {
    $defs: { person: mark, task: mark },
  }, connectionsDoc],
  [edgeKeywords],
)

let CHECK = 'GET https://api.cf.example/user/tokens/verify'
let REDIRECT = 'https://yourname.yaks.app/_yaks/connections/back'

// A person's ask for a Cloudflare key, answered with `key`, the service
// answering its check with `status`; what each keeper was handed, by name.
let asked = async (
  { key = 'cfut_live', status = 200, lent = ['vault'] } = {},
) => {
  let vault = ramVault()
  let g = graph({
    storage: ram(vocab),
    vocab,
    plugins: [
      secrets(vault, (b) => g.apply(b, { trusted: true }), vocab),
      edges(vocab),
    ],
  })
  await g.apply(await install(g.read), { trusted: true })
  await g.apply([
    { entity: { eid: 'jeff' }, person: {} },
    { entity: { eid: 'ask' }, task: {} },
  ])
  let [made] = await g.apply(
    await need(g.read, {
      owner: 'jeff',
      integration: 'cloudflare-builds',
      hosts: ['api.cf.example'],
      check: CHECK,
      task: 'ask',
      keep: [{ via: 'vault', at: 'Cloudflare build logs' }, {
        via: 'worker',
        at: 'yak/BUILD_LOG_TOKEN',
      }],
    }),
  )
  let eid = made.entity.eid
  let handed: Record<string, [string, string]> = {}
  let keeper = (via: string): Keeper => ({
    keep: (at, value) => (handed[via] = [at, value], Promise.resolve()),
  })
  // What the service answers, which a test may change between runs.
  let service = { status, said: '' }
  let fetch = ((_: RequestInfo | URL, init?: RequestInit) =>
    Promise.resolve(
      new Response(
        service.said || new Headers(init?.headers).get('authorization'),
        { status: service.status },
      ),
    )) as typeof globalThis.fetch
  let host = {
    graph: g,
    vault,
    fetch,
    keepers: Object.fromEntries(lent.map((via) => [via, keeper(via)])),
  }
  let give = (key: string) => connect({ graph: g, vault }, eid, { key })
  await give(key)
  let event = {
    kind: 'removed',
    name: 'provisional',
    entity: { eid },
  } as const
  let run = async () => {
    await given(host)(event, undefined as never, (b) => g.apply(b))
  }
  let at = async (id: string) =>
    (await g.read(line`.entity.eid=${id}&*`))[0] as Record<string, Comp>
  return { run, at, eid, handed, service, give, g, vault }
}

test('a key that works is kept where the ask says, and the ask is done', async () => {
  let { run, at, eid, handed } = await asked({ lent: ['vault', 'worker'] })
  await run()
  equal(handed, {
    vault: ['Cloudflare build logs', 'cfut_live'],
    worker: ['yak/BUILD_LOG_TOKEN', 'cfut_live'],
  })
  equal(!!(await at('ask')).completed, true)
  equal(!!(await at(eid)).answered, true)
  equal(!!(await at(eid)).refused, false)
})

test('a key the service refuses goes nowhere, and the ask waits for another', async () => {
  let { run, at, eid, handed } = await asked({
    status: 401,
    lent: ['vault', 'worker'],
  })
  await run()
  equal(handed, {})
  equal(!!(await at('ask')).completed, false)
  equal(!!(await at(eid)).refused, true)
  equal(!!(await at(eid)).answered, false)
})

test('the check marks what the service said, and a new key is tried afresh', async () => {
  let { run, at, eid, service, give } = await asked({
    status: 401,
    lent: ['vault', 'worker'],
  })
  service.said = '{"errors":[],"message":"Invalid API Token"}'
  await run()
  equal((await at(eid)).refused?.reason, 'Invalid API Token')
  equal(!!(await at(eid)).answered, false)

  service.status = 200
  await give('cfut_new')
  await run()
  equal(!!(await at(eid)).answered, true)
  equal(!!(await at(eid)).refused, false)
})

test('a refusal written before the check runs stays, and a new key sheds it', async () => {
  let { run, at, eid, give, g } = await asked({ status: 500 })
  await g.apply([refusedFor({ entity: { eid } }, 'refused at once')!])
  await assertRejects(run, Error, 'answered 500')
  equal((await at(eid)).refused?.reason, 'refused at once')
  await give('cfut_new')
  equal(!!(await at(eid)).refused, false)
})

test('a keeper nobody lends fails the run, and the ask stays open', async () => {
  let { run, at } = await asked()
  await assertRejects(run, Error, 'nothing lends the keeper worker')
  equal(!!(await at('ask')).completed, false)
})

let boxed = await asked({ lent: ['vault', 'worker'] })
await limiting(boxed.vault, boxed.eid, [CHECK])
test('a key limited to some calls is handed to no keeper', async () => {
  await assertRejects(boxed.run, Error, 'only in the vault')
  equal(boxed.handed, {})
})

// A person signs in to Google Search Console, the token endpoint and the
// userinfo door mocked, with the effects worked as a host works them: the
// sign-in's sealed grant owes connection_given, whose check is a GET of the
// integration's userinfo with the new token. `status` is what that door
// answers the check; the sign-in's own read of who signed in always works.
let signedIn = async (status: number) => {
  let vault = ramVault()
  let fx = registry(vocab, { write: (b) => g.apply(b, { trusted: true }) })
  let g = graph({
    storage: ram(vocab),
    vocab,
    plugins: [
      secrets(vault, (b) => g.apply(b, { trusted: true }), vocab),
      edges(vocab),
      fx,
    ],
  })
  let checked: (string | null)[] = []
  let fetch = ((url: RequestInfo | URL, init?: RequestInit) => {
    let at = String(url)
    if (at == 'https://oauth2.googleapis.com/token') {
      return Promise.resolve(Response.json({
        access_token: 'ya29.new',
        refresh_token: '1//refresh',
        expires_in: 3600,
        scope: 'openid email https://www.googleapis.com/auth/webmasters',
      }))
    }
    if (at == 'https://openidconnect.googleapis.com/v1/userinfo') {
      let bearer = new Headers(init?.headers).get('authorization')
      if (checked.push(bearer) > 1 && status != 200) {
        return Promise.resolve(Response.json(
          { error: 'invalid_token', error_description: 'Token revoked.' },
          { status },
        ))
      }
      return Promise.resolve(Response.json({ email: 'jeff@example.com' }))
    }
    return Promise.resolve(new Response('not mocked', { status: 599 }))
  }) as typeof globalThis.fetch
  fx.handle(connections({ graph: g, vault, fetch }))
  await g.apply(await install(g.read), { trusted: true })
  await g.apply([
    { entity: { eid: 'jeff' }, person: {} },
    registration('google', { id: 'yaks', secret: 's' }),
  ])
  let [made] = await g.apply(
    await need(g.read, { owner: 'jeff', integration: 'google-search-console' }),
  )
  let eid = made.entity.eid
  let c = { graph: g, vault, fetch, redirect: REDIRECT }
  let { attempt } = await begin(c, eid)
  await connect(c, eid, {
    attempt: attempt!,
    callback: `${REDIRECT}?code=C&state=${attempt!.state}`,
  })
  await fx.work(g, AbortSignal.abort())
  await fx.idle()
  let [b] = await g.read(line`.entity.eid=${eid}&*`)
  return { b: b as Record<string, Comp>, checked }
}

test('a Google sign-in is checked with its new token, and works', async () => {
  let { b, checked } = await signedIn(200)
  equal(checked, ['Bearer ya29.new', 'Bearer ya29.new'])
  equal(b.connection.account, 'jeff@example.com')
  equal(!!b.answered, true)
  equal(!!b.refused, false)
})

test('a Google sign-in whose token the check refuses says why', async () => {
  let { b, checked } = await signedIn(401)
  equal(checked.length, 2)
  equal(b.refused?.reason, 'Token revoked.')
  equal(!!b.answered, false)
})
