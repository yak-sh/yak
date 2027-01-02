// The managed browser tools: list a space's saved sign-ins, open a browser
// signed in through one, and act in it. A host lends the sign-ins and the
// browser; who may open one and what to do next are said here.
import type { BrowserNext, Download } from '@yaks/browser'
import { extensionAddress } from '@yaks/browser/machine-wire'
import type { Site } from '@yaks/browser/site'
import { type Bundle, type Comp, mint } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { refuse } from '@yaks/tools/arguments'
import {
  CallError,
  commandRef,
  type RefusalText,
  refusalWords,
} from '@yaks/tools/errors'
import { saying } from '@yaks/tools/value'
import {
  browserId,
  browserRevision,
  extensionLogin,
  extensionRun,
} from './managed-identity.ts'
import { PILOT_ID } from './managed-pilot.ts'
import { browserSite, browserSiteTitle } from './managed-sites.ts'
import {
  type BrowserMachine,
  type Command,
  command,
  type Lease,
  type Principal,
} from './managed-wire.ts'

/** A saved sign-in a browser can open with. */
export type BrowserLogin = {
  connection: string
  /** its connection, none for a run that signs in to nothing */
  row: Bundle | undefined
  site: Site
  name: string
}

/** What a browser answers: the run's state, or why it refused. */
export type BrowserAnswer = {
  value: Record<string, unknown> | null
  refusal: string | null
  next?: BrowserNext
}

/** What these tools read of the space a browser opens in; a host's own row
 * for it carries more. */
export type Space = { eid: string; slug: string; trashed?: unknown }

/** A connection of a space, with what is known of the service it reaches
 * (@yaks/connections). */
export type Enrolled = {
  connection: string
  /** its integration's name */
  name: string
  /** whether it keeps a username and a password for an integration this
   * space made, whose browser section its owner may set */
  enrollable?: boolean
  integration?: {
    title?: string
    browser?: unknown
    hosts: readonly string[]
  }
}

/** A file kept as an attachment of the caller's. */
export type Kept = {
  attachment: string
  name: string
  type: string
  size?: number
}

/** What a host lends these tools for one caller. */
export type Browsing<S extends Space = Space> = {
  person: string
  /** the hostname the platform answers at */
  apex: string
  /** the space's connections, to say which sites can be signed in to */
  enrolled: (space: S) => Promise<Enrolled[]>
  /** the pages of the space a refusal sends a person to, as addresses */
  pages: (space: S) => { connections: string; operator: string }
  /** whether this host runs browsers at all */
  available: boolean
  /** the invocation a run is recorded under */
  call?: string
  /** the agent calling in this space, null where it may open no browser */
  agent: (space: S) => string | null
  /** the conversation the agent is calling from, empty where unknown */
  conversation: string
  /** bring a space's older sign-ins up to date before they are read */
  migrate: (space: string) => Promise<unknown>
  login: (
    connection: string,
    who: Principal,
  ) => Promise<BrowserLogin | undefined>
  logins: (who: Principal) => Promise<BrowserLogin[]>
  /** a browser machine registered to the space */
  machine: (space: S) => Promise<BrowserMachine | undefined>
  start: (
    lease: Lease,
    site: Site,
    restore: boolean,
  ) => Promise<BrowserAnswer>
  /** `replayable` where asking twice changes nothing */
  act: (
    connection: string,
    who: Principal,
    run: string,
    action: Command,
    replayable: boolean,
  ) => Promise<BrowserAnswer>
  /** show the run in the caller's own conversation */
  watched: (lease: Lease) => Promise<unknown>
  /** keep a file a page offered as an attachment of the caller's */
  keep: (space: S, file: Download) => Promise<Kept>
}

/** What a host lends, as the tools' `reach` option. */
export type Browsed<S extends Space = Space> = { browsers: Browsing<S> }

type Lent<S extends Space = Space> = Browsed<S> & {
  /** the space the arguments name, refused where the caller may not enter */
  space: (args: Comp) => Promise<{ space: S }>
}

