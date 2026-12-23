import {
  command,
  type Lease,
  type Principal,
} from '@yaks/platform/managed-browser-wire'
import { PILOT_ID } from '@yaks/platform/managed-browser-pilot'
import type { BrowserNext, Download } from '@yaks/browser'
import { fromBase64 } from '@yaks/fp'
import { apex, url } from '@yaks/platform/host'
import {
  browserSite,
  browserSiteTitle,
} from '@yaks/platform/managed-browser-sites'
import { chatPath, manageAt } from '@yaks/platform/routes'
import { known, knownAll, knownIn } from '@yaks/connections'
import { line } from '@yaks/query'
import { CallError } from '@yaks/tools/errors'
import { ctxOf } from './connections.ts'
import { comp } from '@yaks/platform/connection-reads'
import type { Space } from '@yaks/platform/directory-types'
import { mint } from '@yaks/graph'
import { caught } from '@yaks/workerd/defects'
import { browserMachine } from './browser-machines.ts'
import { extensionAddress } from '@yaks/browser/machine-wire'
import { activityViewer } from './stream.ts'
import {
  browserId,
  browserLogin,
  browserLogins,
  browserRevision,
  callBrowser,
  extensionLogin,
  extensionRun,
  migrateBrowserSignIns,
  viewerRef,
} from './managed-browser.ts'
import { type Ctx, inSpace } from './tool.ts'
import { refuse } from '@yaks/tools/arguments'
import type { Row } from './tool-words.ts'

let connectionList = (space: Space) =>
  `browser_connections ${JSON.stringify({ space: space.slug })}`

let signInAdvice = async (ctx: Ctx, space: Space, requested?: unknown) => {
  let page = manageAt(space.slug, 'connections', ctx.env)
  let rows = await ctx.dir.read(
    line`.connection.owner=${space.eid}&.fields=connection.integration`,
  )
  let named = (row: (typeof rows)[number]) =>
    String(comp(row, 'connection').integration ?? '')
  let integrations = await knownAll(
    ctxOf(ctx.env).graph.read,
    [...new Set(rows.map(named))].filter(Boolean),
  )
  let sites = rows.flatMap((row) => {
    let name = named(row)
    return name != PILOT_ID &&
        browserSite(name, apex(ctx.env), knownIn(integrations, name))
      ? [{ name, eid: row.entity.eid }]
      : []
  })
  let exact = sites.find(({ eid }) => eid == requested)
  let shown = exact ? [exact] : sites
  let choices = await Promise.all(shown.map(async ({ name, eid }) => {
    let title = browserSiteTitle(
      name,
      (await known(ctxOf(ctx.env).graph.read, name))?.title,
    )
    return `${title} (${page}?detail=${encodeURIComponent(eid)})`
  }))
  let directions = choices.length
    ? `Ask an owner to open ${
      choices.join(' or ')
    } in Connections and save the sign-in details.`
    : `Ask an owner to open Connections (${page}) and save the site’s sign-in details.`
  let [one] = shown
  let retry = shown.length == 1
    ? `browser_start ${
      JSON.stringify({ space: space.slug, connection: one.eid })
    }`
    : `${
      connectionList(space)
    } and pass the returned connection and the same space to browser_start`
  return `${directions} Then call ${retry}.`
}

let browserOn = async (ctx: Ctx, args: Record<string, unknown>) => {
  let { space } = await inSpace(ctx, args)
  let who = ctx.who
  if (space.trashed) {
    throw refuse(
      'unavailable',
      'Restore this space before opening a browser in it.',
    )
  }
  if (!ctx.env.MANAGED_BROWSER || !ctx.env.SESSION_SECRET) {
    throw refuse(
      'unavailable',
      'This deployment has no managed browser service. Use another research tool.',
    )
  }
  let agent =
    who?.via == 'session' && who.actor == space.eid && who.agent == 'operator'
      ? `operator:${space.eid}`
      : who?.grant && who.via != 'session'
      ? `${who.via}:${who.grant}`
      : null
  if (!browserId(ctx.call) || !agent || ctx.app) {
    throw refuse(
      'access',
      'Open a managed browser from the space’s Operator or your agent.',
    )
  }
  let principal: Principal = {
    person: ctx.person,
    space: space.eid,
    agent,
    conversation: who?.agent == 'operator'
      ? who.instrument ?? ''
      : ctx.activity?.kind == 'unavailable'
      ? ''
      : ctx.activity?.group ?? '',
  }
  return { principal, space }
}

