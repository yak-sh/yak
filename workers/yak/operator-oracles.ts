// What this Worker lends the Operator's topics of spaces and apps
// (@yaks/operator/operator-oracles): the person's reach, what each app says
// about itself, a space's memories and the guide.
import { instructions } from '../../plugins/yaks-app/guide.ts'
import type { Graph } from '@yaks/graph'
import * as oracles from '@yaks/operator/operator-oracles'
import type { Space } from '@yaks/platform/directory-types'
import { inReach } from './declared.ts'
import { told } from './memory.ts'
import type { Reach } from './reach.ts'
import { appEntry, holds, listed } from './standing.ts'
import type { Ctx } from './tool.ts'

let host: oracles.OracleHost<Ctx, Reach> = {
  reach: (ctx) => inReach(ctx),
  listed: (ctx, reach, scope) => listed(ctx, reach, scope),
  holds: (kinds) => holds(kinds),
  entry: (ctx, space, app) => appEntry(ctx, space, app),
  told: (ctx, space) => told(ctx.env, space),
  guide: (ctx) => instructions(ctx.env),
}

export let oracleMap = (
  ctx: Ctx,
  g: Graph,
  space: Space,
  o?: { reach?: Promise<Reach[]>; shapes?: boolean },
) => oracles.oracleMap(host, ctx, g, space, o)

export let oracleTopic = (ctx: Ctx, g: Graph, said: string) =>
  oracles.oracleTopic(host, ctx, g, said)

export let oracleContext = (ctx: Ctx, g: Graph, eid: string) =>
  oracles.oracleContext(host, ctx, g, eid)
