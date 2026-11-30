import { BROWSER_LIMIT } from '@yaks/platform/managed-browser'
import {
  command,
  type Lease,
  type Principal,
} from '@yaks/platform/managed-browser-wire'
import {
  PILOT_ID,
  pilotIn,
  pilotSite,
} from '@yaks/platform/managed-browser-pilot'
import { apex } from '@yaks/platform/host'
import { mint } from '@yaks/graph'
import { caught } from './defects.ts'
import { activityViewer } from './stream.ts'
import {
  browserAt,
  browserId,
  browserLogin,
  browserNow,
  connectionId,
  type Login,
  viewerRef,
} from './managed-browser.ts'
import { type Ctx, inSpace, refuse } from './tool.ts'
import type { Row } from './tool-words.ts'

let browserOn = async (ctx: Ctx, args: Record<string, unknown>) => {
  let { space } = await inSpace(ctx, args)
  let who = ctx.who
  if (!pilotIn(space) || space.trashed) {
    throw refuse(
      'unavailable',
      'Pilot disabled. This space is outside the active browser pilot. Stop here or use a space where the pilot is enabled.',
    )
  }
  if (!ctx.env.MANAGED_BROWSER || !ctx.env.SESSION_SECRET) {
    throw refuse(
      'unavailable',
      'Pilot unavailable. This deployment has no managed browser service. Use another research tool.',
    )
  }
  if (!browserId(ctx.call) || !who?.grant || who.via == 'session') {
    throw refuse(
      'access',
      'Agent access required. This call has no connected agent grant. Ask the person to connect this agent and grant it access in the space’s Connections page.',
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
  let connection = connectionId(ctx.person, space.eid)
  let grant = (await browserLogin(ctx.env, connection))?.browser_login as
    | Login
    | undefined
  if (
    grant?.person != principal.person || grant.space != principal.space ||
    grant.site != PILOT_ID || grant.agent != principal.agent
  ) {
    throw refuse(
      'access',
      grant
        ? 'Access missing for this agent. The saved pilot sign-in is unavailable to this connection. Ask the person to select the calling agent in the space’s Connections page.'
        : 'Access missing. The person has no pilot sign-in for this space. Ask them to add one and select the calling agent in the space’s Connections page.',
    )
  }
  return { grant, connection, principal, space }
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
      let { space, connection } = await browserOn(ctx, args)
      return {
        space,
        text: `Disposable browser pilot · ${connection}`,
        value: { connection, site: PILOT_ID },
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
      let { space, connection, grant, principal } = await browserOn(ctx, args)
      if (args.connection != connection) {
        throw refuse(
          'access',
          'Connection unavailable. This reference is outside the current agent and space. Use browser_connections in this space to get its reference.',
        )
      }
      let lease: Lease = {
        ...principal,
        connection,
        revision: grant.revision,
        call: ctx.call!,
        id: mint(),
        until: browserNow(ctx.env) + BROWSER_LIMIT,
      }
      let run = await valid(
        browserAt(ctx.env, connection).start(
          lease,
          pilotSite(apex(ctx.env)),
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
        value: { run: lease.id, ...run },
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
        action: { type: 'object' },
      },
    },
    run: async (ctx, args) => {
      let { space, connection, principal } = await browserOn(ctx, args)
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