let browserFor = async (
  ctx: Ctx,
  args: Record<string, unknown>,
  start = false,
) => {
  let { principal, space } = await browserOn(ctx, args)
  // An extension run signs in to nothing: browser_start names only the
  // build, and browser_act the reference it returned.
  if (
    start
      ? args.connection == null && args.extension != null
      : args.connection == extensionRun(principal)
  ) return { login: extensionLogin(ctx.env, principal), principal, space }
  if (start) await migrateBrowserSignIns(ctx.env, space.eid)
  let login = browserId(args.connection)
    ? await browserLogin(ctx.env, args.connection, principal)
    : args.connection == null
    ? (await browserLogins(ctx.env, principal)).find(({ name }) =>
      name == PILOT_ID
    )
    : undefined
  if (!login) {
    throw new CallError(
      'missing',
      'No saved sign-in for this browser connection.',
      await signInAdvice(ctx, space, args.connection),
    )
  }
  return { login, principal, space }
}

let string = (description: string) => ({ type: 'string', description })
let space = string(
  'The space that owns the connection and pays for the browser.',
)

let recovery = (
  ctx: Ctx,
  space: Space,
  connection: string,
  run: string,
  restore = false,
  extension?: string,
) => {
  let target = { space: space.slug, connection }
  let status = `browser_act ${
    JSON.stringify({ ...target, run, action: { kind: 'status' } })
  }`
  let start = `browser_start ${
    JSON.stringify(
      extension
        ? { space: space.slug, extension }
        : { ...target, ...restore ? { restore } : {} },
    )
  }`
  let connections = manageAt(space.slug, 'connections', ctx.env)
  let operator = url(ctx.env, chatPath(space.slug))
  return {
    connection: `Ask an owner to open Connections (${connections}?detail=${
      encodeURIComponent(connection)
    }), check and save the sign-in details, then retry with ${start}.`,
    verify:
      `Ask the person to open the Operator (${operator}), find this run in Connected agents, select Take over, finish signing in or verifying on the site, and select Hand back. Then call ${status} and continue when mode is agent.`,
    status: `Wait for the browser to be ready, then call ${status}.`,
    restart:
      `If you still need the browser, call ${start} and use its new run reference.`,
  } satisfies Record<BrowserNext, string>
}

