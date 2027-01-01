// The sandbox, called the workbench in code (T-34264): a person's private
// container in a space, where an agent runs commands and keeps files while it
// works: a script over an attachment, an API call, a compile whose artifact is
// shipped into an app as ordinary files. It is the sandbox workspace this host lends
// file-and-command tools through @yaks/sandbox/cloudflare; computers and sandbox
// provisioning are separate from that Workspace interface.
//
// Owner, 2026-09-05: "and can we also give the agent some sandbox tools so
// they could compile rust, etc. if they needed to?"
//
// One sandbox per person per space (T-37893), so a person's Operator and
// the same person's own agent over the connector reach one workbench rather
// than two. It is a Cloudflare Container behind a Durable
// Object (`@cloudflare/sandbox`), which the deploy provisions from
// the stable sandbox/base/Dockerfile image: Cloudflare's own sandbox image plus pinned
// Rust, Python, Go and Zig toolchains — `zig cc` is the C and C++ path to
// wasm — and `wasm-bindgen` and `wasm-opt` beside them. Nothing rarer than
// those, because an image is disk, disk is money, and every megabyte of it is
// pulled before the first command runs; a build that wants something else
// installs it for the session with apt or a registry, and the container it
// installed into keeps it until it sleeps, after retaining its changed files.
//
// The binding is typed, never imported, the way every other binding in this
// kernel is (env.ts). @cloudflare/sandbox is a Worker package: it imports
// `cloudflare:workers`, which Deno cannot load, so a value import here would
// take every test that reaches a tool down with it. The one place its name
// appears as a value is yak-sandbox's entry (workers/yak/sandbox), the Worker
// that holds the Durable Object class and its container, where no test looks. What that costs is the two lines of
// `getSandbox` we actually use — the object per name and the idle timeout —
// written out below beside the SDK function each mirrors.
//
// What it costs, and who says so. A container bills for the wall time it is
// awake, so the seconds counted here are the seconds from the first sandbox
// call in a build to the moment the build lets it go ({@link Spend}) — the
// figure Cloudflare bills on, not a sum of command durations. Past the plan's
// build budget (`Plans.build`) the tools refuse in a sentence, the way every
// other ceiling on this platform refuses (@yaks/billing/standing): the person
// reading it asked for an app, not for a stack trace. The month's seconds land on
// `meter.seconds` (meter.ts `countedSpend`) — its own property beside `models`,
// because a model call and a container-second are billed separately and one
// number made of both is a number nobody can add up.
//
// What keeps it from running forever: @yaks/sandbox/cloudflare `SLEEP`. The
// container sleeps on its own after that long idle, which is where the
// billing stops. Shutdown retains changed files in R2; the next call restores
// them.
// Processes end at shutdown. The archives the current snapshot and the one
// before it need are kept; a save deletes the rest (@yaks/sandbox/recovery).
//
// Its network is the whole internet. It is the person's box: whatever runs in
// it runs because they or their agent asked, and an agent a prompt has turned
// already acts as them, sandbox or not. So a list of hosts it may reach
// protected nothing, and stopped it cloning from GitHub. Only HTTP to this
// platform and its spaces' addresses passes through the kernel on its way out
// (workers/yak/sandbox, `SandboxOutbound`); the rest leaves the container
// directly.
//
// It is signed in as the caller (T-34387) without holding the caller's token.
// Every command runs with `YAKS_HOST` and `YAKS_TOKEN` in its environment, and
// `YAKS_TOKEN` is a placeholder: a sentinel (@yaks/secrets) made for this one
// container ({@link placeholder}). On its way to this platform, or to its
// space's Git door, the kernel puts the token of the grant the container
// wears (grants.ts) in its Authorization header ({@link swapped}), as an app's calls out get
// a connection's key (./outbound.ts, @yaks/egress); sent anywhere else it stays
// a placeholder. So the `yak` CLI
// the live platform supplies, and plain `curl`, reach the platform's own door
// as the person whose build this is, narrowed to this space. One grant per
// container rather than one per command ({@link signed}), and it dies with the
// container ({@link destroyed}). The placeholder rides the SDK's per-invocation
// env and is never exported into a shell.
import { type Line } from '@yaks/query'
import {
  type Box,
  type CloudflareProvider,
  cloudflareProvider,
  disposeLinked,
  HELD,
  hold,
  holdLinked,
  type Holds,
  holds,
  type Lending,
  lending,
  lentTo,
  linkedAwake,
  linkedTo,
  named,
  NAP,
  POOL_BUSY,
  type Sandboxes,
  silent,
  slept,
  TIMEOUT,
} from './cloudflare.ts'
import { answered, type Ask } from './space.ts'
import { DOORS } from '@yaks/git/address'
import { sentinel } from '@yaks/secrets'
import { evicted, jittered, retried } from '@yaks/durable-object/resets'
import type { Namespace } from '@yaks/durable-object/door'
import type { Bound as Fetcher } from '@yaks/workerd/fetch'
import type { Clock } from '@yaks/fp'
import { refuse } from '@yaks/tools/arguments'
import { background, caught } from '@yaks/workerd/defects'
import type { Clock as Stopwatch } from '@yaks/workerd/timing'
import { apart, elapsed, valuesOnly } from '@yaks/workerd/hops'
import type { Bundle } from '@yaks/graph'
import type { Workspace } from '@yaks/machine'

