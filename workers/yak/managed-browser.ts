import {
  BROWSER_INCREMENT,
  BROWSER_RECEIPT_WAIT,
  managedBrowser,
  managedBrowserDollars,
} from '@yaks/platform/managed-browser'
import {
  BROWSER_VIEW,
  type Lease,
  MANAGED_BROWSER,
} from '@yaks/platform/managed-browser-wire'
import {
  browserPilot,
  PILOT_ID,
  pilotIn,
  type PilotProof,
  pilotSite,
} from '@yaks/platform/managed-browser-pilot'
import { browserSite } from '@yaks/platform/managed-browser-sites'
import {
  fieldsOf,
  integrationEid,
  known,
  loginCredential,
} from '@yaks/connections'
import { loginFields, pasted } from '@yaks/connections/form'
import { secretEid } from '@yaks/secrets'
import type { Upgrade } from '@yaks/api'
import { BrowserActionError } from '@yaks/browser'
import type { Checkpoint } from '@yaks/browser/cloudflare'
import type { Credential, SignInState } from '@yaks/browser/site'
import { system } from '@yaks/fp'
import { type Bundle, type Comp, identityEid, mint, token } from '@yaks/graph'
import { sha256 } from '@yaks/graph/sha256'
import { line } from '@yaks/query'
import { agentCalled } from '@yaks/platform/agents'
import { apex } from '@yaks/platform/host'
import { ModelError } from '@yaks/model'
import { caught } from './defects.ts'
import { copyOf } from './directory-copy.ts'
import { directory, fetch as dirFetch, type Space, stamp } from './directory.ts'
import { bound, type Env } from './env.ts'
import { held as oauthHeld } from './grant-rows.ts'
import { ledger } from './grants.ts'
import { opened, seal } from './lib/token.ts'
import { meta } from './meta.ts'
import { reservation, reserved, settled } from './model-spend.ts'
import { sessionAt, sessionReading } from './session.ts'
import { activityViewer } from './stream.ts'
import { vaulted, vaultOf } from './vault.ts'
import { comp, ctxOf } from './connections.ts'

export type Login = {
  person: string
  space: string
  agent: string
  site: string
  revision: string
  remember: boolean
}

export let browserNow = (env: Env) => (env.CLOCK ?? system).now()
let dirOf = (env: Env) =>
  directory(bound(env.DIRECTORY, dirFetch, env), {
    copy: copyOf(env),
    time: env.CLOCK,
  })

let oldConnectionId = (person: string, space: string) =>
  identityEid('browser_login', [person, space, PILOT_ID])
let pilotSecret = (person: string, space: string) =>
  `connection:${oldConnectionId(person, space)}`
let connectionId = (person: string, space: string) =>
  secretEid(pilotSecret(person, space))
let savedId = (revision: string) => identityEid('browser_sign_in', [revision])
let checkpointId = (run: string) => identityEid('browser_checkpoint', [run])
let incrementId = (run: string, number: number | undefined) =>
  number == null ? run : identityEid('browser_spend', [run, String(number)])
let pilotId = (username: string) => identityEid('browser_pilot', [username])
export let browserId = (s: unknown): s is string =>
  typeof s == 'string' &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(s)

export let browserLogin = async (env: Env, connection: string) =>
  (await meta(env).query(
    line`.entity.eid=${connection}&.browser_login&?connection&?secret&?provisional&?failed`,
    {
      live: true,
    },
  ))[0]

export let pilotLogin = async (env: Env, person: string, space: string) =>
  await browserLogin(env, connectionId(person, space)) ??
    await browserLogin(env, oldConnectionId(person, space))

let fromVault = async <T>(env: Env, id: string) => {
  let value = (await vaultOf(env).read(id))?.value
  return value ? JSON.parse(value) as T : undefined
}

let keep = (env: Env, id: string, name: string, data: unknown) =>
  vaultOf(env).seal(id, { handle: id, name, value: JSON.stringify(data) })

let seatFor = async (env: Env, person: string, ref: string) =>
  (await dirOf(env).seats(person)).find(({ space }) =>
    !space.trashed && (space.eid == ref || space.slug == ref)
  )

