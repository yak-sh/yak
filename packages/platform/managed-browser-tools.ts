// The managed browser tools: list a space's saved sign-ins, open a browser
// signed in through one, and act in it. A host lends the sign-ins and the
// browser; who may open one and what to do next are said here.
import type { BrowserNext, Download } from '@yaks/browser'
import { extensionAddress } from '@yaks/browser/machine-wire'
import type { Site } from '@yaks/browser/site'
import { known, knownAll, knownIn } from '@yaks/connections'
import type { Reach as Connecting } from '@yaks/connections/reach'
import { type Bundle, type Comp, mint } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { line } from '@yaks/query'
import { refuse } from '@yaks/tools/arguments'
import {
  CallError,
  commandRef,
  type RefusalText,
  refusalWords,
} from '@yaks/tools/errors'
import { saying } from '@yaks/tools/value'
import { comp } from './connection-reads.ts'
import type { Directory } from './directory-client.ts'
import type { Space } from './directory-types.ts'
import { apex, type Host, url } from './host.ts'
import {
  browserId,
  browserRevision,
  extensionLogin,
  extensionRun,
} from './managed-browser-identity.ts'
import { PILOT_ID } from './managed-browser-pilot.ts'
import { browserSite, browserSiteTitle } from './managed-browser-sites.ts'
import {
  type BrowserMachine,
  type Command,
  command,
  type Lease,
  type Principal,
} from './managed-browser-wire.ts'
import { attachmentId, type KeptFile as File } from './space-file.ts'
import { chatPath, manageAt } from './routes.ts'
import type { Reach } from './tool-reach.ts'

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

/** What a host lends these tools for one caller. */
export type Browsing = {
  person: string
  site: Host
  directory: Pick<Directory, 'read'>
  /** whether this host runs browsers at all */
  available: boolean
  /** the invocation a run is recorded under */
  call?: string
  /** the agent calling in this space, null where it may open no browser */
  agent: (space: Space) => string | null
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
  machine: (space: Space) => Promise<BrowserMachine | undefined>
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
  keep: (space: Space, file: Download) => Promise<File>
}

/** What a host lends, as the tools' `reach` option. */
export type Browsed = { browsers: Browsing }

type Lent = Pick<Reach, 'space'> & Pick<Connecting, 'connections'> & Browsed

let signInAdvice = async (
  { browsers: host, connections }: Lent,
  space: Space,
  requested?: unknown,
) => {
  let { read } = connections.ctx.graph
  let page = manageAt(space.slug, 'connections', host.site)
  let rows = await host.directory.read(
    line`.connection.owner=${space.eid}&.fields=connection.integration`,
  )
  let named = (row: Bundle) => String(comp(row, 'connection').integration ?? '')
  let integrations = await knownAll(
    read,
    [...new Set(rows.map(named))].filter(Boolean),
  )
  let sites = rows.flatMap((row) => {
    let name = named(row)
    return name != PILOT_ID &&
        browserSite(name, apex(host.site), knownIn(integrations, name))
      ? [{ name, eid: row.entity.eid }]
      : []
  })
  let exact = sites.find(({ eid }) => eid == requested)
  let shown = exact ? [exact] : sites
  let choices = await Promise.all(shown.map(async ({ name, eid }) => {
    let title = browserSiteTitle(name, (await known(read, name))?.title)
    return `${title} (${page}?detail=${encodeURIComponent(eid)})`
  }))
  let directions = choices.length
    ? `Ask an owner to open ${
      choices.join(' or ')
    } in Connections and save the sign-in details.`
    : `Ask an owner to open Connections (${page}) and save the site’s sign-in details.`
  let [one] = shown
  let retry = shown.length == 1
    ? commandRef('browser_start', { space: space.slug, connection: one.eid })
    : refusalWords(
      commandRef('browser_connections', { space: space.slug }),
      ' and pass the returned connection and the same space to ',
      commandRef('browser_start'),
    )
  return refusalWords(`${directions} Then call `, retry, '.')
}

let browserOn = async ({ space: enter, browsers: host }: Lent, args: Comp) => {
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

let browserFor = async (reach: Lent, args: Comp, start = false) => {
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
    let login: BrowserLogin = extensionLogin(host.site, principal)
    return { ...at, login }
  }
  if (start) await host.migrate(space.eid)
  let login = browserId(args.connection)
    ? await host.login(args.connection, principal)
    : args.connection == null
    ? (await host.logins(principal)).find(({ name }) => name == PILOT_ID)
    : undefined
  if (!login) {
    throw new CallError(
      'missing',
      'No saved sign-in for this browser connection.',
      await signInAdvice(reach, space, args.connection),
    )
  }
  return { ...at, login }
}

let recovery = (
  site: Host,
  space: Space,
  connection: string,
  run: string,
  restore = false,
  extension?: string,
) => {
  let target = { space: space.slug, connection }
  let status = commandRef('browser_act', {
    ...target,
    run,
    action: { kind: 'status' },
  })
  let start = commandRef(
    'browser_start',
    extension
      ? { space: space.slug, extension }
      : { ...target, ...restore ? { restore } : {} },
  )
  let connections = manageAt(space.slug, 'connections', site)
  let operator = url(site, chatPath(space.slug))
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

// A file a page offered, kept as an Operator attachment of the person who
// asked: what the conversation, library_add and an app command taking a file
// read it by.
let keptDownload = async (host: Browsing, space: Space, file: unknown) => {
  let kept = await host.keep(space, file as Download)
  return {
    attachment: attachmentId(kept),
    name: kept.name,
    type: kept.mime,
    size: kept.size,
  }
}

/** The managed browser tools. */
export let runs = (_host: unknown, { reach }: { reach: Lent }): Runs => ({
  browser_connections: async (asked) => {
    let host = reach.browsers
    let { space, principal } = await browserOn(reach, argsOf(asked))
    await host.migrate(space.eid)
    let connections = (await host.logins(principal)).map(
      ({ connection, name }) => ({ connection, site: name }),
    )
    return saying(
      connections.length
        ? connections.map(({ site, connection }) => `${site} · ${connection}`)
          .join('\n')
        : refusalWords(await signInAdvice(reach, space)).text,
      { ...connections[0], connections },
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
      host.site,
      space,
      connection,
      lease.id,
      restore,
      lease.extension,
    )
    let run = await valid(host.start(lease, login.site, restore), advice)
    await host.watched(lease)
    // The words name the run: a caller reading only them must still close it.
    let named = `Its run is ${lease.id}: pass it to browser_act.`
    return saying(
      run.mode == 'challenge'
        ? `Waiting for sign-in or verification. ${advice.verify.text}`
        : login.row
        ? `Browser opened and signed in. ${named}`
        : `Browser opened with the extension loaded. ${named} Open its side panel with action {kind:"extension"}.`,
      {
        run: lease.id,
        connection,
        ...machine ? { machine: machine.id } : {},
        ...run,
      },
    )
  },
  browser_act: async (asked) => {
    let args = argsOf(asked), host = reach.browsers
    let { space, login, principal } = await browserFor(reach, args)
    let connection = browserId(args.connection)
      ? args.connection
      : login.connection
    let action = command(args.action)
    let { run } = args
    if (!action || !browserId(run)) {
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
    let advice = recovery(host.site, space, connection, run)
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
    let kept = file ? await keptDownload(host, space, file) : undefined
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