/** The space's connections that keep a username and password for a site no
 * browser knows how to sign in to yet. */
let unenrolled = async <S extends Space>(host: Browsing<S>, space: S) =>
  (await host.enrolled(space)).filter((at) =>
    at.enrollable && !browserSite(at.name, host.apex, at.integration)
  )

let enrollAdvice = (waiting: Enrolled[]) =>
  refusalWords(
    `The username and password are saved for ${
      waiting.map(({ name, connection }) => `${name} (${connection})`)
        .join(', ')
    }, so nobody needs to enter or approve them again. What is missing is the integration’s browser section, which says where the site’s pages and sign-in form are. An owner’s agent adds it with `,
    commandRef('integration_set'),
    ', its browser naming the origin, pages, login and signedIn. To read a sign-in form first, name only origin and pages: ',
    commandRef('browser_start'),
    ' then opens the site without signing in.',
  )

let signInAdvice = async <S extends Space>(
  { browsers: host }: Lent<S>,
  space: S,
  requested?: unknown,
) => {
  let page = host.pages(space).connections
  let sites = (await host.enrolled(space)).filter((at) =>
    at.name != PILOT_ID && browserSite(at.name, host.apex, at.integration)
  )
  let exact = sites.find(({ connection }) => connection == requested)
  let shown = exact ? [exact] : sites
  let choices = shown.map(({ name, connection, integration }) =>
    `${browserSiteTitle(name, integration?.title)} (${page}?detail=${
      encodeURIComponent(connection)
    })`
  )
  let directions = choices.length
    ? `Ask an owner to open ${
      choices.join(' or ')
    } in Connections and save the sign-in details.`
    : `Ask an owner to open Connections (${page}) and save the site’s sign-in details.`
  let [one] = shown
  let retry = shown.length == 1
    ? commandRef('browser_start', {
      space: space.slug,
      connection: one.connection,
    })
    : refusalWords(
      commandRef('browser_connections', { space: space.slug }),
      ' and pass the returned connection and the same space to ',
      commandRef('browser_start'),
    )
  return refusalWords(`${directions} Then call `, retry, '.')
}

let browserOn = async <S extends Space>(
  { space: enter, browsers: host }: Lent<S>,
  args: Comp,
) => {
  let { space } = await enter(args)
  if (space.trashed) {
    throw refuse(
      'unavailable',
      'Restore this space before opening a browser in it.',
    )
  }
  if (!host.available) {
    throw refuse(
      'unavailable',
      'This deployment has no managed browser service. Use another research tool.',
    )
  }
  let agent = host.agent(space)
  if (!browserId(host.call) || !agent) {
    throw refuse(
      'access',
      'Open a managed browser from the space’s Operator or your agent.',
    )
  }
  let principal: Principal = {
    person: host.person,
    space: space.eid,
    agent,
    conversation: host.conversation,
  }
  return { principal, space, call: host.call }
}

// A tool run reference routes to its connection's object. The object still
// checks the run ID and the caller's person, space, agent and conversation.
let runReference = (id: string, connection: string) => `${id}:${connection}`

let runOf = (ref: unknown) => {
  if (typeof ref != 'string') return
  let [id, connection, extra] = ref.split(':', 3)
  if (
    browserId(id) && extra == null &&
    (connection == null || browserId(connection))
  ) {
    return { id, connection }
  }
}

