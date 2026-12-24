export { writesFiles } from '@yaks/connector/file-operation'
import { TOOLS } from './connector-tools.ts'
export { TOOLS }
import {
  type Args,
  type Ctx,
  inApp,
  type Out,
  type Shape,
  type Tool,
} from './tool.ts'
import type { Need } from '@yaks/platform/directory-types'

// What a tool IS, and the little kit for saying one, live in tool.ts — below
// this module, so a domain can say a row without importing the
// roster it joins. Said again here because this is still the door every other
// part of the Worker knows to ask.
export { type Args, type Ctx, inApp, type Out, type Shape, type Tool }

/**
 * One of these tools, run as this caller. The drop door (drop.ts) is a page
 * doing what an agent does — make the app, write its files, release it — and
 * this is how it does exactly that rather than a second implementation of it:
 * every ceiling, guard and sentence is the tool's own.
 */
export let call = (ctx: Ctx, name: string, args: Args): Promise<Out> => {
  let tool = TOOLS.find((t) => t.name == name)
  if (!tool) throw new Error(`no tool ${name}`)
  return tool.run(ctx, args)
}

/** An answer recoverable from the tool's own record of a prior invocation. */
export let recover = (
  ctx: Ctx,
  name: string,
  args: Args,
): Promise<Out | undefined> =>
  TOOLS.find((tool) => tool.name == name)?.recover?.(ctx, args) ??
    Promise.resolve(undefined)

let declared = new Map(
  TOOLS.flatMap((t) => t.role ? [[t.name, t.role] as const] : []),
)

/** What a call of the platform tool `name` needs, as it declares it
 * (`Tool.role`). */
export let needed = (name: string): Need | undefined => declared.get(name)
