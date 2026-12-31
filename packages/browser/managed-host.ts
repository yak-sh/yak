// A host's managed browsers: the object each connection's browser runs in, the
// viewer a person watches it through, and the pilot site our own checks sign in
// to. The host lends its directory, sign-ins, vault, sessions and budget.
import type { Upgrade } from '@yaks/api'
import { BrowserActionError } from '@yaks/browser'
import { jittered, moved, retried, unserved } from '@yaks/durable-object/resets'
import { type Clock, system } from '@yaks/fp'
import { type Bundle, identityEid, mint } from '@yaks/graph'
import { sha256 } from '@yaks/graph/sha256'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space } from '@yaks/platform/directory-types'
import { apex } from '@yaks/platform/host'
import { opened, seal } from '@yaks/platform/seal'
import { counted } from '@yaks/tracker/report'
import { caught, outside } from '@yaks/workerd/defects'
import type { Binding } from './cloudflare.ts'
import { type Checkpoint, managedDriver } from './driver.ts'
import { MACHINE_BROWSER_PATH } from './machine-wire.ts'
import { type ManagedBrowser, managedBrowser } from './managed.ts'
import {
  browserId,
  browserRevision,
  checkpointId,
  extensionLogin,
  extensionRun,
} from './managed-identity.ts'
import {
  browserPilot,
  PILOT_ID,
  pilotIn,
  type PilotProof,
  pilotSite,
} from './managed-pilot.ts'
import { EXTENSION_ID } from './managed-sites.ts'
import { BROWSER_VIEW, type Lease, MANAGED_BROWSER } from './managed-wire.ts'
import { type BrowserVault, savedSignIns } from './saved-sign-in.ts'
import { allowedHosts, type Credential, type Site } from './site.ts'
import {
  attachBrowserMachine,
  browserMachine,
  browserRelayed,
  type MachineEnv,
  type SpaceMachine,
} from './space-machines.ts'
import type { BrowserAnswer, BrowserLogin } from './tools.ts'

type Answered<T> = Promise<
  | { value: T; refusal: null; next?: undefined }
  | { value: null; refusal: string; next?: BrowserAnswer['next'] }
>

/** The object one connection's browser runs in, as its callers reach it. */
export type BrowserObject = {
  start(
    ...args: Parameters<ManagedBrowser['start']>
  ): Answered<Awaited<ReturnType<ManagedBrowser['start']>>>
  act(
    ...args: Parameters<ManagedBrowser['act']>
  ): Answered<Record<string, unknown>>
  fetch(req: Request): Promise<Response>
  revoke: ManagedBrowser['revoke']
  consumeCode(username: string, code: string): Promise<boolean>
  forget: ManagedBrowser['forget']
  alarm: ManagedBrowser['alarm']
}

/** The bindings managed browsers read themselves. */
export type ManagedEnv = MachineEnv & Parameters<typeof apex>[0] & {
  CLOCK?: Clock
  SESSION_SECRET?: string
  MANAGED_BROWSER?: { getByName(name: string): BrowserObject }
  MANAGED_BROWSER_RENDER?: Binding
}

type Member = Pick<Lease, 'space' | 'person'>
type Session = { person: string; space?: string | null } | null | undefined

/** What a host lends the browsers it runs. */
export type ManagedHost<E> = {
  directory: (env: E) => Directory
  machines: (env: E, space: string) => Promise<SpaceMachine[]>
  login: (
    env: E,
    connection: string,
    who: Member,
  ) => Promise<BrowserLogin | undefined>
  credential: (env: E, login: BrowserLogin) => Promise<Credential | undefined>
  /** mark on a connection whether its website took the saved sign-in */
  tried: (
    env: E,
    connection: string,
    took: boolean,
    reason?: string,
  ) => Promise<unknown>
  vault: (env: E) => BrowserVault
  /** whether this host has a vault to keep sign-ins in */
  keeps: (env: E) => boolean
  /** whether the credential an agent called with still stands */
  stands: (
    env: E,
    via: 'oauth' | 'grant',
    person: string,
    id: string,
  ) => Promise<boolean>
  sessionAt: (req: Request, env: E, space: string) => Promise<Session>
  sessionReading: (req: Request, env: E) => Promise<Session>
  spend: {
    reserve: (
      env: E,
      space: Space,
      lease: Lease,
      at: { increment: number; until: number; now: number },
    ) => Promise<void>
    settle: (
      env: E,
      run: string,
      increment: number | undefined,
      dollars: number,
    ) => Promise<boolean>
  }
  /** show a run in its caller's conversation, or with no `ref` take it down */
  viewer: (
    env: E,
    person: string,
    call: string,
    ref?: string,
  ) => Promise<void>
  record: (env: E, entities: Bundle[]) => Promise<unknown>
}