let browserFor = async <S extends Space>(
  reach: Lent<S>,
  args: Comp,
  start = false,
) => {
  let host = reach.browsers
  let at = await browserOn(reach, args)
  let { principal, space } = at
  // An extension run signs in to nothing: browser_start names only the
  // build, and browser_act the reference it returned.
  if (
    start
      ? args.connection == null && args.extension != null
      : args.connection == extensionRun(principal)
  ) {
    let login: BrowserLogin = extensionLogin(host.apex, principal)
    return { ...at, login }
  }
  if (start) await host.migrate(space.eid)
  let login = browserId(args.connection)
    ? await host.login(args.connection, principal)
    : args.connection == null
    ? (await host.logins(principal)).find(({ name }) => name == PILOT_ID)
    : undefined
  if (!login) {
    let waiting = (await unenrolled(host, space))
      .filter(({ connection }) => connection == args.connection)
    if (waiting.length) {
      throw new CallError(
        'missing',
        'The browser has no sign-in form set up for this connection’s website.',
        enrollAdvice(waiting),
      )
    }
    throw new CallError(
      'missing',
      'No saved sign-in for this browser connection.',
      await signInAdvice(reach, space, args.connection),
    )
  }
  return { ...at, login }
}

let recovery = (
  pages: { connections: string; operator: string },
  space: Space,
  connection: string,
  run: string,
  restore = false,
  extension?: string,
  routed = false,
) => {
  let target = { space: space.slug, connection }
  let status = commandRef('browser_act', {
    space: space.slug,
    ...(routed ? { run: runReference(run, connection) } : { run, connection }),
    action: { kind: 'status' },
  })
  let start = commandRef(
    'browser_start',
    extension
      ? { space: space.slug, extension }
      : { ...target, ...restore ? { restore } : {} },
  )
  let { connections, operator } = pages
  return {
    connection: refusalWords(
      `Ask an owner to open Connections (${connections}?detail=${
        encodeURIComponent(connection)
      }), check and save the sign-in details, then retry with `,
      start,
      '.',
    ),
    verify: refusalWords(
      `Ask the person to open the Operator (${operator}), find this run in Connected agents, select Take over, finish signing in or verifying on the site, and select Hand back. Then call `,
      status,
      ' and continue when mode is agent.',
    ),
    status: refusalWords(
      'Wait for the browser to be ready, then call ',
      status,
      '.',
    ),
    restart: refusalWords(
      'If you still need the browser, call ',
      start,
      ' and use its new run reference.',
    ),
  } satisfies Record<BrowserNext, RefusalText>
}

let valid = async (
  work: Promise<BrowserAnswer>,
  advice: Record<BrowserNext, RefusalText>,
) => {
  let { value, refusal, next } = await work
  if (value) return value
  if (refusal) {
    throw new CallError('conflict', refusal, next && advice[next])
  }
  throw new CallError(
    'conflict',
    'Browser unavailable. The browser service returned no run state.',
    advice.restart,
  )
}

