// Bind refusal reporting to the platform directory and hourly mail delivery.
import { argsOf, type Bundle } from '@yaks/graph'
import { background, caught } from '@yaks/workerd/defects'
import {
  keeping,
  MOST,
  reported as deliver,
  type Where,
} from '@yaks/tracker/refusals'
import type { Env } from './env.ts'
import { INTERNAL, NOREPLY, toPlatform } from '@yaks/mail/platform-letter'
import { KERNEL } from '@yaks/store/meta'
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

export let { hearing, unpaid } = keeping<
  Pick<Env, 'STORE' | 'META' | 'CLOCK' | 'CF_VERSION_METADATA'>
>({
  apply: (env, rows) => meta(env).apply(rows, KERNEL),
  now: (env) => env.CLOCK?.now() ?? Date.now(),
  release: (env) => env.CF_VERSION_METADATA?.id,
  version: VERSION,
  behind: (work, tool) =>
    background(
      work.then(() => {}, (e) => caught(e, { request: 'tool refusal', tool })),
    ),
})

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
