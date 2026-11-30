import {
  command,
  type Lease,
  type Principal,
} from '@yaks/platform/managed-browser-wire'
import { PILOT_ID, pilotIn } from '@yaks/platform/managed-browser-pilot'
import { apex } from '@yaks/platform/host'
import {
  browserLoginAnchor,
  browserSite,
  browserSiteTitle,
} from '@yaks/platform/managed-browser-sites'
import { manageAt } from '@yaks/platform/routes'
import { known } from '@yaks/connections'
import { line } from '@yaks/query'
import { CallError } from '@yaks/tools/errors'
import { comp, ctxOf } from './connections.ts'
import type { Space } from './directory.ts'
import { mint } from '@yaks/graph'
import { caught } from './defects.ts'
import { activityViewer } from './stream.ts'
import {
  browserAt,
  browserId,
  browserLogin,
  browserLogins,
  type Login,
  loginReady,
  pilotLogin,
  viewerRef,
} from './managed-browser.ts'
import { type Ctx, inSpace, refuse } from './tool.ts'
import type { Row } from './tool-words.ts'

let connectionList = (space: Space) =>
  `browser_connections ${JSON.stringify({ space: space.slug })}`

let grantAdvice = async (ctx: Ctx, space: Space, requested?: unknown) => {
  let page = manageAt(space.slug, 'connections', ctx.env)
  let agent = ctx.who?.agent ?? 'the connected agent'
  let rows = await ctx.dir.read(
    line`.connection.owner=${space.eid}&.fields=connection.integration`,
  )
  let sites = rows.flatMap((row) => {
    let name = String(comp(row, 'connection').integration ?? '')
    return name != PILOT_ID && browserSite(name, apex(ctx.env))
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
    return `“Agent browser access to ${title}” (${page}#${
      browserLoginAnchor(eid)
    })`
  }))
  let directions = choices.length
    ? `Ask the space owner to open ${
      choices.join(' or ')
    } on the space’s Connections page, choose ${agent} under Agent, and click Grant access. Save the site’s sign-in details first if the page asks.`
    : `Ask the space owner to open the space’s Connections page (${page}), connect the site they need, and open its Agent browser access section. For the test account, open Browser sign-in (${page}#${browserLoginAnchor()}). Choose ${agent} under Agent and click Grant access.`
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
  if (!pilotIn(space) || space.trashed) {
    throw refuse(
      'unavailable',
      'Managed browsing is unavailable in this space. Choose a space with managed browsing enabled.',
    )
  }
  if (!ctx.env.MANAGED_BROWSER || !ctx.env.SESSION_SECRET) {
    throw refuse(
      'unavailable',
      'This deployment has no managed browser service. Use another research tool.',
    )
  }
  if (!browserId(ctx.call) || !who?.grant || who.via == 'session') {
    throw new CallError(
      'access',
      'A connected agent is required.',
      `Connect ${who?.agent ?? 'your agent'} first. ${await grantAdvice(
        ctx,
        space,
        args.connection,
      )}`,
    )
  }
  let principal: Principal = {
    person: ctx.person,
    space: space.eid,
    agent: `${who.via}:${who.grant}`,
    conversation: ctx.activity?.kind == 'unavailable'
      ? ''
      : ctx.activity?.group ?? '',
  }
  return { principal, space }
}

let browserFor = async (ctx: Ctx, args: Record<string, unknown>) => {
  let { principal, space } = await browserOn(ctx, args)
  let row = args.connection == null
    ? await pilotLogin(ctx.env, principal.person, principal.space)
    : browserId(args.connection)
    ? await browserLogin(ctx.env, args.connection)
    : undefined
  let grant = row?.browser_login as Login | undefined
  let site = grant && browserSite(grant.site, apex(ctx.env))
  if (
    !row || !grant || !site || grant.person != principal.person ||
    grant.space != principal.space || grant.agent != principal.agent ||
    !loginReady(row, grant)
  ) {
    let legacy = grant?.site == PILOT_ID && grant.person == principal.person &&
      grant.space == principal.space
    let detail = legacy
      ? `Ask the person to open Browser sign-in on the space’s Connections page (${
        manageAt(space.slug, 'connections', ctx.env)
      }#${browserLoginAnchor()}). Choose ${
        ctx.who?.agent ?? 'the connected agent'
      } under Agent and click Grant access. Then call ${connectionList(space)}.`
      : await grantAdvice(ctx, space, args.connection)
    throw new CallError('access', 'Browser sign-in access is missing.', detail)
  }
  return { grant, site, connection: row.entity.eid, principal, space }
}

let string = (description: string) => ({ type: 'string', description })
let space = string('The space that grants access and pays for the browser.')

let valid = async <T>(
  work: Promise<{ value: T | null; refusal: string | null }>,
) => {
  let result = await work
  if (!result.value) {
    throw refuse(
      'conflict',
      result.refusal ??
        'Browser unavailable. The browser service returned no run state. Stop using this run and start a new browser if needed.',
    )
  }
  return result.value
}

export let managedBrowserTools: Row[] = [
  {
    name: 'browser_connections',
    readOnly: true,
    input: { type: 'object', properties: { space } },
    run: async (ctx, args) => {
      let { space, principal } = await browserOn(ctx, args)
      let connections = (await browserLogins(ctx.env, principal)).map((
        row,
      ) => ({
        connection: row.entity.eid,
        site: (row.browser_login as Login).site,
      }))
      return {
        space,
        text: connections.length
          ? connections.map(({ site, connection }) => `${site} · ${connection}`)
            .join('\n')
          : await grantAdvice(ctx, space),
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
      required: ['connection'],
      properties: {
        space,
        connection: string('Connection reference from browser_connections.'),
        restore: { type: 'boolean' },
      },
    },
    run: async (ctx, args) => {
      let { space, connection, grant, principal, site } = await browserFor(
        ctx,
        args,
      )
      let lease: Lease = {
        ...principal,
        connection,
        revision: grant.revision,
        integration: grant.site,
        call: ctx.call!,
        id: mint(),
      }
      let run = await valid(
        browserAt(ctx.env, connection).start(
          lease,
          site,
          args.restore === true,
        ),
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
        text: run.restored
          ? 'Browser opened with saved sign-in.'
          : 'Browser opened.',
        value: { run: lease.id, connection, ...run },
      }
    },
  },
  {
    name: 'browser_act',
    openWorld: true,
    destructive: false,
    input: {
      type: 'object',
      required: ['run', 'action'],
      properties: {
        space,
        run: string('Run reference from browser_start.'),
        connection: string('Connection reference returned by browser_start.'),
        action: { type: 'object' },
      },
    },
    run: async (ctx, args) => {
      let { space, connection, principal } = await browserFor(ctx, args)
      let action = command(args.action)
      if (!action || !browserId(args.run)) {
        throw refuse(
          'arguments',
          'Action refused. Use the run reference from browser_start and one of the documented browser_act actions.',
        )
      }
      let run = args.run
      let { image, ...value } = await valid(
        browserAt(ctx.env, connection).act(principal, run, action),
      )
      let text = value.mode == 'challenge'
        ? 'Waiting for verification. Ask the person to take over in the Operator, finish two-step verification and hand the browser back. Check status before continuing.'
        : value.mode == 'person'
        ? 'Under human control. Wait for the person to hand the browser back, then check status.'
        : value.mode == 'signing-in'
        ? 'Signing in. Wait and check status.'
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
