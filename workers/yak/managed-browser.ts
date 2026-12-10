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
import {
  browserSite,
  EXTENSION_ID,
  extensionSite,
} from '@yaks/platform/managed-browser-sites'
import {
  type Integration,
  integrationEid,
  known,
  knownAll,
  knownIn,
  loginCredential,
} from '@yaks/connections'
import { pasted } from '@yaks/connections/form'
import { secretEid } from '@yaks/secrets'
import { jittered, moved, retried, unserved } from '@yaks/durable-object/resets'
import type { Upgrade } from '@yaks/api'
import { BrowserActionError } from '@yaks/browser'
import { type Checkpoint, managedDriver } from '@yaks/browser/driver'
import { MACHINE_BROWSER_PATH } from '@yaks/browser/machine-wire'
import { allowedHosts, type Site } from '@yaks/browser/site'
import {
  attachBrowserMachine,
  browserMachine,
  browserRelayed,
} from './browser-machines.ts'
import type { Credential, SignInState } from '@yaks/browser/site'
import { system } from '@yaks/fp'
import { type Bundle, identityEid, mint, token } from '@yaks/graph'
import { sha256 } from '@yaks/graph/sha256'
import { line } from '@yaks/query'
import { apex } from '@yaks/platform/host'
import { ModelError } from '@yaks/model'
import { caught } from '@yaks/workerd/defects'
import { copyOf } from './directory-copy.ts'
import { directory, fetch as dirFetch, stamp } from './directory.ts'
import { bound, type Env } from './env.ts'
import { held as oauthHeld } from './grant-rows.ts'
import { ledger } from './grants.ts'
import { opened, seal } from '@yaks/platform/token'
import { meta } from './speaks.ts'
import { reservation, reserved, settled } from './model-spend.ts'
import { sessionAt, sessionReading } from './session.ts'
import { activityViewer } from './stream.ts'
import { vaulted, vaultOf } from '@yaks/platform/vault'
import { comp, ctxOf } from './connections.ts'

type LegacyLogin = {
  person: string
  space: string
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

let connectionRow = async (env: Env, connection: string) =>
  (await meta(env).query(
    line`.entity.eid=${connection}&.connection&?secret&?provisional&?failed`,
    { live: true },
  ))[0]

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

// This identity binds a run to its authenticated caller, independent of
// which site it opens. Ending the caller's credential also ends the run.
let callerStands = async (env: Env, lease: Lease) => {
  let [via, id, extra] = lease.agent.split(':')
  if (!id || extra) return false
  if (via == 'operator') return id == lease.space
  let dir = dirOf(env)
  if (via == 'oauth') return !!await oauthHeld(dir, id, lease.person)
  return via == 'grant' &&
    !!await ledger(env.OAUTH_KV, dir)?.stands(lease.person, id)
}

type Member = Pick<Lease, 'space' | 'person'>

let ready = (row: Bundle | undefined): row is Bundle =>
  !!row && !row.provisional && !row.failed &&
  comp(row, 'connection').status == 'connected' && !!comp(row, 'secret').name

export let browserRevision = (connection: string, who: Member) =>
  identityEid('browser_sign_in', [connection, who.space, who.person])

let siteLogin = (
  env: Env,
  row: Bundle | undefined,
  who: Member,
  integration?: Integration,
) => {
  if (!ready(row)) return
  let name = String(comp(row, 'connection').integration)
  let { owner } = comp(row, 'connection')
  let site = browserSite(name, apex(env), integration)
  if (
    !site || (owner != who.space &&
      !(owner == who.person && name == PILOT_ID &&
        row.entity.eid == connectionId(who.person, who.space)))
  ) return
  return { connection: row.entity.eid, row, site, name }
}

/** An extension run is its person's in its space, apart from any connection:
 * it signs in to nothing. */
export let extensionRun = (who: Member) =>
  identityEid('browser_extension', [who.space, who.person])

export let extensionLogin = (env: Env, who: Member) => ({
  connection: extensionRun(who),
  row: undefined,
  site: extensionSite(apex(env)),
  name: EXTENSION_ID,
})

export let browserLogin = async (env: Env, connection: string, who: Member) => {
  let at = connection == oldConnectionId(who.person, who.space)
    ? connectionId(who.person, who.space)
    : connection
  let row = await connectionRow(env, at)
  let name = row && String(comp(row, 'connection').integration)
  return siteLogin(
    env,
    row,
    who,
    name ? await known(ctxOf(env).graph.read, name) : undefined,
  )
}

export let browserLogins = async (env: Env, who: Member) => {
  let rows = await meta(env).query(
    line`.connection.owner=${who.space}&.connection.status=connected&?secret&?provisional&?failed`,
    { live: true },
  )
  let personal = await connectionRow(env, connectionId(who.person, who.space))
  let all = [...rows, personal].filter((row) => !!row)
  let integrations = await knownAll(ctxOf(env).graph.read, [
    ...new Set(all.map((row) => String(comp(row, 'connection').integration))),
  ])
  return all.flatMap((row) => {
    let login = siteLogin(
      env,
      row,
      who,
      knownIn(integrations, String(comp(row, 'connection').integration)),
    )
    return login ? [login] : []
  })
}

let authorized = async (env: Env, lease: Lease) => {
  let [login, seat, caller] = await Promise.all([
    lease.integration != EXTENSION_ID
      ? browserLogin(env, lease.connection, lease)
      : lease.extension && lease.connection == extensionRun(lease)
      ? extensionLogin(env, lease)
      : undefined,
    seatFor(env, lease.person, lease.space),
    callerStands(env, lease),
  ])
  return login && seat && caller &&
      (lease.integration ?? PILOT_ID) == login.name
    ? login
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
      return { value: null, refusal: error.message, next: error.next }
    }
    throw error
  }
}

