import { d1 } from '../../packages/d1/testing.ts'
import type { D1Like } from '@yaks/d1'
import { identityEid, mint } from '@yaks/graph'
import { PILOT_ID } from '@yaks/browser/managed-pilot'
import { vaultOf } from '@yaks/connections/vault'
import { connect, loginCredential, need } from '@yaks/connections'
import { assertRejects, assertStringIncludes } from '@std/assert'
import { line } from '@yaks/query'
import type { Lease } from '@yaks/browser/managed-wire'
import type { Site } from '@yaks/browser/site'
import type { Env } from './env.ts'
import { call } from './tools.ts'
import { clock, equal, test } from '@yaks/testing'
import { BROWSER_VIEW } from '@yaks/browser/managed-wire'
import { directoryOf, stamp } from './directory.ts'
import {
  browserLogin,
  callBrowser,
  managedDoor,
  migrateBrowserSignIns,
  viewerRef,
} from './managed-browser.ts'
import { ctxOf } from './connections.ts'
import { attachmentBytes } from './build-door.ts'
import { kv } from '../../packages/workerd/testing.ts'
import { platform, signedInAs } from './testing.ts'

let oauth = kv()
let started: { lease: Lease; site: Site }[] = []
let { env } = platform('managed browser probe', {
  OAUTH_KV: oauth,
  VAULT: d1() as unknown as D1Like,
  VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
  MANAGED_BROWSER: {
    getByName: () =>
      ({
        start: (lease: Lease, site: Site) => {
          started.push({ lease, site })
          return Promise.resolve({
            value: { mode: 'agent', restored: false },
            refusal: null,
          })
        },
      }) as unknown as ReturnType<
        NonNullable<Env['MANAGED_BROWSER']>['getByName']
      >,
  },
})
let dir = directoryOf(env.STORE)
let owner = mint()
let member = mint()
let ashcombe = 'f9e359e0-37cc-4f80-bcc8-0973f06765fb'
let space = await dir.mint(owner, 'checks', 'Checks', {
  'x-yak-person': owner,
  'x-yak-role': 'owner',
})
await stamp(env, {
  entities: [
    { entity: { eid: member }, person: {} },
    {
      entity: { eid: mint() },
      member: { person: member, space, role: 'viewer' },
    },
    ...[[ashcombe, 'ashcombe']].flatMap(
      ([eid, slug]) => [
        { entity: { eid }, space: { slug, store: slug } },
        {
          entity: { eid: mint() },
          member: { person: owner, space: eid, role: 'owner' },
        },
      ],
    ),
  ],
})
let memberCookie = await signedInAs(env, member)

test('a browser start uses a fresh object stub and the same run after a deploy reset', async () => {
  let time = clock()
  let reset = Promise.withResolvers<void>()
  let ids: string[] = []
  let stubs = 0
  let env = {
    CLOCK: time,
    MANAGED_BROWSER: {
      getByName: () => {
        let attempt = ++stubs
        return {
          start: (lease: Lease) => {
            ids.push(lease.id)
            if (attempt == 1) {
              reset.resolve()
              throw Object.assign(
                new Error('Durable Object reset because its code was updated.'),
                { remote: true, retryable: true },
              )
            }
            return Promise.resolve({
              value: { mode: 'agent', restored: false },
            })
          },
        }
      },
    },
  } as unknown as Env
  let lease = { id: mint() } as Lease
  let answer = callBrowser(
    env,
    mint(),
    (browser) => browser.start(lease, {} as Site, false),
  )
  await reset.promise
  await time.advance(100)
  equal((await answer).value, { mode: 'agent', restored: false })
  equal(ids, [lease.id, lease.id])
})

test('a transport reset after a browser action leaves its input sent once', async () => {
  let error = Object.assign(new Error('Network connection lost.'), {
    retryable: true,
  })
  let attempts = 0
  let env = {
    MANAGED_BROWSER: { getByName: () => ({}) },
  } as unknown as Env
  let send = () => {
    attempts++
    return Promise.reject(error)
  }
  await assertRejects(
    () => callBrowser(env, mint(), send, false),
    Error,
    error.message,
  )
  equal(attempts, 1)
})