type State = Parameters<typeof managedBrowser>[0]['storage'] extends
  infer Storage ? { storage: Storage; waitUntil(work: Promise<unknown>): void }
  : never

export type Managed<E> = {
  /** Sign in once with the details just saved for `connection`, and close, so
   * its page says whether they work. Nothing where the hosted browser has no
   * sign-in for its website, or is busy there already. */
  trySignIn: (env: E, who: Member, connection: string) => Promise<void>
  browserObject: (
    state: State,
    env: E,
    upgrade: Upgrade<string | Uint8Array>,
  ) => BrowserObject
  managedDoor: (req: Request, env: E) => Promise<Response>
  pilotDoor: (req: Request, env: E) => Promise<Response>
}

let browserNow = (env: ManagedEnv) => (env.CLOCK ?? system).now()
let pilotId = (username: string) => identityEid('browser_pilot', [username])
let answered = async <T>(work: Promise<T>): Answered<T> => {
  try {
    return { value: await work, refusal: null }
  } catch (error) {
    if (error instanceof BrowserActionError) {
      return { value: null, refusal: error.message, next: error.next }
    }
    throw error
  }
}

let backendOf = async (env: ManagedEnv, lease: Lease, site?: Site) => {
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
    undefined,
    outside(env.CLOCK),
  )
}