/**
 * The container time one build has spent, and when it started spending it.
 * `since` is null until the first sandbox call: a build that never reaches
 * for the workbench costs nothing and counts nothing.
 *
 * It is a mutable object on purpose: the tools that spend it are rows in the
 * platform table (tools.ts), and the call that pays for it (tools.ts `bench`)
 * reads what they spent.
 */
export type Spend = {
  since: number | null
  // The grant this build's commands run under, asked for once and awaited by
  // every command after ({@link signed}). It sits here rather than in a
  // closure because it belongs to the build, exactly as the seconds do.
  signing?: Promise<Record<string, string>>
  person?: string
}

export let spending = (): Spend => ({ since: null })

/** The seconds a build has held the container awake, rounded up — and never
 * zero once it has one, because a container that woke at all cost more than a
 * second of somebody's machine to start. */
export let seconds = (s: Spend, now: number = Date.now()): number =>
  s.since == null ? 0 : Math.max(1, Math.ceil((now - s.since) / 1000))

/** A container by its Durable Object's id: what its calls out are said to
 * come from (workers/yak/sandbox), and so what the ledger knows it by. */
export let idOf = (sandboxes: Sandboxes, name: string): string =>
  String(sandboxes.idFromName(name))

// The secret's bytes, one array per secret: @yaks/secrets keeps the HMAC key
// it imports under the salt array it is handed (sentinel.ts `signing`), so
// fresh bytes each call would import the key again for every placeholder.
let salts = new Map<string, Uint8Array>()
let salt = (secret: string) => {
  let held = salts.get(secret)
  if (!held) salts.set(secret, held = new TextEncoder().encode(secret))
  return held
}

/** What a container holds in place of its grant's token: a sentinel of its id
 * under the platform's secret. It names the container rather than the grant,
 * so a process started under one grant still calls in after the next is
 * minted, and only the container it was made for can have it swapped. */
export let placeholder = (secret: string, container: string): Promise<string> =>
  sentinel(salt(secret), `sandbox:${container}`)

/** No container bound here — the workerd probes and a test run, where the
 * binding does not exist. Said as a sentence, because a model reads it. */
export let NO_BOX: string =
  'No sandbox is running here: the sandbox is a container and ' +
  'this runtime has none. Work through the other tools, and write an app ' +
  'in files a browser runs — html, css and js — so nothing needs compiling.'

// The holds this isolate has made, per container binding (@yaks/sandbox/
// cloudflare `hold`): a call whose person already holds a place with more
// than half of it left reads no `lent` row, so a stalled directory read is paid
// once in a hold rather than in every sandbox call (bug 860dea81).
let made = new WeakMap<object, Holds>()
let holdsOf = (ns: object) => {
  let had = made.get(ns)
  if (!had) made.set(ns, had = holds())
  return had
}

/** What a build says when it has spent its sandbox time. */
let overBudget = (spent: number, most: number) =>
  `This build has used ${spent} seconds of sandbox time and each build gets ` +
  `${most}. Your deployed changes are still live, and you can keep editing app files. ` +
  'Ask to continue in a new build if you need more sandbox time.'

/** What a grant is made and unmade with: the secret it is sealed under and
 * the ledger it is written in (@yaks/identity/grants). */
export type Keys = {
  /** the domain this deployment serves, where it names one */
  APEX?: string
  SESSION_SECRET?: string
  OAUTH_KV?: unknown
  DIRECTORY?: Fetcher
}

/** The directory, as far as sandboxes read it. */
export type Directory = {
  query(line: Line, opts?: { live?: boolean }): Promise<Bundle[]>
}