let oauthAgent = async (person: string, id: string) => {
  await oauth.put(
    `grant:${person}:${id}`,
    JSON.stringify({
      id,
      clientId: 'fixture-connector',
      createdAt: Math.floor(Date.now() / 1000),
    }),
  )
  return 'oauth:' + id
}

test('a legacy browser sign-in moves into an ordinary connection and keeps its reference', async () => {
  let eid = identityEid('browser_login', [member, space, PILOT_ID])
  let revision = mint()
  let fields = { username: 'test-user', password: 'fixture password' }
  let agent = await oauthAgent(member, 'legacy-oauth-grant')
  await vaultOf(env).seal(revision, {
    handle: revision,
    value: JSON.stringify(fields),
  })
  await stamp(env, {
    entities: [{
      entity: { eid },
      browser_login: {
        person: member,
        space,
        site: PILOT_ID,
        agent,
        revision,
        remember: true,
      },
    }],
  })
  let who = { person: member, space, agent }
  await migrateBrowserSignIns(env, space)
  let login = (await browserLogin(env, eid, who))!
  equal(await loginCredential(ctxOf(env), login.row), fields)
  equal(await dir.read(line`.browser_login.space=${space}`), [])
  equal(await vaultOf(env).read(revision), undefined)
  equal(
    (await browserLogin(env, eid, who))?.row.entity.eid,
    login.row.entity.eid,
  )
  await migrateBrowserSignIns(env, space)
  equal(await loginCredential(ctxOf(env), login.row), fields)
})

test('the Operator and member agents can start a browser with the space’s stored sign-in', async () => {
  let ctx = ctxOf(env)
  let [row] = await ctx.graph.apply(
    await need(ctx.graph.read, {
      owner: ashcombe,
      integration: 'arkivdigital',
      hosts: ['app.arkivdigital.se'],
      fields: [
        { name: 'username', label: 'Username', shown: true },
        { name: 'password', label: 'Password' },
      ],
    }),
  )
  let eid = row.entity.eid
  let id = 'arkivdigital-agent-grant'
  await oauthAgent(member, id)
  let operator = {
    env,
    dir,
    person: owner,
    call: mint(),
    who: {
      person: owner,
      via: 'session' as const,
      actor: ashcombe,
      agent: 'operator',
    },
  }
  let args = { space: 'ashcombe' }
  let denied = await assertRejects(
    () => call(operator, 'browser_start', { ...args, connection: eid }),
    Error,
  )
  assertStringIncludes(
    denied.message,
    `/manage/ashcombe/connections?detail=${eid}`,
  )
  assertStringIncludes(denied.message, 'save the sign-in details')

  let fields = { username: 'test@example.test', password: 'fixture password' }
  await connect(ctx, eid, { fields })
  await stamp(env, {
    entities: [{
      entity: { eid },
      browser_login: {
        person: owner,
        space: ashcombe,
        site: 'arkivdigital',
        agent: 'oauth:old',
        revision: mint(),
        remember: false,
      },
    }],
  })
  let memberAgent = {
    env,
    dir,
    person: member,
    call: mint(),
    who: { person: member, via: 'oauth' as const, grant: id, agent: 'ChatGPT' },
  }
  await assertRejects(() =>
    call(memberAgent, 'browser_start', { ...args, connection: eid })
  )
  await stamp(env, {
    entities: [{
      entity: { eid: mint() },
      member: { person: member, space: ashcombe, role: 'viewer' },
    }],
  })
  for (let caller of [memberAgent, operator]) {
    equal((await call(caller, 'browser_connections', args)).value, {
      connection: eid,
      site: 'arkivdigital',
      connections: [{ connection: eid, site: 'arkivdigital' }],
    })
    await call(caller, 'browser_start', { ...args, connection: eid })
  }
  let run = mint()
  let deniedBrowser = {
    ...operator,
    env: {
      ...env,
      MANAGED_BROWSER: {
        getByName: () => ({
          start: () =>
            Promise.resolve({
              value: null,
              refusal: 'The website refused the saved sign-in.',
              next: 'connection',
            }),
          act: () =>
            Promise.resolve({
              value: null,
              refusal: 'Waiting for verification.',
              next: 'verify',
            }),
        }),
      } as unknown as Env['MANAGED_BROWSER'],
    },
  }
  let retry = await assertRejects(
    () => call(deniedBrowser, 'browser_start', { ...args, connection: eid }),
    Error,
  )
  assertStringIncludes(
    retry.message,
    `/manage/ashcombe/connections?detail=${eid}`,
  )
  assertStringIncludes(
    retry.message,
    `browser_start(space: "ashcombe", connection: "${eid}")`,
  )
  let verify = await assertRejects(
    () =>
      call(deniedBrowser, 'browser_act', {
        ...args,
        connection: eid,
        run,
        action: { kind: 'observe' },
      }),
    Error,
  )
  assertStringIncludes(verify.message, 'select Take over')
  assertStringIncludes(verify.message, 'select Hand back')
  assertStringIncludes(
    verify.message,
    `browser_act(space: "ashcombe", run: "${run}", connection: "${eid}", action: {"kind":"status"})`,
  )
  equal(await dir.read(line`.browser_login.space=${ashcombe}`), [])
  for (let { lease, site } of started) {
    equal([lease.connection, site.origin], [eid, 'https://app.arkivdigital.se'])
    let login = (await browserLogin(env, lease.connection, lease))!
    equal(await loginCredential(ctx, login.row), fields)
  }
  equal(started.map(({ lease }) => lease.person), [member, owner])
})

