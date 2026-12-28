// The tools a connector offers beside its stores' own: each plugin's declared
// tools, with their code bound to take the caller. A host lends the plugins'
// facets and what their code reaches as that caller.
import {
  type Bundle,
  type Comp,
  type Graph,
  mint,
  type NamedTool,
} from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import { sha256 } from '@yaks/graph/sha256'
import type { Runs } from '@yaks/graph/tools'
import type { Host } from '@yaks/host'
import { chosen, facetsOf, given, used } from '@yaks/host/config'
import { refuse } from '@yaks/tools/arguments'
import type { Image } from '@yaks/tools/value'
import type { VocabDoc } from '@yaks/vocab'
import {
  slotted,
  type ToolDefinition,
  toolsSaid,
  validateToolInput,
} from '@yaks/vocab/tools'
import { aimed } from '@yaks/platform/aim'
import type { Answer } from '@yaks/platform/app-answer'
import type { Space } from '@yaks/platform/directory-types'
import type { Need } from '@yaks/platform/directory-types'

/** What a tool's binding reads of the call it runs in. */
export type Rostering = {
  person: string
  call?: string
  who?: { space?: string | null; spaceEid?: string | null }
  /** where the call was admitted */
  entered?: { space: Space }
  /** the least role the tool being run declares */
  need?: Need
  /** set where the call works on an app's source or releases */
  buildApp?: 'member' | 'transfer'
}

/** A tool's arguments as published. */
export type Shape = {
  type: 'object'
  properties: Record<string, unknown>
  required?: string[]
  if?: Record<string, unknown>
  then?: Record<string, unknown>
}

/** A declared tool, with its code bound to take the caller. Its schema leaves
 * out that it knows no other arguments, as it is published. */
export type ConnectorTool<C> = Omit<ToolDefinition, 'inputSchema'> & {
  name: string
  title: string
  inputSchema: Shape
  run: (ctx: C, args: Comp) => Promise<Answer>
  recover?: (ctx: C, args: Comp) => Promise<Answer | undefined>
}

type Reported = (space?: Space) => void

/** What a host lends the roster. */
export type ConnectorHost<C> = {
  plugins: Parameters<typeof used>[0][]
  /** the documents of a plugin's vocabulary its entry takes, by the words it
   * names */
  docs: (plugin: string, words?: string[]) => VocabDoc[]
  /** what fills the holes in a plugin's descriptions, where it has any */
  slots: Record<string, Record<string, string>>
  tools: (plugin: string) => Promise<
    | {
      runs?: (host: Host, options: never) => Runs
      recovers?: (host: Host, options: never) => Runs
    }
    | null
    | undefined
  >
  /** what a plugin's code is lent for this caller, beside its own options */
  lent: (plugin: string, ctx: C, reported: Reported) => Record<string, unknown>
  /** refuse a caller this tool is not open to yet */
  permit: (ctx: C, name: string, args: Comp) => Promise<void>
}

export type Connector<C> = {
  /** every tool that answers in words, bound but unguarded */
  bound: ConnectorTool<C>[]
  /** the same, each held to its role and to what the credential reaches */
  tools: ConnectorTool<C>[]
  /** the tools that answer rows a store already holds (`applied`) */
  rows: (ctx: C) => NamedTool[]
}

/** Which run a call that outlasts its caller joins: one asked in the same
 * credential's space with the same `fields`, every argument by default. A call
 * that asks for anything else is its own run, and never hears another's
 * answer. */
export let runOf = (
  args: Comp,
  { who }: Pick<Rostering, 'who'>,
  fields: unknown[] = Object.keys(args).sort().map((key) => [key, args[key]]),
): string => sha256(JSON.stringify([who?.spaceEid ?? who?.space, ...fields]))

// The tools that work on an app's source, by who may: a person an app is
// being transferred to may use the first, only a member the second.
let BUILDS: Record<string, 'member' | 'transfer'> = {
  app_files: 'transfer',
  app_preview: 'transfer',
  app_deploy: 'transfer',
  app_versions: 'transfer',
  app_rollback: 'transfer',
  app_test: 'member',
  app_set: 'member',
  app_update: 'member',
  sandbox_ship: 'member',
}

// A tool that acts on the account refuses a credential narrowed to one space:
// a session on a custom domain, a CLI grant naming a space, or the grant a
// build's sandbox is lent (T-787).
export let accounted = (
  tool: { name: string; account?: boolean },
  ctx: Rostering,
) => {
  let narrowed = ctx.who?.space
  if (!tool.account || !narrowed) return
  throw refuse(
    'access',
    `This credential reaches ${narrowed} and no other space, and ` +
      `${tool.name} acts on the whole account. Call it where you ` +
      'signed in to yaks.app itself: the connector, or the browser.',
  )
}

