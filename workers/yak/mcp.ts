// Lend the connector's door (@yaks/connector/connector-door) this Worker's
// directory, sign-in, tools, guide and stores.
import { connectorDoor } from '@yaks/connector/connector-door'
import { addressDoor } from '@yaks/directory/app-address-door'
import { copyOf } from '@yaks/directory/directory-copy'
import { gitLoan } from '@yaks/directory/directory-git'
import { VERSION } from '@yaks/directory/running'
import { scheduleUse } from '@yaks/directory/used'
import { inApp } from '@yaks/operator/operator-graph-tools'
import { connector } from '@yaks/site/crawlers'
import { clock } from '@yaks/workerd/timing'
import { instructions, pageFor } from '../../plugins/yaks-app/guide.ts'
import { PROMPTS, WORK } from '../../plugins/yaks-app/prompts.ts'
import { coded } from './agent-code.ts'
import { connected, named, reaching, searching } from './agent.ts'
import { asked, opened } from './anon.ts'
import { reporter } from '@yaks/connector/tool-reporter'
import { followed } from './app-following.ts'
import { asking } from './asking.ts'
import { connectedTools } from './connected-mcp.ts'
import { inReach, listViews, readView } from './declared.ts'
import * as dirPart from './directory.ts'
import { directory } from './directory.ts'
import { bound, type Env } from './env.ts'
import { lentStore } from '@yaks/platform/hosted-children'
import { answer, docs, guideText } from './preauth.ts'
import { admitted, hearing } from './refusals.ts'
import { standing } from './standing.ts'
import { defaultSpace, seatIn } from './tool.ts'
import { type Ctx, TOOLS } from './tools.ts'
import { foresee } from './unseen.ts'
import { groupLines } from './vocab.ts'

let appAddress = addressDoor<Env>({
  asking,
  directory: (env) => directory(bound(env.DIRECTORY, dirPart.fetch, env)),
})

let door = connectorDoor<Env>({
  directory: (env) =>
    directory(bound(env.DIRECTORY, dirPart.fetch, env), {
      git: gitLoan(lentStore(env)),
      copy: copyOf(env),
      time: env.CLOCK,
    }),
  asking,
  tools: TOOLS,
  asked,
  opened,
  named,
  reaching,
  connected,
  searching,
  inReach,
  standing,
  coded,
  connectedTools: (ctx) => connectedTools(ctx),
  answer,
  instructions,
  pageFor,
  serverInfo: connector,
  // Cloudflare's per-deploy version id, so a release moves the tool list's
  // version with no file edit. Absent under `wrangler dev` and the workerd
  // probes, where the human VERSION stands in.
  version: (env) => env.CF_VERSION_METADATA?.id ?? VERSION,
  report: reporter,
  // Nobody signed in was admitted nowhere.
  refused: (ctx) =>
    ctx.person ? hearing(ctx.env, admitted(ctx)) : hearing(ctx.env),
  groupLines,
  skills: async (ctx) => {
    let { spaceSkills } = await import('@yaks/operator/operator-skills')
    let { storeSkills } = await import('./build-door.ts')
    return spaceSkills(
      await ctx.dir.seats(ctx.person),
      (space, role) => storeSkills(ctx, space, role),
    )
  },
  followed: (ctx, work) => followed(ctx, work),
  settled: (ctx: Ctx, tool) => ctx.following?.settled(tool),
  machine: async (env, space, person, pinned) => {
    let { machine } = await import('./tunnel.ts')
    return await machine(env, space, person, {
      caller: 'connector',
      own: true,
    }, pinned)
  },
  foresee,
  used: (env, person) => scheduleUse(lentStore(env), person),
  beside: {
    docs,
    guideText,
    listViews,
    readView,
    PROMPTS,
    WORK,
    inApp,
    seatIn,
    defaultSpace,
    keep: async (ctx, { space, role }, said, told) => {
      let { storeSaid } = await import('./build-door.ts')
      let agent = ctx.who?.agent
      return await storeSaid(
        ctx.env,
        space,
        { person: ctx.person, role, ...agent ? { agent } : {} },
        said,
        told,
      )
    },
    machine: async (ctx, space) => {
      let { machine } = await import('./tunnel.ts')
      return await machine(ctx.env, space.eid, ctx.person, {
        caller: 'connector',
        own: true,
      })
    },
  },
})

export let fetch = (req: Request, env: Env): Promise<Response> =>
  new URL(req.url).pathname == '/api/app'
    ? clock().counting(() => appAddress(req, env))
    : door(req, env)
