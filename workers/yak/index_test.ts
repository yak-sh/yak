import { equal, test } from '@yaks/testing'
import * as io from '@yaks/file/io'
import { parse } from 'smol-toml'
import { VERSION } from '@yaks/workerd'
import { methods as answered } from '@yaks/tracker/instrument'
import yak, * as entry from './index.ts'
import {
  CHATS,
  LEXICON,
  OUTLAST,
  PUBLIC_DIRECTORY,
  PURGER,
  REPL,
  WIRE,
} from './facets/kernel-worker.ts'
import {
  BACKUP_METHOD,
  objectHosts,
  RECOVER_METHOD,
  RESTORE_METHOD,
} from '@yaks/directory/object-hosts'
import { Store } from './graph.ts'
import { Wire } from './stream.ts'
import { Builder } from './build.ts'
import { PublicDirectoryStore } from '@yaks/durable-object/public-directory'
import { Purger } from '@yaks/workerd/purge'
import { Outlast } from '@yaks/connector/outlast-object'
import { LexiconStore } from '@yaks/store/lexicons'
import { Listening } from './chat.ts'
import { Repl } from '@yaks/code-mode/repl-object'

// Every method the tracker's wrap gives the class, inherited ones too.
let methods = (C: { prototype: object }) =>
  answered(C.prototype).map(([name]) => name).sort()

test('each deferred object answers its class and host methods', () => {
  equal(
    [
      objectHosts.Store.methods,
      WIRE,
      objectHosts.Builder.methods,
      PUBLIC_DIRECTORY,
      PURGER,
      OUTLAST,
      LEXICON,
      CHATS,
      REPL,
    ]
      .map((m) => [...m].sort()),
    [
      Store,
      Wire,
      Builder,
      PublicDirectoryStore,
      Purger,
      Outlast,
      LexiconStore,
      Listening,
      Repl,
    ].map((C) =>
      C == Store || C == Builder
        ? [
          ...methods(C),
          BACKUP_METHOD,
          RESTORE_METHOD,
          ...C == Store ? [RECOVER_METHOD] : [],
        ].sort()
        : methods(C)
    ),
  )
})

test('private backup and restore refuse before a store or Operator is loaded when disabled', async () => {
  for (let C of [entry.Store, entry.Builder]) {
    let store = new C({}, {}) as Record<
      typeof BACKUP_METHOD | typeof RESTORE_METHOD,
      (ask: unknown) => Promise<Response>
    >
    equal((await store[BACKUP_METHOD]({ op: 'copy' })).status, 403)
    equal((await store[RESTORE_METHOD](new Blob().stream())).status, 403)
  }
  let store = new entry.Store({}, {}) as Record<
    typeof RECOVER_METHOD,
    (ask: unknown) => Promise<Response>
  >
  equal((await store[RECOVER_METHOD]({ op: 'copy' })).status, 403)
})

// The entry as the runtime loads it: its classes, and its default export.
type Toml = {
  durable_objects: { bindings: { class_name: string; script_name?: string }[] }
  exports: Record<string, unknown>
}
let toml = parse(
  io.readTextFileSync(new URL('./wrangler.toml', import.meta.url)),
) as Toml

test('the entry exports every class wrangler.toml binds or exports here', () => {
  let named = [
    ...toml.durable_objects.bindings.filter((b) => !b.script_name)
      .map((b) => b.class_name),
    ...Object.keys(toml.exports).filter((name) => name != 'default'),
  ]
  equal(
    named.filter((name) =>
      typeof (entry as Record<string, unknown>)[name] != 'function'
    ),
    [],
  )
})

test('the entry says its deploy, and hands every other request to the router', async () => {
  let version = await yak.fetch(
    new Request(`https://yaks.app${VERSION}`),
    { CF_VERSION_METADATA: { id: 'v1' } },
  )
  equal(await version.json(), { kernel: 'v1' })
  let door = { fetch: () => Promise.resolve(new Response('platform')) }
  let routed = await yak.fetch(
    new Request('https://yaks.app/login'),
    { SITE: door, APPS: door, ASSETS: door, IDENTITY: door },
  )
  equal(
    [await routed.text(), routed.headers.has('strict-transport-security')],
    ['platform', true],
  )
  let dashboard = await yak.fetch(new Request('https://yaks.app/ada'), {
    APPS: door,
    CF_VERSION_METADATA: { id: 'v1' },
  })
  let timing = dashboard.headers.get('server-timing') ?? ''
  equal(timing.includes('dashboard_version;desc="v1"'), true)
  equal(timing.includes('kernel_entry;dur='), true)
})

test('the script browser service forwards upgrades only for sessions issued to its run', async () => {
  let base = 'https://fake.host/v1/devtools/browser'
  let upgrades: [string, string | null][] = []
  let env = {
    SESSION_SECRET: 'test signing key',
    BROWSER_SESSION: {
      fetch: (req: Request) => {
        if (req.method == 'POST') {
          return Promise.resolve(Response.json({ sessionId: 'provider-id' }))
        }
        upgrades.push([req.url, req.headers.get('upgrade')])
        return Promise.resolve(new Response(null, { status: 204 }))
      },
    },
  }
  let bound = (scope: string) =>
    new entry.ScriptBrowser(
      { props: { scope } },
      env,
    ) as typeof env.BROWSER_SESSION
  let connect = (ref: string) =>
    new Request(`${base}/${ref}`, { headers: { upgrade: 'websocket' } })
  let reply = await bound('one').fetch(new Request(base, { method: 'POST' }))
  let { sessionId } = await reply.json()
  equal((await bound('one').fetch(connect(sessionId))).status, 204)
  equal((await bound('two').fetch(connect(sessionId))).status, 404)
  equal((await bound('one').fetch(connect(sessionId + 'a'))).status, 404)
  equal((await bound('one').fetch(connect('provider-id'))).status, 404)
  equal(upgrades, [[`${base}/provider-id`, 'websocket']])
})