/** What running a sandbox takes from a host's environment. */
export type Bound = Keys & {
  WORKBENCH?: Sandboxes
  /** the larger containers that start from the yak repo's own checkout */
  CODER?: Sandboxes
  STORE?: unknown
  META?: Directory
  CLOCK?: Clock
}

/** A space, as far as its sandboxes read it. */
export type Tenant = {
  eid: string
  slug: string
  tier?: string | null
  compute?: {
    seconds?: number | null
    awake?: number | null
    command?: number | null
    coder?: boolean | null
  } | null
}

/** How @yaks/egress sends a call with the credentials lent for it, and the
 * error it refuses one with. The host lends both: its `granted` and `Refused`. */
export type Egress = {
  granted: (
    loans: readonly Loan[],
    req: Request,
    send: typeof fetch,
  ) => Promise<Response>
  Refused: abstract new (...args: never[]) => Error
}

// A call into a box or its workspace, sent again while the runtime resets
// the object or its container answers no status read, each pause waited out on
// the env's clock. A busy container can be silent for half a minute, and its
// command runs on meanwhile.
let retrying = (env: Bound) => <T>(send: () => T | Promise<T>) =>
  elapsed(
    'workbench_wait',
    async () => {
      try {
        return await retried(
          send,
          true,
          (error) => evicted(error) || silent(error),
          jittered(env.CLOCK),
        )
      } catch (error) {
        if (error instanceof Error && error.message == POOL_BUSY) {
          throw refuse('unavailable', POOL_BUSY)
        }
        throw error
      }
    },
  )

// Workbench owns persistence across idle shutdowns as well as disposal. Each
// of its workspace RPCs restores a cold filesystem before it runs, so a call
// is one round trip; its prepare RPC does only that, which `workbench` times
// as the wake.
let prepared = (_ref: unknown, box: Box) =>
  (box as Box & { prepare(): Promise<void> }).prepare()
let retained = async (_ref: unknown, box: Box) => {
  await box.destroy()
}

// Whether a grant has enough life left to hand to a command. One command may
// run for {@link TIMEOUT}, so a grant with less than that left is one that
// would die under the command holding it — mint a fresh one instead.
let alive = (g: Worn | null, now: number): g is Worn =>
  !!g && g.exp * 1000 - now > TIMEOUT

/** Authenticate a platform request without lending the token to app code or
 * replacing placeholders in caller-controlled content. Redirects return to
 * the container, whose next request is authorized independently. */
export let routed = async (
  egress: Egress,
  platform: string,
  lend: Loan[],
  req: Request,
  send: typeof fetch = fetch,
): Promise<Response> => {
  let url = new URL(req.url)
  let trusted = url.hostname == platform
    ? url.pathname == '/mcp'
    : DOORS.test(url.pathname) &&
      lend.some((g) => g.hosts.includes(url.hostname))
  if (!trusted) return send(req)
  let auth = req.headers.get('authorization')
  if (!auth) return send(req)
  try {
    return await egress.granted(
      lend,
      new Request(url.origin, { headers: { authorization: auth } }),
      (signed) => {
        let headers = new Headers(req.headers)
        headers.set(
          'authorization',
          new Request(signed).headers.get('authorization')!,
        )
        return send(new Request(req, { headers, redirect: 'manual' }))
      },
    )
  } catch (e) {
    if (!(e instanceof egress.Refused)) throw e
    return new Response(
      `${platform} refused this call: ${(e as Error).message}`,
      {
        status: 403,
      },
    )
  }
}

/**
 * What has been spent so far, counted and the clock started over. The count
 * is meter.ts's `countedSandbox`, passed in rather than imported: both stay in the host, not in the provider.
 */
export let paid = async (
  spend: Spend,
  count: (seconds: number) => Promise<unknown>,
  now: () => number = Date.now,
): Promise<number> => {
  let spent = seconds(spend, now())
  if (!spent) return 0
  spend.since = null
  await count(spent)
  return spent
}

/** A credential lent for one call: what stands for it, and where it may go. */
export type Loan = { sentinel: string; value: string; hosts: string[] }

/** The grant a container wears: one person's, in one space or their whole
 * reach, until the unix second `exp`. */
export type Worn = {
  id: string
  person: string
  space: string | null
  exp: number
}