let spaceFor = async (env: Env, person: string, ref: string) =>
  (await seatFor(env, person, ref))?.space

let agentStands = async (env: Env, person: string, agent: string) => {
  let [via, id, extra] = agent.split(':')
  if (!id || extra) return false
  let dir = dirOf(env)
  if (via == 'oauth') return !!await oauthHeld(dir, id, person)
  return via == 'grant' && !!await ledger(env.OAUTH_KV, dir)?.stands(person, id)
}

let matches = (row: Login | undefined, lease: Lease) =>
  row?.person == lease.person && row.space == lease.space &&
  row.agent == lease.agent && row.revision == lease.revision

export let loginReady = (row: Bundle, grant: Login): boolean => {
  if (row.entity.eid == oldConnectionId(grant.person, grant.space)) {
    return grant.site == PILOT_ID
  }
  let c = comp(row, 'connection')
  return !row.provisional && !row.failed && c.status == 'connected' &&
    c.integration == grant.site &&
    (c.owner == grant.person || c.owner == grant.space) &&
    !!comp(row, 'secret').name
}

export let browserLogins = async (
  env: Env,
  who: Pick<Lease, 'space' | 'person' | 'agent'>,
) =>
  (await meta(env).query(
    line`.browser_login.space=${who.space}&.browser_login.person=${who.person}&.browser_login.agent=${who.agent}&?connection&?secret&?provisional&?failed`,
    { live: true },
  ))
    .filter((row) =>
      loginReady(row, row.browser_login as Login) &&
      !!browserSite((row.browser_login as Login).site, apex(env))
    )

let authorized = async (env: Env, lease: Lease) => {
  let [row, seat, agent] = await Promise.all([
    browserLogin(env, lease.connection),
    seatFor(env, lease.person, lease.space),
    agentStands(env, lease.person, lease.agent),
  ])
  let grant = row?.browser_login as Login | undefined
  return seat && pilotIn(seat.space) && agent && row && grant &&
      (comp(row, 'connection').owner != lease.space || seat.role == 'owner') &&
      matches(grant, lease) && loginReady(row, grant)
    ? row
    : undefined
}

type State = Parameters<typeof managedBrowser>[0]['storage'] extends
  infer Storage ? { storage: Storage; waitUntil(work: Promise<unknown>): void }
  : never

let answered = async <T>(work: Promise<T>) => {
  try {
    return { value: await work, refusal: null }
  } catch (error) {
    if (error instanceof BrowserActionError) {
      return { value: null, refusal: error.message }
    }
    throw error
  }
}