export let callBrowser = <T>(
  env: ManagedEnv,
  id: string,
  call: (
    browser: BrowserObject,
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

export let viewerRef = (
  env: ManagedEnv,
  lease: ViewerReference,
): Promise<string> => {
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
  Response.json({ error }, {
    status,
    headers: { 'cache-control': 'no-store' },
  })

let input = async (req: Request) => {
  let length = Number(req.headers.get('content-length'))
  if (length <= 0 || length > 8_192) return
  try {
    return await req.json() as Record<string, unknown>
  } catch {
    return
  }
}

/** A host's managed browsers. */
export let managedHost = <E extends ManagedEnv>(
  host: ManagedHost<E>,
): Managed<E> => {
  let machineOf = browserMachine(host.machines)
  let attach = attachBrowserMachine(host.machines)
  let seatFor = async (env: E, person: string, ref: string) =>
    (await host.directory(env).seats(person)).find(({ space }) =>
      !space.trashed && (space.eid == ref || space.slug == ref)
    )

  let spaceFor = async (env: E, person: string, ref: string) =>
    (await seatFor(env, person, ref))?.space

  // This identity binds a run to its authenticated caller, independent of
  // which site it opens. Ending the caller's credential also ends the run.
  let callerStands = async (env: E, lease: Lease) => {
    let [via, id, extra] = lease.agent.split(':')
    if (!id || extra) return false
    if (via == 'operator') return id == lease.space
    return (via == 'oauth' || via == 'grant') &&
      await host.stands(env, via, lease.person, id)
  }

  let authorized = async (env: E, lease: Lease) => {
    let [login, seat, caller] = await Promise.all([
      lease.integration != EXTENSION_ID
        ? host.login(env, lease.connection, lease)
        : lease.extension && lease.connection == extensionRun(lease)
        ? extensionLogin(apex(env), lease)
        : undefined,
      seatFor(env, lease.person, lease.space),
      callerStands(env, lease),
    ])
    return login && seat && caller &&
        (lease.integration ?? PILOT_ID) == login.name
      ? login
      : undefined
  }

  let browserObject = (
    state: State,
    env: E,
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
        moved(error) || counted(error)
          ? error
          : new Error(`Managed browser failed while ${stage}`),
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
    let saved = () => savedSignIns(host.vault(env), () => browserNow(env))
    let browser = managedBrowser({
      time: clock,
      hold: (work) => state.waitUntil(work),
      storage: state.storage,
      report,
      interrupted: moved,
      allows: async (lease) => {
        if (!await authorized(env, lease)) return false
        if (!lease.machine) return true
        let dir = host.directory(env)
        let space = await dir.at(lease.space)
        return !!space && !!await machineOf(env, dir, space, lease.machine)
      },
      credential: async (lease) => {
        let login = await authorized(env, lease)
        return login && await host.credential(env, login)
      },
      // What the page says of the connection is no reason to end the run.
      tried: async (lease, took, reason) => {
        if (lease.integration == EXTENSION_ID) return
        try {
          await host.tried(env, lease.connection, took, reason)
        } catch (error) {
          report(lease, 'recording how the sign-in went', error)
        }
      },
      remembered: (lease) => saved().remembered(lease.revision),
      remember: (lease, state) =>
        saved().remember(
          lease.revision,
          state,
          async () => !!lease.remember && !!await authorized(env, lease),
        ),
      forget: (revision) => saved().forget(revision),
      checkpoint: (lease) =>
        host.vault(env).read<Checkpoint>(checkpointId(lease.id)),
      saveCheckpoint: async (lease, checkpoint) => {
        await host.vault(env).keep(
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
        await host.spend.reserve(env, space, lease, {
          increment,
          until,
          now: browserNow(env),
        })
      },
      settle: (lease, increment, dollars) =>
        lease.machine
          ? Promise.resolve(true)
          : host.spend.settle(env, lease.id, increment, dollars),
      finish: async (lease, usage) => {
        await host.vault(env).erase([checkpointId(lease.id)])
        // A run no conversation asked for (`trySignIn`) is shown in none.
        if (lease.call) {
          state.waitUntil(
            host.viewer(env, lease.person, lease.call).catch((error) =>
              caught(error, {
                request: 'detach managed browser viewer',
                space: lease.space,
              })
            ),
          )
        }
        await host.record(env, [{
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
        }])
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
        return host.vault(env).lock(key, async () => {
          let proof = await host.vault(env).read<PilotProof>(key)
          if (
            !proof || proof.until <= browserNow(env) ||
            sha256(code) != proof.codeHash
          ) return false
          await host.vault(env).erase([key])
          return true
        })
      },
      forget: browser.forget,
      alarm: browser.alarm,
    }
  }

  let trySignIn: Managed<E>['trySignIn'] = async (env, who, connection) => {
    if (!env.MANAGED_BROWSER || !env.SESSION_SECRET) return
    let login = await host.login(env, connection, who)
    if (!login?.site.login) return
    let dir = host.directory(env)
    let space = await dir.at(who.space)
    if (!space) return
    let id = mint()
    let principal = {
      person: who.person,
      space: who.space,
      agent: `operator:${who.space}`,
      conversation: `saved:${id}`,
    }
    let lease: Lease = {
      ...principal,
      id,
      connection,
      revision: browserRevision(connection, who),
      integration: login.name,
      call: '',
      machine: await machineOf(env, dir, space),
    }
    let { value } = await callBrowser(
      env,
      connection,
      (browser) => browser.start(lease, login.site, false),
    )
    if (!value) return
    await callBrowser(
      env,
      connection,
      (browser) => browser.act(principal, id, { kind: 'close' }),
    )
  }

  let view = async (req: Request, env: E) => {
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
    let person = await host.sessionAt(req, env, claim.space)
    if (
      person?.person != claim.person ||
      !await spaceFor(env, claim.person, claim.space)
    ) {
      return no(404, 'Browser run unavailable.')
    }
    try {
      return await callBrowser(
        env,
        claim.connection,
        (browser) =>
          browser.fetch(
            new Request('https://browser.invalid/', {
              headers: {
                upgrade: 'websocket',
                'x-yak-run': claim.id,
                'x-yak-person': claim.person,
                'x-yak-space': claim.space,
              },
            }),
          ),
      )
    } catch (error) {
      if (error instanceof BrowserActionError) {
        return no(404, 'Browser run unavailable.')
      }
      throw error
    }
  }

  let managedDoor = async (req: Request, env: E): Promise<Response> => {
    let url = new URL(req.url)
    if (url.pathname == MACHINE_BROWSER_PATH) {
      return attach(req, env, host.directory(env))
    }
    if (!env.MANAGED_BROWSER || !env.SESSION_SECRET || !host.keeps(env)) {
      return no(404, 'Managed browser unavailable.')
    }
    if (url.pathname == BROWSER_VIEW) return await view(req, env)
    if (
      req.method == 'POST' &&
      req.headers.get('origin') != `https://${apex(env)}`
    ) {
      return no(403, 'Open the Connections page to manage a browser sign-in.')
    }
    let slug = url.searchParams.get('space') ?? ''
    let person = await host.sessionReading(req, env)
    let space = person && await spaceFor(env, person.person, slug)
    if (
      !person || !space || (person.space && person.space != space.eid) ||
      !pilotIn(space)
    ) {
      return no(404, 'Managed browser unavailable.')
    }
    if (
      url.pathname == MANAGED_BROWSER + '/pilot' && req.method == 'POST' &&
      (await host.directory(env).seats(person.person, 'owner')).some((seat) =>
        seat.space.eid == space.eid
      )
    ) {
      let proof = await input(req)
      if (proof?.op == 'remove' && browserId(proof.username)) {
        await host.vault(env).erase([pilotId(proof.username)])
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
      await host.vault(env).keep(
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

  let pilotDoor = (req: Request, env: E): Promise<Response> => {
    let secret = env.SESSION_SECRET
    if (!secret || !env.MANAGED_BROWSER || !host.keeps(env)) {
      return Promise.resolve(no(404, 'Pilot unavailable.'))
    }
    return browserPilot(req, pilotSite(apex(env)), {
      find: (username) =>
        browserId(username)
          ? host.vault(env).read<PilotProof>(pilotId(username))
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

  return { trySignIn, browserObject, managedDoor, pilotDoor }
}
