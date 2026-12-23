// memory_save and memory_recall as a directory still lists them: they name a
// space and answer in words, over this package's own tools of those names,
// which the host calls in the space's store as the caller.
//
// TODO: delete this file, ./listed-vocab.ts and ./listed.vocab.json at the
// next directory listing.
import type { Bundle, Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { text } from '@yaks/tools/arguments'
import { saying } from '@yaks/tools/value'
import { LAST } from './passage.ts'
import { heard } from './recall.ts'

/** What a host lends these tools, as their `reach` option. */
export type Reach = {
  /** admit the caller to the space the call names; `write` asks for a
   * writer's seat */
  space: (args: Comp, write?: boolean) => Promise<{ space: { slug: string } }>
  /** call a store's own tool as the caller */
  call: (name: string, args: Comp) => Promise<Bundle[]>
}

let str = (v: unknown): string => v == null ? '' : String(v)

export let runs = (_host: unknown, { reach }: { reach: Reach }): Runs => ({
  memory_save: async (call) => {
    let args = argsOf(call)
    let { space } = await reach.space(args, true)
    let made = await reach.call('memory_save', {
      space: space.slug,
      said: text(args.said, 'said'),
      context: str(args.context),
      about: str(args.about),
    })
    let kept = heard(made.find((b) => b.memory)!)
    return saying(
      `Kept, in their words, for everyone in ${space.slug}:\n\n` +
        `"${kept.said}"${kept.context ? `\n${kept.context}` : ''}\n\n` +
        'Every agent that connects here is handed it; memory_recall ' +
        'finds it by what it is about.',
    )
  },

  memory_recall: async (call) => {
    let args = argsOf(call)
    let { space } = await reach.space(args)
    let said = str(args.words)
    let limit = args.limit == null ? LAST : Number(args.limit)
    let recall = async (ask: Comp) =>
      (await reach.call('memory_recall', { space: space.slug, limit, ...ask }))
        .map(heard)
    // Words nothing answers answer the newest, as this name always did.
    let held = said ? await recall({ said }) : []
    if (!held.length) held = await recall({})
    return saying(
      held.length
        ? held.map((m) =>
          `"${m.said}"${m.context ? `\n  ${m.context}` : ''}` +
          `${m.about ? `\n  about the ${m.about} app` : ''}` +
          `${
            m.by ? `\n  — ${m.by}${m.at ? `, ${m.at.slice(0, 10)}` : ''}` : ''
          }`
        ).join('\n\n')
        : `Nothing has been kept in ${space.slug} yet. When they say ` +
          'how they want something built or handled, memory_save keeps ' +
          'their words.',
    )
  },
})
