// Bind refusal reporting to the platform directory and hourly mail delivery.
import { argsOf, type Bundle } from '@yaks/graph'
import type { Refused } from '@yaks/tools'
import { background, caught } from '@yaks/workerd/defects'
import {
  MOST,
  occurrence as recorded,
  reported as deliver,
  type Where,
} from '@yaks/tracker/refusals'
import type { Env } from './env.ts'
import { INTERNAL, NOREPLY, toPlatform } from './mail-config.ts'
import { KERNEL } from '@yaks/platform/meta'
import { meta } from './speaks.ts'
import { running, VERSION } from '@yaks/directory/running'
import type { Ctx } from './tool.ts'

/** Where a connector call was refused: the space it was admitted to, or
 * else the one its arguments name, where there is one. Only the space's eid
 * is kept, never what was sent. */
export let admitted = (ctx: Pick<Ctx, 'dir' | 'entered'>) =>
async (
  call: Bundle,
): Promise<Where> => {
  let entered = ctx.entered?.space
  if (entered) return { space: entered.eid, slug: entered.slug }
  let slug = argsOf(call).space
  if (typeof slug != 'string' || !slug) return {}
  let space = await ctx.dir.space(slug).catch((e) => {
    caught(e, { request: 'tool refusal space' })
    return null
  })
  // The slug only where the space was found: what the caller sent that names
  // no space stays out of the record.
  return { space: space?.eid ?? null, slug: space?.slug }
}

type Kernel = Pick<Env, 'STORE' | 'META' | 'CLOCK' | 'CF_VERSION_METADATA'>

let stamped = (env: Kernel) =>
  new Date(env.CLOCK?.now() ?? Date.now()).toISOString()

// Written behind the answer, never holding it up or failing it.
let keep = (
  env: Kernel,
  tool: string,
  row: () => ReturnType<typeof recorded> | Promise<ReturnType<typeof recorded>>,
) =>
  background(
    (async () => {
      await meta(env).apply([await row()], KERNEL)
    })().catch((e) => caught(e, { request: 'tool refusal', tool })),
  )

/** What hears a boundary's refusals: each one but an app's own error written to
 * the platform store. `where` is asked of each call as it is heard, since a call
 * admits its space as it runs. */
export let hearing = (
  env: Kernel,
  where: (call: Bundle) => Where | Promise<Where> = () => ({}),
): Refused =>
(refusal, call, tool) => {
  if (refusal.code == 'app') return
  let now = stamped(env)
  keep(env, tool ?? '', async () =>
    occurrence(refusal, call, tool, {
      release: env.CF_VERSION_METADATA?.id,
      ...await where(call),
    }, now))
}

/** A model call refused because the space's plan doesn't pay for the model
 * (model-spend.ts), kept as the tool `model`'s refusal:
 * `.tool_refusal.tool=model`. Its cause names the model, which is the
 * catalogue's word and no value a caller sent. */
export let unpaid = (
  env: Kernel,
  { call, space, model, plan }: {
    call: string
    space: string
    model: string
    plan: string
  },
) => {
  let said = `${model} is not a model ${plan} pays for`
  let row = occurrence(
    { code: 'limit', said },
    { entity: { eid: call } },
    'model',
    { space, release: env.CF_VERSION_METADATA?.id },
    stamped(env),
  )
  keep(env, 'model', () => ({ ...row, content: { body: said } }))
}

let occurrence = (
  refusal: Parameters<Refused>[0],
  call: Bundle,
  tool: string | undefined,
  where: Where,
  at: string,
): ReturnType<typeof recorded> =>
  recorded(refusal, call, tool, where, at, VERSION)

export let reported = (
  g: Parameters<typeof deliver>[0],
  at: string,
  most = MOST,
  writer = running()?.id,
): Promise<string | null> =>
  deliver(
    g,
    at,
    (id, { title, body }) =>
      toPlatform(INTERNAL, id, { subject: title, body, reply: NOREPLY }),
    most,
    writer,
  )
