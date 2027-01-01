import {
  connect,
  CONNECTION,
  credential,
  type Ctx,
  fieldsOf,
  holds,
  keyed,
  keysOf,
  known,
  need,
  USES,
} from './mod.ts'
import { clientSecret, type Registered, registration } from './clients.ts'
import { valuesOf } from './field.ts'
import { permitted } from './mint.ts'
import { type Answer, request } from './requests.ts'
import type { Bundle, Comp, Eid } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { signedSecret } from '@yaks/oauth'
import { line } from '@yaks/query'
import { reveal } from '@yaks/secrets'
import { CallError } from '@yaks/tools/errors'
import { PLATFORM_STORE } from '@yaks/platform/names'

let openai = { integration: 'openai-api', hosts: ['api.openai.com'] }
let imports: Record<string, { integration: string; hosts: string[] }> = {
  OPENAI_API_KEY: openai,
  OPENAI_MODELS_KEY: openai,
  OPENAI_OPERATOR_API_KEY: openai,
  OPENAI_VOICE_KEY: openai,
  ANTHROPIC_API_KEY: { integration: 'anthropic', hosts: ['api.anthropic.com'] },
  GOOGLE_VERTEX_SERVICE_ACCOUNT: { integration: 'google-vertex-ai', hosts: [] },
  DEEPGRAM_API_KEY: { integration: 'deepgram', hosts: [] },
  ELEVENLABS_API_KEY: {
    integration: 'elevenlabs',
    hosts: ['api.elevenlabs.io'],
  },
  RESEND_TOKEN: { integration: 'resend-yaks-app', hosts: ['api.resend.com'] },
  RESEND_PLATFORM_TOKEN: {
    integration: 'resend-bot-yak-sh',
    hosts: ['api.resend.com'],
  },
  TELNYX_API_KEY: { integration: 'telnyx-platform', hosts: ['api.telnyx.com'] },
}

let comp = (row: Bundle, name: string) => (row[name] ?? {}) as Comp

type Source = {
  worker: (binding: string) => string | undefined
  mint?: () => Promise<string>
}

type Imported = {
  binding: string
  connection: Eid
  status: 'connected' | 'imported'
  workerMatches?: boolean
}

let target = async (
  c: Ctx,
  app: Eid,
  owner: Eid,
  binding: string,
  integration: string,
) => {
  let links = await c.graph.read(
    line`.edge.from=${app}&.${USES}.binding=${binding}&*`,
  )
  if (!links.length) {
    let rows = await c.graph.apply(
      await need(c.graph.read, {
        app,
        owner,
        binding,
        integration,
        separate: true,
      }),
    )
    return rows.find((b) => b[CONNECTION])!
  }
  let [link] = links
  let use = comp(link, USES)
  let to = String(comp(link, 'edge').to)
  let [row] = await c.graph.read(line`.entity.eid=${to}&.${CONNECTION}&*`)
  if (
    links.length != 1 || use.each || use.lender || use.lends || use.direct ||
    !row || comp(row, CONNECTION).owner != owner ||
    comp(row, CONNECTION).integration != integration
  ) {
    throw new CallError(
      'binding',
      'Choose the platform’s own provider connection for this binding',
    )
  }
  return row
}

/** Import one provider credential and confirm it through the platform's
 * serving read. The result carries only the binding, connection and status. */