export let browserObject = (
  state: State,
  env: Env,
  upgrade: Upgrade<string | Uint8Array>,
) => {
  let report = caught
  let clock = env.CLOCK ?? system
  let browser = managedBrowser({
    time: clock,
    hold: (work) => state.waitUntil(work),
    storage: state.storage,
    report: (lease, stage) => {
      report(new Error(`Managed browser failed while ${stage}`), {
        request: 'managed browser',
        space: lease.space,
        run: lease.id,
      })
    },
    allows: async (lease) => !!await authorized(env, lease),
    credential: async (lease) => {
      let row = await authorized(env, lease)
      if (row?.connection) return await loginCredential(ctxOf(env), row)
      if (row) return await fromVault<Credential>(env, lease.revision)
    },
    remembered: async (lease) => {
      let key = savedId(lease.revision)
      let saved = await fromVault<{ until: number } & SignInState>(
        env,
        key,
      )
      if (saved && saved.until > browserNow(env)) {
        let { until: _, ...state } = saved
        return state
      }
      if (saved) await vaultOf(env).erase([key])
    },
    remember: (lease, state) =>
      vaultOf(env).lock(savedId(lease.revision), async () => {
        let row = (await browserLogin(env, lease.connection))?.browser_login as
          | Login
          | undefined
        if (!row?.remember || !matches(row, lease)) return
        let until = Math.min(
          browserNow(env) + 7 * 24 * 60 * 60_000,
          ...state.cookies.filter((cookie) => cookie.expires > 0).map((
            cookie,
          ) => cookie.expires * 1000),
        )
        if (until > browserNow(env)) {
          await keep(env, savedId(lease.revision), 'Managed browser sign-in', {
            until,
            ...state,
          })
          return until
        }
      }),
    forget: (revision) =>
      vaultOf(env).lock(
        savedId(revision),
        () => vaultOf(env).erase([savedId(revision)]),
      ),
    checkpoint: (lease) => fromVault<Checkpoint>(env, checkpointId(lease.id)),
    saveCheckpoint: async (lease, checkpoint) => {
      await keep(
        env,
        checkpointId(lease.id),
        'Active browser checkpoint',
        checkpoint,
      )
    },
    reserve: async (lease, increment, until) => {
      let space = await spaceFor(env, lease.person, lease.space)
      if (!space) {
        throw new BrowserActionError(
          'Space access ended. Ask the space owner for access before starting another browser.',
        )
      }
      let dollars = managedBrowserDollars(
        BROWSER_INCREMENT,
        BROWSER_INCREMENT,
        350,
      )
      let id = incrementId(lease.id, increment)
      try {
        await reserved(env, space, () => ({ dollars }), id, {
          source: 'browser',
          person: lease.person,
          now: new Date(browserNow(env)),
          until: new Date(until + BROWSER_RECEIPT_WAIT),
          likely: dollars,
        })
      } catch (error) {
        if (error instanceof ModelError) {
          if (
            ['limit', 'submitted'].includes(error.code) &&
            await reservation(env, id)
          ) return
          if (error.code == 'limit') {
            throw new BrowserActionError(
              `Browser budget reached. ${error.message}`,
            )
          }
        }
        throw error
      }
    },
    settle: (lease, increment, dollars) =>
      settled(env, incrementId(lease.id, increment), dollars),
    finish: async (lease, usage) => {
      await vaultOf(env).erase([checkpointId(lease.id)])
      state.waitUntil(
        activityViewer(env, lease.person, lease.call).catch((error) =>
          caught(error, {
            request: 'detach managed browser viewer',
            space: lease.space,
          })
        ),
      )
      await stamp(env, {
        entities: [{
          entity: { eid: lease.id },
          browser_run: {
            person: lease.person,
            space: lease.space,
            agent: lease.agent,
            site: lease.integration ?? PILOT_ID,
            outcome: usage.outcome,
            browser_ms: usage.browserMs,
            relay_ms: usage.relayMs,
            requests: usage.requests,
            received: usage.received,
            frames: usage.frames,
            bytes: usage.bytes,
            dollars: usage.dollars,
          },
        }],
      })
    },
    open: async (site, options) =>
      await (await import('@yaks/browser/cloudflare')).cloudflareBrowser(
        env.MANAGED_BROWSER_RENDER!,
        site,
        {
          ...options,
          time: clock,
          hold: (work) => state.waitUntil(work),
          report: (stage) =>
            report(new Error(`Managed browser: ${stage}`), {
              request: 'managed browser',
            }),
        },
      ),
    release: async (remote) => {
      await env.MANAGED_BROWSER_RENDER!.closeSession(remote)
    },
    viewer: () => {
      let out = upgrade(
        new Request('https://browser.invalid/', {
          headers: { upgrade: 'websocket' },
        }),
      )
      return { socket: out.socket, answer: out.response }
    },
  })
  return {
    start: (...args: Parameters<typeof browser.start>) =>
      answered(browser.start(...args)),
    act: (...args: Parameters<typeof browser.act>) =>
      answered(browser.act(...args)),
    fetch: async (req: Request) => {
      let id = req.headers.get('x-yak-run')!
      let person = req.headers.get('x-yak-person')!
      let space = req.headers.get('x-yak-space')!
      let result = await answered(browser.watch({ person, space }, id))
      return result.value ?? new Response(null, { status: 404 })
    },
    revoke: browser.revoke,
    consumeCode: (username: string, code: string) => {
      let key = pilotId(username)
      return vaultOf(env).lock(key, async () => {
        let proof = await fromVault<PilotProof>(env, key)
        if (
          !proof || proof.until <= browserNow(env) ||
          sha256(code) != proof.codeHash
        ) return false
        await vaultOf(env).erase([key])
        return true
      })
    },
    forget: browser.forget,
    alarm: browser.alarm,
  }
}