test('an owner enrolls any website’s sign-in as data, and the browser signs in there', async () => {
  let ctx = ctxOf(env)
  let [row] = await ctx.graph.apply(
    await need(ctx.graph.read, {
      owner: ashcombe,
      integration: 'shop-orders',
      hosts: ['www.shop.example'],
      fields: [
        { name: 'username', label: 'Username', shown: true },
        { name: 'password', label: 'Password' },
      ],
    }),
  )
  let eid = row.entity.eid
  await connect(ctx, eid, {
    fields: { username: 'shopper@example.test', password: 'fixture password' },
  })
  let operator = {
    env,
    dir,
    person: owner,
    call: mint(),
    who: {
      person: owner,
      via: 'session' as const,
      actor: ashcombe,
      agent: 'operator',
    },
  }
  let browser = {
    origin: 'https://www.shop.example',
    pages: ['/orders', '/orders/*'],
    login: {
      path: '/signin',
      form: 'form#signin',
      submit: '/signin',
      username: '#email',
      password: '#password',
      button: 'button[type=submit]',
    },
    challenge: { path: '/verify', submit: '/verify', field: '#code' },
    signedIn: { path: '/orders', marker: 'main.orders', cookies: ['*'] },
  }
  let set = (browser: unknown) =>
    call(operator, 'integration_set', {
      space: 'ashcombe',
      integration: 'shop-orders',
      browser,
    })
  let elsewhere = await assertRejects(
    () => set({ ...browser, origin: 'https://evil.example' }),
    Error,
  )
  assertStringIncludes(elsewhere.message, 'evil.example is not among')
  let malformed = await assertRejects(
    () => set({ ...browser, pages: 'orders' }),
    Error,
  )
  assertStringIncludes(malformed.message, 'pages is a list')
  assertStringIncludes((await set(browser)).text, 'signs in at')
  let args = { space: 'ashcombe' }
  let listed = await call(operator, 'browser_connections', args)
  equal(
    (listed.value!.connections as { connection: string; site: string }[]).find((
      c,
    ) => c.site == 'shop-orders'),
    { connection: eid, site: 'shop-orders' },
  )
  started.length = 0
  await call(operator, 'browser_start', { ...args, connection: eid })
  equal(started.map(({ site }) => site), [browser])
  let pdf = new TextEncoder().encode('%PDF-1.7 receipt')
  let downloading = {
    ...operator,
    env: {
      ...env,
      MANAGED_BROWSER: {
        getByName: () => ({
          act: () =>
            Promise.resolve({
              value: {
                mode: 'agent',
                text: 'Order 7',
                file: {
                  name: 'receipt-7.pdf',
                  type: 'application/pdf',
                  base64: btoa(String.fromCharCode(...pdf)),
                },
              },
              refusal: null,
            }),
        }),
      } as unknown as Env['MANAGED_BROWSER'],
    },
  }
  let got = await call(downloading, 'browser_act', {
    ...args,
    connection: eid,
    run: mint(),
    action: { kind: 'download', target: 4 },
  })
  let file = got.value!.file as { attachment: string; name: string }
  assertStringIncludes(got.text, `attachment ${file.attachment}`)
  equal(file.name, 'receipt-7.pdf')
  let at = (await dir.at(ashcombe))!
  let read = (person: string) =>
    attachmentBytes(env, at, file.attachment, { person, role: 'owner' })
  equal(await read(owner), pdf)
  let foreign = await assertRejects(() => read(member), Error)
  assertStringIncludes(foreign.message, 'keeps no attachment')
  await set({ origin: browser.origin, pages: browser.pages })
  let unsigned = await call(operator, 'browser_start', {
    ...args,
    connection: eid,
  })
  assertStringIncludes(unsigned.text, 'opened without signing in')
  await set({})
  let missing = await assertRejects(
    () => call(operator, 'browser_start', { ...args, connection: eid }),
    Error,
  )
  assertStringIncludes(missing.message, 'nobody needs to enter')
  assertStringIncludes(missing.message, 'integration_set')
  // Another space's integration is not this one's to enroll.
  let fields = [{ name: 'username', label: 'Username' }, {
    name: 'password',
    label: 'Password',
  }]
  await ctx.graph.apply(
    await need(ctx.graph.read, {
      owner: space,
      integration: 'phone-service',
      hosts: ['phone.example'],
      fields,
    }),
  )
  let [theirs] = await ctx.graph.apply(
    await need(ctx.graph.read, {
      owner: ashcombe,
      integration: 'phone-service',
    }),
  )
  await connect(ctx, theirs.entity.eid, {
    fields: { username: 'caller', password: 'fixture password' },
  })
  let waiting = await call(operator, 'browser_connections', args)
  equal(waiting.value!.unenrolled, [
    { connection: eid, integration: 'shop-orders' },
  ])
})

test('a different member cannot open the owner’s browser viewer', async () => {
  let ref = await viewerRef(env, {
    id: mint(),
    connection: mint(),
    call: mint(),
    conversation: mint(),
    person: owner,
    space,
  })
  let reply = await managedDoor(
    new Request(
      'https://yaks.app' + BROWSER_VIEW + '?ref=' + encodeURIComponent(ref),
      {
        headers: {
          cookie: memberCookie,
          origin: 'https://yaks.app',
          upgrade: 'websocket',
        },
      },
    ),
    env,
  )
  equal(reply.status, 404)
})

test('an extension run signs in to nothing and needs the space’s browser machine', async () => {
  let operator = {
    env,
    dir,
    person: owner,
    call: mint(),
    who: {
      person: owner,
      via: 'session' as const,
      actor: ashcombe,
      agent: 'operator',
    },
  }
  let refused = await assertRejects(
    () =>
      call(operator, 'browser_start', {
        space: 'ashcombe',
        extension: 'https://checks.test/extension.zip',
      }),
    Error,
  )
  assertStringIncludes(refused.message, 'needs a browser machine')
})