export let importCredential = (
  c: Ctx,
  binding: string,
  source: Source,
): Promise<Imported> => {
  let bindings = Object.keys(imports)
  if (!Object.hasOwn(imports, binding)) {
    throw new CallError(
      'binding',
      `Choose a supported platform provider binding: ${bindings.join(', ')}`,
    )
  }
  if (source.mint && imports[binding] != openai) {
    let minted = bindings.filter((b) => imports[b] == openai)
    throw new CallError(
      'binding',
      `A project issues a key for ${minted.join(', ')} only. ` +
        'To import this binding from its Worker secret, omit project.',
    )
  }
  return c.vault.lock(
    derivedEid(`platform credential import ${binding}`),
    async () => {
      let { integration, hosts } = imports[binding]
      let [app] = await c.graph.read(line`.app.store=${PLATFORM_STORE}&*`)
      if (!app) {
        throw new CallError(
          'platform',
          'The platform app is unavailable',
        )
      }
      let owner = String(comp(app, 'app').space)
      let i = await known(c.graph.read, integration)
      if (
        !i || !keyed(i) || fieldsOf(i).length != 1 ||
        i.hosts.join() != hosts.join() || i.owner && i.owner != owner
      ) {
        throw new CallError(
          'integration',
          `Set up the ${integration} integration for the platform first`,
        )
      }

      let row = await target(c, app.entity.eid, owner, binding, integration)
      let connection = row.entity.eid
      let worker = source.mint ? undefined : source.worker(binding)
      let held = holds(row)
      let serving = async () => (await keysOf(c, app.entity.eid))[binding]
      // A key the service refused is imported again from its source.
      let current = held && !row.refused
        ? await credential(c, connection)
        : undefined
      if (current) {
        if (await serving() != current) {
          throw new CallError(
            'binding',
            'The connected key is not serving this platform binding',
          )
        }
        return {
          binding,
          connection,
          status: 'connected',
          ...(worker && { workerMatches: current == worker }),
        }
      }
      if (row.provisional) {
        throw new CallError(
          'pending',
          'The connection is still saving. Retry the import shortly.',
        )
      }
      let key = source.mint ? await source.mint() : worker
      if (!key) {
        throw new CallError(
          'source',
          'The Worker has no key for this provider binding',
        )
      }
      await connect(c, connection, { key, unheld: !held })
      if (await serving() != key) {
        throw new CallError(
          'pending',
          'The key is not serving from the connection yet. Retry the import shortly.',
        )
      }
      return {
        binding,
        connection,
        status: 'imported',
        ...(worker && { workerMatches: true }),
      }
    },
  )
}

// The OAuth clients given as connections of the platform: each binding, the
// integration its fields were pasted for, the client it is kept as, and how
// those fields make one.
type Fields = Record<string, string>
let pair = (f: Fields): Registered => ({
  id: f.client_id,
  secret: f.client_secret,
})
let clients: Record<
  string,
  { integration: string; client: string; of: (f: Fields) => Registered }
> = {
  GOOGLE_SIGNIN: {
    integration: 'google-signin-client',
    client: 'google-signin',
    of: pair,
  },
  APPLE_SIGNIN: {
    integration: 'apple-signin-client',
    client: 'apple-signin',
    of: (f) => ({
      id: f.services_id,
      key: { id: f.key_id, issuer: f.team_id, pem: f.private_key },
    }),
  },
  INATURALIST_CLIENT: {
    integration: 'inaturalist-client',
    client: 'inaturalist',
    of: pair,
  },
}

/** Keep the OAuth client pasted into the platform's connection for `binding`
 * as the client its sign-ins use (./clients.ts). Run again once a new one is
 * pasted. The result carries names only. */
export let importClient = async (
  c: Ctx,
  binding: string,
): Promise<{ binding: string; connection: Eid; client: string }> => {
  if (!Object.hasOwn(clients, binding)) {
    throw new CallError(
      'binding',
      `Choose an OAuth client binding: ${Object.keys(clients).join(', ')}`,
    )
  }
  let { integration, client, of } = clients[binding]
  let [app] = await c.graph.read(line`.app.store=${PLATFORM_STORE}&*`)
  let [link, ...more] = app
    ? await c.graph.read(
      line`.edge.from=${app.entity.eid}&.${USES}.binding=${binding}&*`,
    )
    : []
  let connection = String(comp(link ?? app ?? {}, 'edge').to)
  let [row] = link && !more.length
    ? await c.graph.read(line`.entity.eid=${connection}&.${CONNECTION}&*`)
    : []
  let i = await known(c.graph.read, integration)
  let owner = app && comp(app, 'app').space
  if (
    !row || !i || i.owner && i.owner != owner ||
    comp(row, CONNECTION).owner != owner ||
    comp(row, CONNECTION).integration != integration
  ) {
    throw new CallError('binding', `The platform has no one ${binding}`)
  }
  let fields = fieldsOf(i)
  let values = holds(row)
    ? valuesOf(
      fields,
      await reveal(c.vault, String(comp(row, 'secret').name), {
        env: () => undefined,
      }),
    )
    : undefined
  if (!values || !fields.every((f) => values[f.name])) {
    throw new CallError('source', `Nobody has pasted ${integration} yet`)
  }
  let made = of(values)
  if (made.key) {
    // A key that can't sign would fail every sign-in, so it is refused here.
    await signedSecret(made.id, made.key, 'check').catch(() => {
      throw new CallError('key', `The private key of ${integration} can't sign`)
    })
  }
  await c.graph.apply([registration(client, made)])
  let kept = await reveal(c.vault, clientSecret(client), {
    env: () => undefined,
  })
  if (kept != JSON.stringify(made)) {
    throw new CallError(
      'pending',
      'The client is still saving. Retry the import shortly.',
    )
  }
  return { binding, connection, client }
}

