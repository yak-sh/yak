import { BROWSER_LIMIT } from '@yaks/platform/managed-browser'
import {
  command,
  type Lease,
  type Principal,
} from '@yaks/platform/managed-browser-wire'
import { PILOT_ID, pilotSite } from '@yaks/platform/managed-browser-pilot'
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
  if (
    !ctx.env.MANAGED_BROWSER || !ctx.env.SESSION_SECRET ||
    !browserId(ctx.call) ||
    !who?.grant || who.via == 'session' || space.slug != 'checks'
  ) {
    throw refuse(
      'unavailable',
      'The browser pilot uses a connected agent in the checks space.',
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
  if (!grant || grant.agent != principal.agent) {
    throw refuse(
      'access',
      'Grant this agent access to the pilot in the space’s Connections page.',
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
      result.refusal ?? 'The browser run is unavailable.',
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
        throw refuse('access', 'This connection is unavailable.')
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
        throw refuse('arguments', 'Choose a valid browser run and action.')
      }
      let run = args.run
      let { image, ...value } = await valid(
        browserAt(ctx.env, connection).act(principal, run, action),
      )
      let text = value.mode == 'challenge'
        ? 'The person needs to complete two-step verification in the Operator.'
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