/** The managed browser tools. */
export let runs = <S extends Space>(
  _host: unknown,
  { reach }: { reach: Lent<S> },
): Runs => ({
  browser_connections: async (asked) => {
    let host = reach.browsers
    let { space, principal } = await browserOn(reach, argsOf(asked))
    await host.migrate(space.eid)
    let connections = (await host.logins(principal)).map(
      ({ connection, name }) => ({ connection, site: name }),
    )
    let waiting = await unenrolled(host, space)
    let listed = connections.map(({ site, connection }) =>
      `${site} · ${connection}`
    ).join('\n')
    return saying(
      [listed, waiting.length ? enrollAdvice(waiting).text : '']
        .filter(Boolean).join('\n\n') ||
        (await signInAdvice(reach, space)).text,
      {
        ...connections[0],
        connections,
        ...waiting.length
          ? {
            unenrolled: waiting.map(({ connection, name }) => ({
              connection,
              integration: name,
            })),
          }
          : {},
      },
    )
  },
  browser_start: async (asked) => {
    let args = argsOf(asked), host = reach.browsers
    let { space, login, principal, call } = await browserFor(reach, args, true)
    let { connection } = login
    let machine = await host.machine(space)
    if (args.extension != null && !extensionAddress(args.extension)) {
      throw refuse(
        'arguments',
        'Give the extension build as an https address of its ZIP.',
      )
    }
    if (args.extension != null && !machine) {
      throw refuse(
        'unavailable',
        refusalWords(
          'Loading an extension needs a browser machine registered to the space. Register one with ',
          commandRef('machine_register'),
          ', or start without extension.',
        ),
      )
    }
    let restore = args.restore === true
    let lease: Lease = {
      ...principal,
      connection,
      revision: browserRevision(connection, principal),
      integration: login.name,
      remember: restore,
      call,
      id: mint(),
      machine,
      ...args.extension ? { extension: String(args.extension) } : {},
    }
    let advice = recovery(
      host.pages(space),
      space,
      connection,
      lease.id,
      restore,
      lease.extension,
      true,
    )
    let run = await valid(host.start(lease, login.site, restore), advice)
    await host.watched(lease)
    let reference = runReference(lease.id, connection)
    let named = `It runs on ${
      machine
        ? 'the space’s registered browser machine'
        : 'the cloud browser, since no registered browser machine here belongs to a current owner of the space'
    }. Run: ${reference}. Connection: ${connection}. Pass run and space (${space.slug}) to browser_act.`
    return saying(
      run.mode == 'challenge'
        ? `Waiting for sign-in or verification. ${named} ${advice.verify.text}`
        : login.row
        ? login.site.login
          ? `Browser opened and signed in. ${named}`
          : `Browser opened without signing in: the integration’s browser section names no login. ${named}`
        : `Browser opened with the extension loaded. ${named} Open its side panel with action {kind:"extension"}.`,
      {
        ...run,
        run: reference,
        connection,
        ...machine ? { machine: machine.id } : {},
      },
    )
  },
  browser_act: async (asked) => {
    let args = argsOf(asked), host = reach.browsers
    let action = command(args.action)
    let reference = runOf(args.run)
    if (!action || !reference) {
      throw refuse(
        'arguments',
        refusalWords(
          'Action refused. Use the run reference from ',
          commandRef('browser_start'),
          ' and one of the documented ',
          commandRef('browser_act'),
          ' actions.',
        ),
      )
    }
    let { id: run, connection: routed } = reference
    if (routed && args.connection != null && args.connection != routed) {
      throw refuse(
        'arguments',
        'The connection does not match the run. Omit connection and use the run reference from browser_start.',
      )
    }
    let { space, login: { connection }, principal } = await browserFor(reach, {
      ...args,
      connection: routed ?? args.connection,
    })
    let advice = recovery(
      host.pages(space),
      space,
      connection,
      run,
      false,
      undefined,
      !!routed,
    )
    let { image, file, ...state } = await valid(
      host.act(
        connection,
        principal,
        run,
        action,
        ['status', 'observe', 'close'].includes(action.kind),
      ),
      advice,
    )
    // A file the page offered is kept as an attachment of the person who
    // asked: what the conversation, library_add and an app command taking a
    // file read it by.
    let kept = file ? await host.keep(space, file as Download) : undefined
    let value = { ...state, ...kept ? { file: kept } : {} }
    let text = kept
      ? `Downloaded ${kept.name} (${kept.type}, ${kept.size} bytes) as attachment ${kept.attachment}. library_add, sandbox_write and an app command taking a file read it by that id.`
      : state.mode == 'challenge'
      ? `Waiting for sign-in or verification. ${advice.verify.text}`
      : state.mode == 'person'
      ? `Under human control. ${advice.status.text}`
      : state.mode == 'signing-in'
      ? `Signing in. ${advice.status.text}`
      : typeof state.returned == 'string'
      ? `The website sent the person back to ${state.returned}. The browser did not open it.\n\n${
        state.text ?? ''
      }`
      : typeof state.text == 'string' && state.text
      ? state.text
      : `Browser: ${state.mode}.`
    let [said] = saying(text, value)
    return [
      typeof image == 'string'
        ? {
          ...said,
          output: { value, images: [{ data: image, mime_type: 'image/jpeg' }] },
        }
        : said,
    ]
  },
})