let backendOf = async (env: Env, lease: Lease, site?: Site) => {
  if (lease.machine) {
    let { machineSessions } = await import('@yaks/browser/machine')
    return machineSessions(
      browserRelayed(env, lease.machine),
      mint,
      site && allowedHosts(site),
      lease.extension,
    )
  }
  let { browserSessions } = await import('@yaks/browser/cloudflare')
  return browserSessions(
    env.MANAGED_BROWSER_RENDER!,
    site && allowedHosts(site),
  )
}

export let browserObject = (
  state: State,
  env: Env,
  upgrade: Upgrade<string | Uint8Array>,
) => {
  let report = (lease: Lease, stage: string, error?: unknown) => {
    // DevTools error messages can contain page data. Keep only the protocol
    // command and error kind alongside the enrolled site and provider.
    let command = error instanceof Error &&
      /^Protocol error \(([A-Za-z]+\.[A-Za-z]+)\)/.exec(error.message)?.[1]
    let kind = error instanceof Error &&
      ['TimeoutError', 'BrowserTimeout', 'ProtocolError', 'TargetCloseError']
        .find((name) => error.constructor.name == name || error.name == name)
    caught(
      moved(error) ? error : new Error(`Managed browser failed while ${stage}`),
      {
        request: 'managed browser',
        space: lease.space,
        run: lease.id,
        site: lease.integration ?? PILOT_ID,
        backend: lease.machine ? 'machine' : 'cloudflare',
        ...lease.machine ? { machine: lease.machine.id } : {},
        ...kind ? { browser_error: kind } : {},
        ...command ? { browser_command: command } : {},
        stage,
      },
    )
  }
  let clock = env.CLOCK ?? system
  let browser = managedBrowser({
    time: clock,
    hold: (work) => state.waitUntil(work),
    storage: state.storage,
    report,
    interrupted: moved,
    allows: async (lease) => {
      if (!await authorized(env, lease)) return false
      if (!lease.machine) return true
      let dir = dirOf(env)
      let space = await dir.at(lease.space)
      return !!space && !!await browserMachine(env, dir, space, lease.machine)
    },
    credential: async (lease) => {
      let login = await authorized(env, lease)
      if (!login?.row) return
      let c = ctxOf(env)
      let integration = await known(c.graph.read, login.name)
      if (integration?.hosts.includes(new URL(login.site.origin).hostname)) {
        return await loginCredential(c, login.row)
      }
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
        if (!lease.remember || !await authorized(env, lease)) return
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
      if (lease.machine) return
      let space = await spaceFor(env, lease.person, lease.space)
      if (!space) {
        throw new BrowserActionError(
          'Space access ended. Ask an owner for access before starting another browser.',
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
      lease.machine
        ? Promise.resolve(true)
        : settled(env, incrementId(lease.id, increment), dollars),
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
            machine: lease.machine?.id,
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
    open: async (site, options, lease) =>
      managedDriver(await backendOf(env, lease, site), site, {
        ...options,
        extension: !!lease.extension,
        time: clock,
        hold: (work) => state.waitUntil(work),
        report: (stage, error) => report(lease, stage, error),
      }),
    release: async (remote, lease) =>
      (await backendOf(env, lease)).release(remote),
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

export let callBrowser = <T>(
  env: Env,
  id: string,
  call: (
    browser: ReturnType<NonNullable<Env['MANAGED_BROWSER']>['getByName']>,
  ) => Promise<T>,
  replayable = true,
): Promise<T> => {
  let send = () => call(env.MANAGED_BROWSER!.getByName(id))
  return replayable
    ? retried(send, true, unserved, jittered(env.CLOCK))
    : send()
}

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
    return await callBrowser(env, claim.connection, (browser) =>
      browser.fetch(
        new Request('https://browser.invalid/', {
          headers: {
            upgrade: 'websocket',
            'x-yak-run': claim.id,
            'x-yak-person': claim.person,
            'x-yak-space': claim.space,
          },
        }),
      ))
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

let pilotFields = [
  { name: 'username', label: 'Username', shown: true },
  { name: 'password', label: 'Password' },
]

let movedLogin = async (env: Env, source: Bundle, old: LegacyLogin) => {
  let id = connectionId(old.person, old.space)
  let current = await connectionRow(env, id)
  let fields = await fromVault<Credential>(env, old.revision)
  if (!fields?.username || !fields.password) return
  let c = ctxOf(env)
  if (!ready(current)) {
    let row = {
      entity: { eid: id },
      secret: { name: pilotSecret(old.person, old.space) },
    }
    let integration = !await known(c.graph.read, PILOT_ID)
      ? [{
        entity: { eid: integrationEid(PILOT_ID) },
        integration: {
          name: PILOT_ID,
          title: 'Browser test account',
          hosts: [`checks.${apex(env)}`],
          fields: pilotFields,
        },
      }]
      : []
    await stamp(env, {
      entities: [...integration, {
        ...pasted(row, PILOT_ID, pilotFields, { fields }),
        connection: {
          integration: PILOT_ID,
          owner: old.person,
          status: 'connected',
        },
      }],
    })
    current = await connectionRow(env, id)
  }
  let kept = ready(current) && await loginCredential(c, current)
  if (
    !kept || kept.username != fields.username ||
    kept.password != fields.password
  ) {
    throw new Error(
      `Could not migrate the saved browser sign-in at ${source.entity.eid}`,
    )
  }
  return id
}

// Inline records already use the connection vault. Older records stored the
// sign-in under a revision. Verify its new vault entry before retiring the row.
export let migrateBrowserSignIns = async (env: Env, space: string) => {
  let old = await meta(env).query(
    line`.browser_login.space=${space}&?connection`,
    {
      live: true,
    },
  )
  for (let row of old) {
    await vaultOf(env).lock(row.entity.eid, async () => {
      let [source] = await meta(env).query(
        line`.entity.eid=${row.entity.eid}&.browser_login&?connection`,
        { live: true },
      )
      if (!source) return
      let legacy = source.browser_login as LegacyLogin
      let id = source.connection
        ? source.entity.eid
        : legacy.site == PILOT_ID
        ? await movedLogin(env, source, legacy)
        : undefined
      if (!id) return
      let oldSession = savedId(legacy.revision)
      if (legacy.remember) {
        let saved = await fromVault<{ until: number } & SignInState>(
          env,
          oldSession,
        )
        if (saved && saved.until > browserNow(env)) {
          let next = savedId(browserRevision(id, legacy))
          await vaultOf(env).lock(next, async () => {
            if (!await vaultOf(env).read(next)) {
              await keep(env, next, 'Managed browser sign-in', saved)
            }
          })
        }
      }
      await stamp(env, {
        entities: [{
          entity: source.entity,
          $was: { browser_login: { revision: token(legacy.revision) } },
          browser_login: null,
        }],
      })
      // Leave saved browser state to its existing expiry so an active run
      // can still finish through a deploy.
      if (!source.connection) await vaultOf(env).erase([legacy.revision])
    }).catch((error) =>
      caught(error, {
        request: 'migrate browser sign-in',
        space,
        connection: row.entity.eid,
      })
    )
  }
}

export let managedDoor = async (req: Request, env: Env): Promise<Response> => {
  let url = new URL(req.url)
  if (url.pathname == MACHINE_BROWSER_PATH) {
    return attachBrowserMachine(req, env, dirOf(env))
  }
  if (!env.MANAGED_BROWSER || !env.SESSION_SECRET || !vaulted(env)) {
    return no(404, 'Managed browser unavailable.')
  }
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