/** The grants a host's containers wear (@yaks/identity/grants `keyring`). */
export type Grants = {
  /** the grant `holder` was last given, if it names one */
  wearing(holder: string): Promise<{ person: string; id: string } | null>
  /** that grant, where it still stands */
  held(person: string, id: string): Promise<Worn | null>
  mint(
    secret: string,
    want: {
      person: string
      space?: { eid: string; slug: string } | null
      hours?: number
    },
    now?: number,
  ): Promise<Worn>
  wear(holder: string, grant: Worn, now?: number): Promise<void>
  /** `holder` wears none from here */
  bare(holder: string): Promise<void>
  /** end a grant */
  drop(person: string, id: string): Promise<void>
  /** the bearer a grant is, sealed under `secret` */
  token(grant: Worn, secret: string): Promise<string>
}

/** What a host's plans give a space's sandboxes, and say of a limit. */
export type Plans<S extends Tenant = Tenant> = {
  /** seconds of sandbox time one build may spend */
  build: number
  /** how many sandboxes a space's members and Operator hold awake at once */
  awake: (space: S) => number
  /** the places linked machines' sandboxes share in a space */
  machines: number
  /** the same for those in the larger containers */
  coders: number
  /** whether the space's plan is paid for */
  paid: (space: S) => boolean
  /** what its plan is called in a sentence */
  name: (space: S) => string
  /** what a member hears when `awake` others already hold the places */
  busy: (space: S, awake: number, env: Keys) => string
}

/** What a host lends its sandboxes. */
export type WorkbenchHost<S extends Tenant = Tenant> = {
  /** the grants its containers wear, or null where nothing can keep one */
  grants: (env: Keys) => Grants | null
  meta(env: { STORE: Namespace; META?: Directory }): Directory
  stamp: (env: { STORE: Namespace }, rows: Bundle[]) => Promise<Bundle[]>
  count: (
    env: { STORE: Namespace },
    space: S,
    seconds: number,
    now: Date,
  ) => Promise<unknown>
  /** why `space` has no compute seconds left for `more` of them, or null */
  refused: (space: S, env: Keys, more?: number, now?: Date) => string | null
  /** the directory's store: a write there for a sandbox moves no route or
   * seat */
  directory: string
  /** the domain the platform is served on */
  apex: (env: Keys) => string
  /** a space's own host name */
  spaceHost: (env: Keys, slug: string) => string
  egress: Egress
  /** the stage a container's wake is timed as */
  woke: string
  plans: Plans<S>
}

/** One call a linked machine makes on a sandbox it asked its space for. */
export type LinkedCall = {
  link: string
  /** the machine's own id for the sandbox */
  id: string
  ask: Ask
  args: unknown[]
}

/** A person's sandbox, opened for one build. */
export type Opened = Awaited<ReturnType<CloudflareProvider['connect']>> & {
  provider: CloudflareProvider
  ref: { id: string }
}

/** The call a sandbox is opened for. */
export type Turn = {
  spend?: Spend
  clock?: Stopwatch
  /** says what a call still running is doing now */
  doing?: (step: string) => void
}

// What a sandbox call still running says while its container wakes: a sandbox
// that slept restores its kept files first.
let WAKING = 'the sandbox is waking: starting its container and restoring ' +
  'the files it kept, which takes longer the more it keeps'

/** The sandboxes of one host's spaces. */
export type Workbenches<S extends Tenant = Tenant> = {
  awake: (
    env: Bound,
    space: S,
    person: string,
    now?: number,
  ) => Promise<void>
  signed: (
    env: Keys,
    container: string,
    space: S,
    person: string,
    now?: number,
  ) => Promise<Record<string, string>>
  lent: (env: Keys, container: string) => Promise<Loan[]>
  swapped: (
    env: Keys,
    container: string,
    req: Request,
    send?: typeof fetch,
  ) => Promise<Response>
  workbench: (
    env: Bound,
    space: S,
    person: string,
    spend: Spend,
    opts?: {
      now?: () => number
      time?: <T>(stage: string, work: () => Promise<T>) => Promise<T>
    },
  ) => Promise<Opened>
  /** One call's turn at this person's sandbox. A caller holding its own
   * `spend` pays for it itself; one with none pays for its seconds here and
   * leaves the container to sleep on its own, since the person may well call
   * again in a moment. */
  bench: <T>(
    env: Bound & { STORE: Namespace },
    space: S,
    person: string,
    turn: Turn,
    body: (box: Opened) => Promise<T>,
  ) => Promise<T>
  destroyed: (env: Bound, space: S, person: string) => Promise<boolean>
  destroyedAll: (env: Bound, space: S) => Promise<boolean>
  purgedAll: (env: Bound, space: S) => Promise<boolean>
  storeWorkspace: <T>(
    env: Bound & { STORE: Namespace },
    space: S,
    app: string,
    use: (workspace: Workspace) => Promise<T>,
  ) => Promise<T>
  machineSandbox: (
    env: Bound,
    space: S,
    call: LinkedCall,
  ) => Promise<unknown>
  /** the link and space a linked machine's awake container belongs to */
  linkedBox: (
    env: Bound,
    container: string,
  ) => Promise<{ link: string; space: string } | undefined>
}