export let browserAt = (env: Env, id: string) =>
  env.MANAGED_BROWSER!.getByName(id)

type ViewerReference =
  & Pick<
    Lease,
    'id' | 'connection' | 'person' | 'space' | 'conversation' | 'call'
  >
  & { until?: number }

export let viewerRef = (env: Env, lease: ViewerReference): Promise<string> => {
  let { id, connection, person, space, until, conversation, call } = lease
  return seal('managed-browser', {
    id,
    connection,
    person,
    space,
    until,
    conversation,
    call,
  }, env.SESSION_SECRET!)
}

let no = (status: number, error: string) =>
  Response.json({ error }, { status, headers: { 'cache-control': 'no-store' } })

let view = async (req: Request, env: Env) => {
  let expected = `https://${apex(env)}`
  if (
    req.headers.get('origin') != expected ||
    req.headers.get('upgrade')?.toLowerCase() != 'websocket'
  ) {
    return no(404, 'Browser run unavailable.')
  }
  let ref = new URL(req.url).searchParams.get('ref') ?? ''
  if (!ref || ref.length > 2_048) return no(404, 'Browser run unavailable.')
  let claim = await opened<ViewerReference>(
    'managed-browser',
    ref,
    env.SESSION_SECRET!,
  )
  if (!claim || (claim.until != null && claim.until <= browserNow(env))) {
    return no(404, 'Browser run unavailable.')
  }
  let person = await sessionAt(req, env, claim.space)
  if (
    person?.person != claim.person ||
    !await spaceFor(env, claim.person, claim.space)
  ) {
    return no(404, 'Browser run unavailable.')
  }
  try {
    return await browserAt(env, claim.connection).fetch(
      new Request('https://browser.invalid/', {
        headers: {
          upgrade: 'websocket',
          'x-yak-run': claim.id,
          'x-yak-person': claim.person,
          'x-yak-space': claim.space,
        },
      }),
    )
  } catch (error) {
    if (error instanceof BrowserActionError) {
      return no(404, 'Browser run unavailable.')
    }
    throw error
  }
}

let input = async (req: Request) => {
  let length = Number(req.headers.get('content-length'))
  if (length <= 0 || length > 8_192) return
  try {
    return await req.json() as Record<string, unknown>
  } catch {
    return
  }
}

let wasRevision = (row: Bundle | undefined) => ({
  browser_login: {
    revision: token((row?.browser_login as Comp | undefined)?.revision ?? null),
  },
})

let pilotFields = [
  { name: 'username', label: 'Username', shown: true },
  { name: 'password', label: 'Password' },
]

