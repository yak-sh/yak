import {
  anonymous as callable,
  asked as security,
  opened as app,
} from '@yaks/connector/anon'
import { type Ctx, TOOLS } from './tools.ts'
import type { Reach } from './reach.ts'
import { nobody } from '@yaks/platform/caller'
import { apart } from './tool.ts'

export { barred, openly, READS, SCOPE, scope } from '@yaks/connector/anon'

export let anonymous = (name: string) => callable(TOOLS, name)
export let asked = (t: { name: string }) => security(TOOLS, t)
export let opened = async (
  ctx: Ctx,
  args: Record<string, unknown>,
): Promise<Reach[]> => {
  apart(args)
  return [{ ...await app(ctx.dir, ctx.env, args), who: nobody }]
}
