// builder_choose, builder_build and builder_supply as a directory still lists
// them: they name an app and answer in words, over this package's own tools of
// those names, which the host calls in the app's store as the caller.
//
// TODO: delete this file, ./listed-vocab.ts and ./listed.vocab.json at the
// next directory listing.
import type { Bundle, Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { text } from '@yaks/tools/arguments'
import { saying } from '@yaks/tools/value'
import type { Supply } from './supply.ts'
import type { Ask } from './tools.ts'

/** What a host lends these tools, as their `reach` option. */
export type Reach = {
  /** admit the caller to the app the call names; `write` asks for a writer's
   * seat */
  app: (
    args: Comp,
    write?: boolean,
  ) => Promise<{ space: { slug: string }; app: { slug: string } }>
  /** call a store's own tool as the caller */
  call: (name: string, args: Comp) => Promise<Bundle[]>
}

// The package's tools answer their ids in content.body.
let answer = (bundles: Bundle[]) =>
  bundles.map((b) => (b.content as Comp | undefined)?.body)
    .filter((body): body is string => typeof body == 'string').join('\n')

export let runs = (_host: unknown, { reach }: { reach: Reach }): Runs => {
  // One of the package's tools in the app the call names, as its editor.
  let within = async (name: string, args: Comp, ask: Comp) => {
    let { space, app } = await reach.app(args, true)
    let made = await reach.call(name, {
      space: space.slug,
      app: app.slug,
      ...ask,
    })
    return { at: `${space.slug}/${app.slug}`, said: answer(made) }
  }
  return {
    builder_choose: async (call) => {
      let args = argsOf(call)
      let { at, said: output } = await within('builder_choose', args, {
        output: text(args.output, 'output'),
      })
      return saying(`chosen ${output} in ${at}`, { output })
    },

    builder_build: async (call) => {
      let args = argsOf(call)
      let ask: Ask = {
        builder: text(args.builder, 'builder'),
        rebuild: args.rebuild == true,
        outdated: args.outdated == true,
        ...args.only == null
          ? {}
          : { only: (args.only as unknown[]).map(String) },
        ...args.limit == null ? {} : { limit: Number(args.limit) },
        ...args.template == null ? {} : { template: String(args.template) },
        ...args.provider == null ? {} : { provider: String(args.provider) },
        ...args.model == null ? {} : { model: String(args.model) },
        ...args.input == null ? {} : { input: args.input as Ask['input'] },
      }
      let { at, said } = await within('builder_build', args, ask)
      let builds = said.endsWith(' has no matching bindings')
        ? []
        : said.split('\n').filter(Boolean)
      return saying(
        builds.length
          ? `reconciled ${builds.length} build${
            builds.length == 1 ? '' : 's'
          } of ${ask.builder} in ${at}; each asks its ` +
            `tool only for changed inputs or explicitly requested redos:\n${
              builds.join('\n')
            }`
          : `${ask.builder} has no matching bindings in ${at}`,
        { builds },
      )
    },

    builder_supply: async (call) => {
      let args = argsOf(call)
      let ask: Supply = {
        builder: text(args.builder, 'builder'),
        for: text(args.for, 'for'),
        slot: text(args.slot, 'slot'),
        artifact: text(args.artifact, 'artifact'),
        ...args.args == null ? {} : { args: args.args as Supply['args'] },
      }
      let { at, said: output } = await within('builder_supply', args, ask)
      return saying(
        `supplied ${ask.slot} of ${ask.builder} in ` +
          `${at}, spending nothing: ${output}`,
        { output },
      )
    },
  }
}