let ownLogin = async (
  req: Request,
  env: Env,
  space: Space,
  person: string,
  ref: string | null,
) => {
  if (ref && !browserId(ref)) return no(404, 'Browser connection unavailable.')
  let c = ctxOf(env)
  let id = ref ?? connectionId(person, space.eid)
  let existing = ref
    ? await browserLogin(env, id)
    : await pilotLogin(env, person, space.eid)
  let had = existing?.browser_login as Login | undefined
  let grantId = existing?.entity.eid ?? id
  let site = PILOT_ID
  let needed = false
  if (ref) {
    let [row] = await c.graph.read(
      line`.entity.eid=${ref}&.connection&?secret&?provisional&?failed`,
    )
    let connection = comp(row, 'connection')
    site = String(connection.integration ?? '')
    let profile = browserSite(site, apex(env))
    let integration = profile && await known(c.graph.read, site)
    let owner = connection.owner == space.eid &&
      (await dirOf(env).seats(person, 'owner')).some((seat) =>
        seat.space.eid == space.eid
      )
    if (
      !row || !owner || !profile || site == PILOT_ID ||
      !integration?.hosts.includes(new URL(profile.origin).hostname) ||
      !loginFields(fieldsOf(integration)) ||
      (had && (had.person != person || had.space != space.eid))
    ) return no(404, 'Browser connection unavailable.')
    needed = connection.status != 'connected' || !!row.provisional ||
      !!row.failed
  }
  if (req.method == 'GET') {
    let dir = dirOf(env)
    let book = ledger(env.OAUTH_KV, dir)
    let [grants, listed] = await Promise.all([
      env.OAUTH_KV
        ? import('./identity.ts').then(({ oauthGrants }) =>
          oauthGrants(env, person, dir)
        )
        : { items: [] },
      book?.ids(person),
    ])
    let cli = await Promise.all(
      (listed ?? []).map((id) => book!.held(person, id)),
    )
    let agents = [
      ...grants.items.map((g) => ({
        id: 'oauth:' + g.id,
        label: agentCalled(
          g.redirectUri,
          typeof g.metadata?.client == 'string' ? g.metadata.client : undefined,
        ).name ?? 'Connected agent',
      })),
      ...cli.flatMap((g) =>
        g && g.exp * 1000 > browserNow(env)
          ? [{ id: 'grant:' + g.id, label: 'yak · ' + g.id }]
          : []
      ),
    ]
    return Response.json({
      agents,
      ...needed ? { needed: true } : {},
      ...had ? { id: grantId, agent: had.agent, remember: had.remember } : {},
    }, { headers: { 'cache-control': 'no-store' } })
  }
  if (req.method != 'POST') return no(405, 'Use GET or POST.')
  let body = await input(req)
  if (!body) return no(400, 'Enter the connection details.')
  if (body.op == 'forget' && had) {
    await stamp(env, {
      entities: [{
        entity: { eid: grantId },
        $was: wasRevision(existing),
        browser_login: { remember: false },
      }],
    }, { actor: { by: person } })
    await browserAt(env, grantId).forget(had.revision)
    return new Response(null, { status: 204 })
  }
  if (body.op == 'revoke' && had) {
    await stamp(env, {
      entities: [{
        entity: { eid: grantId },
        $was: wasRevision(existing),
        browser_login: null,
        ...!ref && existing?.connection
          ? { secret: null, connection: { status: 'needed' } }
          : {},
      }],
    }, { actor: { by: person } })
    await browserAt(env, grantId).revoke(had.revision)
    if (!existing?.connection) await vaultOf(env).erase([had.revision])
    return new Response(null, { status: 204 })
  }
  let { username, password, remember, agent } = body
  if (
    body.op != 'save' || needed ||
    (!ref && (typeof username != 'string' || !username ||
      username.length > 256 ||
      typeof password != 'string' || !password || password.length > 512)) ||
    typeof agent != 'string' || agent.length > 256 ||
    !await agentStands(env, person, agent)
  ) {
    return no(
      400,
      ref
        ? 'Save the sign-in details and choose a connected agent.'
        : 'Choose a connected agent and enter the pilot username and password.',
    )
  }
  let revision = mint()
  let grant: Bundle = {
    entity: { eid: id },
    $was: wasRevision(grantId == id ? existing : undefined),
    browser_login: {
      person,
      space: space.eid,
      agent,
      revision,
      site,
      remember: remember === true,
    },
  }
  let entities = [grant]
  if (ref) {
    grant.$was!.connection = {
      status: token('connected'),
      owner: token(space.eid),
      integration: token(site),
    }
  } else {
    let row = {
      entity: { eid: id },
      secret: { name: pilotSecret(person, space.eid) },
    }
    Object.assign(
      grant,
      pasted(row, PILOT_ID, pilotFields, {
        fields: { username: String(username), password: String(password) },
      }),
      {
        connection: {
          integration: PILOT_ID,
          owner: person,
          status: 'connected',
        },
      },
    )
    if (!await known(c.graph.read, PILOT_ID)) {
      entities.push({
        entity: { eid: integrationEid(PILOT_ID) },
        integration: {
          name: PILOT_ID,
          title: 'Browser pilot',
          hosts: [`checks.${apex(env)}`],
          fields: pilotFields,
        },
      })
    }
    if (grantId != id) {
      entities.push({
        entity: { eid: grantId },
        $was: wasRevision(existing),
        browser_login: null,
      })
    }
  }
  let written = await stamp(env, { entities }, { actor: { by: person } })
  if (written.some((row) => row.entity.eid == id && row.failed)) {
    return no(503, 'The sign-in details could not be saved.')
  }
  if (had) {
    await browserAt(env, grantId).revoke(had.revision)
    if (!existing?.connection) await vaultOf(env).erase([had.revision])
  }
  return Response.json({ id }, { headers: { 'cache-control': 'no-store' } })
}