let valid = async <T>(
  work: Promise<
    { value: T | null; refusal: string | null; next?: BrowserNext }
  >,
  advice: Record<BrowserNext, string>,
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

/** A file a page offered, kept as an Operator attachment of the person who
 * asked: what the conversation, library_add and an app command taking a file
 * read it by. */
let keptDownload = async (ctx: Ctx, space: Space, file: unknown) => {
  let { name, type, base64 } = file as Download
  let { keepFile } = await import('./operator-channels.ts')
  let { attachmentId } = await import('@yaks/platform/operator-files')
  let { resultDoor } = await import('./build-door.ts')
  let kept = await keepFile(ctx.env, space, name, type, fromBase64(base64))
  await resultDoor(ctx.env, space, ctx.person, 'file', {
    file: kept,
    source: ctx.call,
  })
  return {
    attachment: attachmentId(kept),
    name: kept.name,
    type: kept.mime,
    size: kept.size,
  }
}

export let managedBrowserTools: Row[] = [
  {
    name: 'browser_connections',
    readOnly: true,
    input: { type: 'object', properties: { space } },
    run: async (ctx, args) => {
      let { space, principal } = await browserOn(ctx, args)
      await migrateBrowserSignIns(ctx.env, space.eid)
      let connections = (await browserLogins(ctx.env, principal)).map(
        ({ row, name }) => ({ connection: row.entity.eid, site: name }),
      )
      return {
        space,
        text: connections.length
          ? connections.map(({ site, connection }) => `${site} · ${connection}`)
            .join('\n')
          : await signInAdvice(ctx, space),
        value: { ...connections[0], connections },
      }
    },
  },
  {
    name: 'browser_start',
    openWorld: true,
    destructive: false,
    input: {
      type: 'object',
      properties: {
        space,
        connection: string(
          'Connection reference from browser_connections. Leave it out with extension to sign in to no site.',
        ),
        restore: {
          type: 'boolean',
          description:
            'start from the sign-in state kept from an earlier run, and keep this run’s for up to seven days',
        },
        extension: string(
          'An https address of a ZIP of an unpacked extension build to load. Needs a browser machine registered to the space. Without connection, the run signs in to no site and its tabs reach only yaks.app. browser_act {kind:"extension"} opens its side panel, or {kind:"extension",path} another of its pages.',
        ),
      },
    },
    run: async (ctx, args) => {
      let { space, login, principal } = await browserFor(ctx, args, true)
      let { connection } = login
      let machine = await browserMachine(ctx.env, ctx.dir, space)
      if (args.extension != null && !extensionAddress(args.extension)) {
        throw refuse(
          'arguments',
          'Give the extension build as an https address of its ZIP.',
        )
      }
      if (args.extension != null && !machine) {
        throw refuse(
          'unavailable',
          'Loading an extension needs a browser machine registered to the space. Register one with machine_register, or start without extension.',
        )
      }
      let lease: Lease = {
        ...principal,
        connection,
        revision: browserRevision(connection, principal),
        integration: login.name,
        remember: args.restore === true,
        call: ctx.call!,
        id: mint(),
        machine,
        ...args.extension ? { extension: args.extension as string } : {},
      }
      let advice = recovery(
        ctx,
        space,
        connection,
        lease.id,
        lease.remember,
        lease.extension,
      )
      let run = await valid(
        callBrowser(ctx.env, connection, (browser) =>
          browser.start(
            lease,
            login.site,
            args.restore === true,
          )),
        advice,
      )
      if (ctx.activity) {
        await activityViewer(
          ctx.env,
          ctx.person,
          lease.call,
          await viewerRef(ctx.env, lease),
        )
          .catch((error) =>
            caught(error, {
              request: 'attach managed browser viewer',
              space: space.slug,
            })
          )
      }
      return {
        space,
        text: run.mode == 'challenge'
          ? `Waiting for sign-in or verification. ${advice.verify}`
          : login.row
          ? 'Browser opened and signed in.'
          : 'Browser opened with the extension loaded. Open its side panel with browser_act {kind:"extension"}.',
        value: {
          run: lease.id,
          connection,
          ...lease.machine ? { machine: lease.machine.id } : {},
          ...run,
        },
      }
    },
  },
  {
    name: 'browser_act',
    openWorld: true,
    destructive: true,
    input: {
      type: 'object',
      required: ['run', 'action'],
      properties: {
        space,
        run: string('Run reference from browser_start.'),
        connection: string('Connection reference returned by browser_start.'),
        action: {
          type: 'object',
          description: 'one action: its kind and what that kind takes',
        },
      },
    },
    run: async (ctx, args) => {
      let { space, login, principal } = await browserFor(ctx, args)
      let connection = browserId(args.connection)
        ? args.connection
        : login.connection
      let action = command(args.action)
      if (!action || !browserId(args.run)) {
        throw refuse(
          'arguments',
          'Action refused. Use the run reference from browser_start and one of the documented browser_act actions.',
        )
      }
      let run = args.run
      let advice = recovery(ctx, space, connection, run)
      let { image, file, ...value } = await valid(
        callBrowser(
          ctx.env,
          connection,
          (browser) => browser.act(principal, run, action),
          ['status', 'observe', 'close'].includes(action.kind),
        ),
        advice,
      )
      let kept = file ? await keptDownload(ctx, space, file) : undefined
      if (kept) value.file = kept
      let text = kept
        ? `Downloaded ${kept.name} (${kept.type}, ${kept.size} bytes) as attachment ${kept.attachment}. library_add, sandbox_write and an app command taking a file read it by that id.`
        : value.mode == 'challenge'
        ? `Waiting for sign-in or verification. ${advice.verify}`
        : value.mode == 'person'
        ? `Under human control. ${advice.status}`
        : value.mode == 'signing-in'
        ? `Signing in. ${advice.status}`
        : typeof value.text == 'string' && value.text
        ? value.text
        : `Browser: ${value.mode}.`
      return {
        space,
        text,
        value,
        ...typeof image == 'string'
          ? { images: [{ data: image, mime_type: 'image/jpeg' }] }
          : {},
      }
    },
  },
]