// The call's ctx is its own; its role holds for this call alone, whatever else
// it calls. A recovery is held to its run's.
let scoped = async <T>(
  tool: { name: string; role?: Need },
  ctx: Rostering,
  work: () => Promise<T>,
) => {
  let { need, buildApp } = ctx
  ctx.need = tool.role
  ctx.buildApp = BUILDS[tool.name]
  try {
    return await work()
  } finally {
    ctx.need = need
    ctx.buildApp = buildApp
  }
}

// A tool's answer as the connector's own: its words, its value, and the space
// the call was admitted to, whose news rides beside it.
let outOf = (answer: Bundle[], space?: Space): Answer => {
  let [said] = answer
  let output = said?.output as { value?: Comp; images?: Image[] } | undefined
  return {
    text: String((said?.content as Comp | undefined)?.body ?? ''),
    ...output?.value ? { value: output.value } : {},
    ...output?.images ? { images: output.images } : {},
    ...said?.heard ? { heard: true } : {},
    ...space ? { space } : {},
  }
}

// The published schema says nothing of arguments it does not know.
let inputOf = ({ inputSchema }: ToolDefinition): Shape => {
  let { additionalProperties: _, ...input } = inputSchema as
    & Record<string, unknown>
    & Shape
  return input
}

type Declared = {
  plugin: string
  options: Record<string, unknown>
  definition: ToolDefinition
}

/** The connector tools of a host's plugins, in the order it lists them. */
export let connectorOf = <C extends Rostering>(
  host: ConnectorHost<C>,
): Connector<C> => {
  // A declared tool's code, run once as the caller.
  let ran = async (
    { plugin, options, definition }: Declared,
    ctx: C,
    args: Comp,
    reported: Reported = () => {},
    part: 'runs' | 'recovers' = 'runs',
  ): Promise<Bundle[]> => {
    let name = definition.name!
    let facet = await host.tools(plugin)
    // The tool takes its graphs from the reach: the connector is a door over
    // many stores and has no host or graph of its own.
    let run = facet?.[part]?.(
      {} as Host,
      { ...options, ...host.lent(plugin, ctx, reported) } as never,
    )[name]
    if (!run) throw new Error(`${plugin} declares ${name} and ${part} nothing`)
    return await run({
      entity: { eid: ctx.call ?? mint() },
      call: { args },
      $actor: { by: ctx.person },
    }, undefined as unknown as Graph)
  }

  let bind = (declared: Declared): ConnectorTool<C> => {
    let { definition } = declared
    let name = definition.name!
    let inputSchema = inputOf(definition)
    // The answer, and the space it says it worked in, else the one entered.
    let reporting = async (
      ctx: C,
      args: Comp,
      part: 'runs' | 'recovers',
    ): Promise<[Bundle[], Space | undefined]> => {
      let report: { space?: Space } | undefined
      let said = await ran(declared, ctx, args, (space) => {
        report = { space }
      }, part)
      return [said, report ? report.space : ctx.entered?.space]
    }
    return {
      ...definition,
      name,
      title: definition.title ?? name,
      inputSchema,
      run: async (ctx, args) => {
        // The app tools check their own, with advice for each.
        let checked =
          ['@yaks/release', '@yaks/gallery'].includes(declared.plugin!)
            ? args
            : validateToolInput(
              { inputSchema },
              args,
              (message) => refuse('arguments', message),
            )
        return outOf(...await reporting(ctx, checked, 'runs'))
      },
      ...definition.outlasts?.recovers
        ? {
          recover: async (ctx: C, args: Comp) => {
            let [said, space] = await reporting(ctx, args, 'recovers')
            return said.length ? outOf(said, space) : undefined
          },
        }
        : {},
    }
  }

  let guarded = (tool: ConnectorTool<C>): ConnectorTool<C> => ({
    ...tool,
    run: async (ctx, args) => {
      await host.permit(ctx, tool.name, args)
      return await scoped(tool, ctx, async () => {
        accounted(tool, ctx)
        return await tool.run(ctx, args)
      })
    },
    ...tool.recover
      ? {
        recover: (ctx: C, args: Comp) =>
          scoped(tool, ctx, () => tool.recover!(ctx, args)),
      }
      : {},
  })

  let declarations: Declared[] = host.plugins.flatMap((p) => {
    let plugin = used(p), facets = facetsOf(p), slots = host.slots[plugin]
    if (facets && !facets.includes('tools')) return []
    return toolsSaid(host.docs(plugin, chosen(p)).map(aimed)).map((
      definition,
    ) => ({
      plugin,
      options: given(p),
      definition: slots ? slotted(definition, slots) : definition,
    }))
  })
  let bound = declarations.filter((d) => !d.definition.applied).map(bind)
  return {
    bound,
    tools: bound.map(guarded),
    rows: (ctx) =>
      declarations.filter((d) => d.definition.applied).map((d) => ({
        ...d.definition,
        name: d.definition.name!,
        inputSchema: inputOf(d.definition),
        run: (call) => ran(d, { ...ctx, call: call.entity.eid }, argsOf(call)),
      })),
  }
}