// The calls the platform admin may send through each binding, and no others:
// what registers an app's identifier, makes its signing files, registers a
// phone a build may be installed on, and sends a build to TestFlight and its
// testers; and what reads a number's settings, where its calls go and its port
// request, and looks up whether a number can move, never what files, confirms,
// edits or buys one.
let APPLE = 'https://api.appstoreconnect.apple.com/v1'
let TELNYX = 'https://api.telnyx.com/v2'
let requests: Record<string, string[]> = {
  APP_STORE_CONNECT: [
    'GET /apps',
    'GET /apps/{id}/buildUploads',
    'GET /apps/{id}/betaGroups',
    'GET /betaGroups/{id}/betaTesters',
    'GET /builds',
    'GET /buildUploads/{id}',
    'GET /buildUploadFiles/{id}',
    'GET /bundleIds',
    'GET /bundleIds/{id}/bundleIdCapabilities',
    'GET /certificates',
    'GET /devices',
    'GET /profiles',
    'GET /users',
    'POST /betaGroups',
    'POST /betaTesters',
    'POST /bundleIds',
    'POST /bundleIdCapabilities',
    'POST /certificates',
    'POST /devices',
    'POST /profiles',
    'POST /buildUploads',
    'POST /buildUploadFiles',
    'PATCH /buildUploadFiles/{id}',
  ].map((call) => call.replace(' ', ` ${APPLE}`)),
  TELNYX_API_KEY: [
    'GET /porting_orders',
    'GET /porting_orders/{id}',
    'GET /porting_orders/{id}/requirements',
    'GET /porting_orders/{id}/comments',
    'POST /portability_checks',
    'GET /phone_numbers',
    'GET /phone_numbers/{id}',
    'GET /phone_numbers/{id}/voice',
    'GET /phone_numbers/{id}/messaging',
    'GET /call_control_applications',
    'GET /outbound_voice_profiles',
  ].map((call) => call.replace(' ', ` ${TELNYX}`)),
}

/** Send one request through the platform's own connection for `binding`, where
 * it is one of the calls the platform makes with it. */
export let platformRequest = async (
  c: Ctx,
  binding: string,
  args: { url: string; method?: string; body?: unknown },
): Promise<Answer> => {
  let calls = Object.hasOwn(requests, binding) ? requests[binding] : undefined
  if (!calls) {
    throw new CallError(
      'binding',
      `Choose a platform binding that takes requests: ${
        Object.keys(requests).join(', ')
      }`,
    )
  }
  let method = (args.method ?? 'GET').toUpperCase()
  if (
    !URL.canParse(args.url) ||
    !permitted(calls, new Request(args.url, { method }))
  ) {
    throw new CallError(
      'access',
      `${binding} takes only these calls: ${calls.join(', ')}`,
    )
  }
  let [app] = await c.graph.read(line`.app.store=${PLATFORM_STORE}&*`)
  let [link, ...more] = app
    ? await c.graph.read(
      line`.edge.from=${app.entity.eid}&.${USES}.binding=${binding}&*`,
    )
    : []
  if (!link || more.length) {
    throw new CallError('binding', `The platform has no one ${binding}`)
  }
  let { value } = await request(c, {
    at: `connection:${comp(link, 'edge').to}`,
    owners: [String(comp(app, 'app').space)],
    name: 'request',
    args: { ...args, method },
  })
  return value
}
