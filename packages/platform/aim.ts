// The arguments that aim a tool at one of a person's spaces and apps, said
// once. A declaration names `space` and `app` with their type alone, and
// `aimed` gives them these words where a host lists the tool.
import type { VocabDoc } from '@yaks/vocab'

/** What `space` means on every tool that takes one. */
export let SPACE: string =
  'the space slug, as in <space>.yaks.app: one of the spaces you own or ' +
  'hold a seat in, as app_list names them, or an address it moved from. ' +
  'If omitted: the space holding the app (app may also be ' +
  "'<space>/<app>'), else an Operator's own space, else your own space"

/** What `app` means on every tool that takes one. */
export let APP: string =
  'the app slug, eid or short hex id, optionally prefixed with <space>/'

/** A document's tools, `space` and `app` described where they say nothing. */
/// aimed({ $defs: { a: { tool: true, input: { app: { type: 'string' } } } } }).$defs!.a.input!.app.description -> APP
export let aimed = (doc: VocabDoc): VocabDoc => ({
  ...doc,
  $defs: Object.fromEntries(
    Object.entries(doc.$defs ?? {}).map(([name, entry]) => {
      if (entry.tool !== true || !entry.input) return [name, entry]
      let input = { ...entry.input }
      for (let [arg, description] of [['space', SPACE], ['app', APP]]) {
        if (input[arg] && input[arg].description == null) {
          input[arg] = { ...input[arg], description }
        }
      }
      return [name, { ...entry, input }]
    }),
  ),
})