export let managedDoor = async (req: Request, env: Env): Promise<Response> => {
  if (!env.MANAGED_BROWSER || !env.SESSION_SECRET || !vaulted(env)) {
    return no(404, 'Managed browser unavailable.')
  }
  let url = new URL(req.url)
  if (url.pathname == BROWSER_VIEW) return await view(req, env)
  if (
    req.method == 'POST' && req.headers.get('origin') != `https://${apex(env)}`
  ) {
    return no(403, 'Open the Connections page to manage a browser sign-in.')
  }
  let slug = url.searchParams.get('space') ?? ''
  let person = await sessionReading(req, env)
  let space = person && await spaceFor(env, person.person, slug)
  if (
    !person || !space || (person.space && person.space != space.eid) ||
    !pilotIn(space)
  ) {
    return no(404, 'Managed browser unavailable.')
  }
  if (url.pathname == MANAGED_BROWSER) {
    return await ownLogin(
      req,
      env,
      space,
      person.person,
      url.searchParams.get('connection'),
    )
  }
  if (
    url.pathname == MANAGED_BROWSER + '/pilot' && req.method == 'POST' &&
    (await dirOf(env).seats(person.person, 'owner')).some((seat) =>
      seat.space.eid == space.eid
    )
  ) {
    let proof = await input(req)
    if (proof?.op == 'remove' && browserId(proof.username)) {
      await vaultOf(env).erase([pilotId(proof.username)])
      return new Response(null, { status: 204 })
    }
    if (
      !proof || !browserId(proof.username) ||
      typeof proof.passwordHash != 'string' ||
      !/^[a-f0-9]{64}$/.test(proof.passwordHash) ||
      typeof proof.codeHash != 'string' ||
      !/^[a-f0-9]{64}$/.test(proof.codeHash)
    ) {
      return no(
        400,
        'Provide a disposable username and hashes for its password and code.',
      )
    }
    await keep(
      env,
      pilotId(proof.username),
      'Browser pilot account',
      {
        username: proof.username,
        passwordHash: proof.passwordHash,
        codeHash: proof.codeHash,
        until: browserNow(env) + 30 * 60_000,
      } satisfies PilotProof,
    )
    return new Response(null, { status: 201 })
  }
  return no(404, 'Managed browser unavailable.')
}

export let pilotDoor = (req: Request, env: Env): Promise<Response> => {
  let secret = env.SESSION_SECRET
  if (!secret || !env.MANAGED_BROWSER || !vaulted(env)) {
    return Promise.resolve(no(404, 'Pilot unavailable.'))
  }
  return browserPilot(req, pilotSite(apex(env)), {
    find: (username) =>
      browserId(username)
        ? fromVault<PilotProof>(env, pilotId(username))
        : Promise.resolve(undefined),
    seal: (stage, proof) =>
      seal(
        stage == 'challenge'
          ? 'browser-pilot-challenge'
          : 'browser-pilot-account',
        proof,
        secret,
      ),
    open: (stage, token) =>
      opened(
        stage == 'challenge'
          ? 'browser-pilot-challenge'
          : 'browser-pilot-account',
        token,
        secret,
      ),
    verified: (text, hash) => sha256(text) == hash,
    consume: (username, code) =>
      env.MANAGED_BROWSER!.getByName(pilotId(username)).consumeCode(
        username,
        code,
      ),
    now: () => browserNow(env),
  })
}