/** Sandboxes (above) over the directory `host` lends. */
export let workbenches = <S extends Tenant>(
  host: WorkbenchHost<S>,
): Workbenches<S> => {
  let { plans } = host
  // How long the grant in a container's environment lives, in hours: the whole
  // build budget plus the nap that outlasts it, so the token is alive for as
  // long as anything in the container could still be running and dead soon
  // after. Well under the day @yaks/identity/grants allows at most.
  let life = (plans.build + NAP) / 3600
  // Who is awake in each space is the directory's: a `lent` row per person and
  // space (@yaks/sandbox/cloudflare `hold`), written by the platform, never by a
  // person. No directory bound (a probe, a test of the container alone) holds
  // nothing. A hold moves no route and no seat, so the call that wrote it is
  // answered on the seat it was admitted with (agent.ts `answered`).
  let lendingOf = (
    env: { STORE?: unknown; META?: Directory },
  ): Lending | undefined => {
    if (!env.STORE && !env.META) return
    let bound = env as { STORE: Namespace; META?: Directory }
    return {
      read: (line) => host.meta(bound).query(line as Line),
      live: (line) => host.meta(bound).query(line as Line, { live: true }),
      apply: (bundles) =>
        valuesOnly(host.directory, () => host.stamp(bound, bundles)),
    }
  }

  /**
   * This person's sandbox in this space, counted awake — refused where other
   * members already hold as many in this space as its plan allows.
   */
  let awake = async (
    env: Bound,
    space: S,
    person: string,
    now = Date.now(),
  ) => {
    let store = lendingOf(env)
    if (!env.WORKBENCH || !store) return
    let was = await hold(
      store,
      space.eid,
      person,
      plans.awake(space),
      now,
      holdsOf(env.WORKBENCH),
    )
    if (!was.held) throw refuse('limit', plans.busy(space, was.awake, env))
  }

  /**
   * The container's environment: the platform to talk to, and the placeholder
   * for the grant that is the caller. `yaks` reads both by name and so does a
   * `curl` written by hand, so a command in the sandbox reaches the same tools
   * the person's own agent has — as the person, narrowed to this space, and no
   * longer than the container lives (`life`).
   *
   * One grant per container, not one per command: the ledger row (`Grants.wear`), under the container's id, is what the next wake reuses and what
   * {@link swapped} reads the token from, since the token itself is kept
   * nowhere and re-derived from what the ledger holds. A grant revoked by hand
   * (tools.ts `grant`) is gone from the ledger, so the next wake mints rather
   * than wearing a dead one.
   *
   * Nothing to sign with — no secret, no KV, which is every probe and every
   * test — is an empty environment rather than a refusal: the workbench still
   * compiles, and `yaks` inside it says it is not signed in.
   */
  let signed = async (
    env: Keys,
    container: string,
    space: S,
    person: string,
    now = Date.now(),
  ): Promise<Record<string, string>> => {
    let book = host.grants(env)
    let secret = env.SESSION_SECRET
    if (!book || !secret) return {}
    let was = await book.wearing(container)
    // A personal container reuses only its person's still-valid grant.
    let has = was?.person == person ? await book.held(was.person, was.id) : null
    if (!alive(has, now)) {
      // The grant's row is the container's credential, never a route or a seat
      // in the space, so the call whose command minted it is still answered on
      // the seat it was admitted with (agent.ts `answered`): counted as a
      // routing write, it read the seat and the space's apps again after the
      // command, 1.5 s on a busy directory (bug 860dea81).
      let grant = await valuesOnly(host.directory, () =>
        book.mint(secret, {
          person,
          space,
          hours: life,
        }, now))
      await book.wear(container, grant, now)
    }
    return {
      YAKS_TOKEN: await placeholder(secret, container),
      YAKS_HOST: `https://${host.apex(env)}`,
    }
  }

  // What a container's placeholder stands for on one call: the token of the
  // grant it wears, lent as @yaks/egress lends a credential, to this platform
  // and the address of the one space the grant reaches, where a clone of its
  // apps knocks (@yaks/release/git-door). None when it wears none.
  let lent = async (env: Keys, container: string) => {
    let book = host.grants(env)
    let secret = env.SESSION_SECRET
    let was = book && await book.wearing(container)
    let grant = was && await book!.held(was.person, was.id)
    if (!grant || !secret) return []
    return [{
      sentinel: await placeholder(secret, container),
      value: await book!.token(grant, secret),
      hosts: [
        host.apex(env),
        ...grant.space ? [host.spaceHost(env, grant.space)] : [],
      ],
    }]
  }

  /** A container's platform sign-in: only the connector and its space's Git
   * door receive credentials, in Authorization alone. App Workers may echo
   * every byte they receive, so neither their requests nor arbitrary request
   * content can stand for the grant. */
  let swapped = async (
    env: Keys,
    container: string,
    req: Request,
    send: typeof fetch = fetch,
  ): Promise<Response> =>
    routed(
      host.egress,
      host.apex(env),
      await lent(env, container),
      req,
      send,
    )

  // The grant the container was wearing, taken back. Telemetry rather than a
  // failure, like the destroy it rides with: the grant dies of old age anyway,
  // and a container nobody could revoke for is not a reason to fail the caller
  // who was closing their space.
  let bared = async (env: Keys, space: S, holder: string) => {
    try {
      let book = host.grants(env)
      if (!book) return
      let was = await book.wearing(holder)
      if (!was) return
      await book.drop(was.person, was.id)
      await book.bare(holder)
    } catch (e) {
      caught(e, { request: 'sandbox grant', space: space.slug })
    }
  }

  /** The host lends its configured provider after checking the build's budget
   * and the space's count of sandboxes awake, holding this one awake in it.
   * Billing starts at first need; grants are supplied only to command invocations.
   * `time` times the container's wake as its own stage (`host.woke`), which
   * includes installing its `yak` as it starts (workers/yak/sandbox). */
  let workbench = async (
    env: Bound,
    space: S,
    person: string,
    spend: Spend,
    { now = Date.now, time = (_, work) => work() }: {
      now?: () => number
      time?: <T>(stage: string, work: () => Promise<T>) => Promise<T>
    } = {},
  ) => {
    let ns = env.WORKBENCH
    if (!ns) throw new Error(NO_BOX)
    let spent = seconds(spend, now())
    if (spent >= plans.build) {
      throw refuse('limit', overBudget(spent, plans.build))
    }
    let first = spend.since == null
    if (spend.person != null && spend.person != person) {
      throw new Error('a sandbox build belongs to one person')
    }
    spend.person = person
    await awake(env, space, person, now())
    let ref = { id: named(space.eid, person) }
    let provider = cloudflareProvider(ns, {
      ephemeral: true,
      trash: retained,
      retry: retrying(env),
      clock: env.CLOCK,
      env: () => spend.signing ??= signed(env, idOf(ns, ref.id), space, person),
      sleepError: (e) =>
        caught(e, { request: 'sandbox sleep', space: space.slug }),
    })
    let lent = await (first ? provider.request!(ref) : provider.connect(ref))
    await time(
      host.woke,
      () => retrying(env)(() => prepared(ref, ns.get(ns.idFromName(ref.id)))),
    )
    spend.since ??= now()
    return { ...lent, provider, ref }
  }

  // Two things are asked before the container is reached: the month's sandbox
  // seconds, with what this build has held so far; then, in `workbench`,
  // whether other members hold as many awake here as the plan allows.
  let bench = async <T>(
    env: Bound & { STORE: Namespace },
    space: S,
    person: string,
    { spend: held, clock, doing }: Turn,
    body: (box: Opened) => Promise<T>,
  ): Promise<T> => {
    let spend = held ?? spending()
    let no = host.refused(space, env, seconds(spend))
    if (no) throw refuse('limit', no)
    doing?.(WAKING)
    let prepare = () =>
      workbench(env, space, person, spend, clock && { time: clock.time })
    let box =
      await (clock ? clock.time('workbench_prepare', prepare) : prepare())
    try {
      return await body(box)
    } finally {
      // The seconds are counted behind the answer and apart from the
      // request's own count: the count is a directory write, none of the
      // caller's latency (bug 860dea81).
      if (!held) {
        background(
          apart(() =>
            paid(spend, (s) => host.count(env, space, s, new Date())).then(
              () => {},
              (e) => caught(e, { request: 'sandbox spend', space: space.slug }),
            )
          ),
        )
      }
    }
  }

  /**
   * This person's container in the space, destroyed. Answers whether there was a binding to
   * destroy one through at all.
   *
   * A container that would not die is telemetry, never a failed caller: it
   * sleeps on its own (@yaks/sandbox/cloudflare `SLEEP`) and stops billing there. Its caller
   * wants that: a space that is being closed (erase.ts, T-34371), where the
   * half-built tree inside it is part of what `/privacy` says goes with the
   * space.
   */
  let destroyed = async (
    env: Bound,
    space: S,
    person: string,
  ) => {
    if (!env.WORKBENCH) return false
    try {
      await cloudflareProvider(env.WORKBENCH, {
        ephemeral: true,
        trash: retained,
        retry: retrying(env),
      }).dispose({ id: named(space.eid, person) })
    } catch (e) {
      caught(e, { request: 'sandbox destroy', space: space.slug })
    }
    // And the grant it was wearing goes with it: a token that outlived its
    // container is a bearer nobody is holding. It is read off the ledger rather
    // than passed in, so erasing a space (erase.ts) revokes the grant a call
    // minted in some other request.
    await bared(env, space, idOf(env.WORKBENCH, named(space.eid, person)))
    return true
  }

  /** Every member's container in the space, destroyed, those of members who
   * have since left included: every sandbox the space has lent. Its `lent`
   * rows go with the space's own row, which they die with. */
  let destroyedAll = async (env: Bound, space: S) => {
    let store = lendingOf(env)
    if (!env.WORKBENCH || !store) return false
    for (let { to, coder } of await lending(store, space.eid)) {
      if (coder) {
        let ns = env.CODER
        if (!ns) return false
        await retrying(env)(() =>
          ns.get(ns.idFromName(named(space.eid, to))).destroy()
        )
        await slept(store, space.eid, to)
      } else await destroyed(env, space, to)
    }
    return true
  }

  /** A person's workbench and retained snapshots, purged after their space's
   * owner confirms permanent deletion through the shared confirmation page. */
  let purgedAll = async (env: Bound, space: S) => {
    let store = lendingOf(env)
    let ns = env.WORKBENCH
    if (!ns || !store) return false
    for (let { to, link } of await lending(store, space.eid)) {
      let name = named(space.eid, to)
      // A linked machine's files may be in either kind of container.
      for (let of of link && env.CODER ? [ns, env.CODER] : [ns]) {
        await retrying(env)(() =>
          (of.get(of.idFromName(name)) as Box & { purge(): Promise<void> })
            .purge()
        )
      }
      await bared(env, space, idOf(ns, name))
    }
    return true
  }

  /** A store's workspace lives in its own container. Its commands wear no
   * person's workbench credential. */
  let storeWorkspace = async <T>(
    env: Bound & { STORE: Namespace },
    space: S,
    app: string,
    use: (workspace: Workspace) => Promise<T>,
  ): Promise<T> => {
    let ns = env.WORKBENCH
    if (!ns) throw refuse('workspace', NO_BOX)
    let id = named(space.eid, app)
    let now = () => env.CLOCK?.now() ?? Date.now()
    let no = host.refused(space, env, 0, new Date(now()))
    if (no) throw refuse('limit', no)
    await awake(env, space, app, now())
    let provider = cloudflareProvider(ns, {
      ephemeral: true,
      retry: retrying(env),
      clock: env.CLOCK,
      sleepError: (e) => caught(e, { request: 'store sandbox sleep', app }),
    })
    let spend = spending()
    spend.since = now()
    try {
      return await use((await provider.request!({ id })).workspace)
    } catch (error) {
      // A full pool started no container, so its wait is not the space's.
      if (error instanceof Error && error.message == POOL_BUSY) {
        spend.since = null
      }
      throw error
    } finally {
      await paid(
        spend,
        (seconds) => host.count(env, space, seconds, new Date(now())),
        now,
      )
    }
  }

  // The space says how long its machine's commands may run, not the machine.
  let timed = (ask: string, args: unknown[], seconds?: number | null) => {
    if (ask != 'startProcess' && ask != 'exec') return args
    let [command, opts] = args as [unknown, { timeout?: number } | undefined]
    let most = seconds ? seconds * 1000 : TIMEOUT
    let timeout = seconds ? most : Math.min(opts?.timeout ?? most, most)
    return [command, { ...opts, timeout }]
  }

  // How long a machine's request waits on a sandbox saving its files, inside
  // the 50 s the platform gives a request (@yaks/workerd/defects-runtime).
  let CLOSING = 25_000
  // And on one restoring them. A machine on older code can't tell a restore
  // from a lost call, so it is told only when the request is nearly over.
  let OPENING = 40_000

  /** A linked machine's sandbox in its space. It wears no grant, its awake
   * seconds are counted by its own object, and its place is one of the
   * machines' own, so it takes none from a member or an Operator. A call is
   * sent once: the machine knows whether it can be sent again. */
  let machineSandbox = async (
    env: Bound,
    space: S,
    { link, id, ask, args }: LinkedCall,
  ): Promise<unknown> => {
    let store = lendingOf(env)
    if (!env.WORKBENCH || !store) throw refuse('unavailable', NO_BOX)
    let to = linkedTo(space.eid, id)
    let at = { within: space.eid, to }
    let mine = await lentTo(store, space.eid, to)
    let own = space.compute
    // A sandbox stays with the class it was first lent from, which has its files.
    let coder = !!(mine ? mine.coder : own?.coder)
    let ns = coder ? env.CODER : env.WORKBENCH
    if (!ns) throw refuse('unavailable', NO_BOX)
    let box = ns.get(ns.idFromName(named(space.eid, to))) as Box & {
      bill(space: string): Promise<void>
      prepare(wait: number): Promise<void>
    }
    // Letting go is never refused for want of a plan or of seconds.
    if (ask == 'destroy') {
      if (!mine || mine.disposed) return null
      await elapsed('sandbox_wait', () => box.destroy(CLOSING), 'destroy')
      await disposeLinked(store, at, Date.now())
      return null
    }
    if (ask == 'restore') {
      if (!mine) throw refuse('missing', `this space keeps no sandbox ${id}`)
      if (mine.disposed) await disposeLinked(store, at, null)
      return null
    }
    if (mine?.disposed) {
      throw refuse('released', 'this sandbox was disposed of; restore it first')
    }
    if (!plans.paid(space) && own?.seconds == null) {
      throw refuse(
        'plan',
        `Sandboxes for a linked machine come with the Plus and Pro plans, ` +
          `and ${space.slug} is on ${plans.name(space)}.`,
      )
    }
    let now = env.CLOCK?.now() ?? Date.now()
    let no = host.refused(space, env, 0, new Date(now))
    if (no) throw refuse('limit', no)
    // A command may run for its whole ceiling after this call, so starting one
    // renews the place it holds; other calls renew it once half is spent.
    let starts = ask == 'startProcess' || ask == 'exec'
    let seconds = HELD + Math.max(0, (own?.command ?? 0) - TIMEOUT / 1000)
    let least = starts ? seconds - 30 : seconds / 2
    if (!mine || mine.until - now / 1000 <= least) {
      let group = own?.awake ?? plans.awake(space)
      let full = await holdLinked(
        store,
        { ...at, link, coder },
        { group, pool: coder ? plans.coders : plans.machines, seconds },
        now,
      )
      if (full == 'group') {
        throw refuse(
          'limit',
          `${space.slug}'s machine has ${group} sandboxes awake, as many as ` +
            `${own?.awake == null ? plans.name(space) : 'its allowance'} ` +
            `allows. Try again when one goes idle.`,
        )
      }
      if (full) throw refuse('unavailable', POOL_BUSY)
      await elapsed('sandbox_wait', () => box.bill(space.eid), 'bill')
    }
    // Apart from the call, so one told to ask again is known not to have run.
    if (ask != 'getState') {
      await elapsed('sandbox_wait', () => box.prepare(OPENING), 'prepare')
    }
    return await elapsed(
      'sandbox_wait',
      () => answered(box, ask, timed(ask, args, own?.command)),
      ask,
    )
  }

  let linkedBox = async (env: Bound, container: string) => {
    let store = lendingOf(env)
    if (!store) return
    for (
      let { within, to, link, coder } of await linkedAwake(
        store,
        env.CLOCK?.now(),
      )
    ) {
      let ns = coder ? env.CODER : env.WORKBENCH
      if (ns && idOf(ns, named(within!, to)) == container) {
        return { link: link!, space: within! }
      }
    }
  }

  return {
    awake,
    signed,
    lent,
    swapped,
    bench,
    workbench,
    destroyed,
    destroyedAll,
    purgedAll,
    storeWorkspace,
    machineSandbox,
    linkedBox,
  }
}
