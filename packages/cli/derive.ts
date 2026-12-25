// The cold path of command discovery. A memo hit imports none of these
// vocabulary constructors, validators or declaration modules.
import { type Config, exported, subpaths, used } from './config.ts'
import type { CliFacet } from './host.ts'
import type { VocabFacet } from '@yaks/host'
import type { Declarations } from './declarations.ts'
import { toolsIn } from '@yaks/vocab/tools'
import { loadVocab, nounsIn } from '@yaks/vocab/runtime'
import { declared, graphDoc, offered, toolName } from '@yaks/graph/vocab'
import { fields } from '@yaks/fts/fields'
import { docsOf, entered } from '@yaks/host/documents'
import { chosen, facetsOf } from '@yaks/host/config'
import { understood } from '@yaks/host/keywords'
import { type Taken, wordsOf } from '@yaks/host/words'
import { filePrint } from '@yaks/sqlite/follow'
import cliDoc from './vocab.json' with { type: 'json' }

export let derive = async (
  config: Config,
  includeControls = false,
): Promise<Declarations> => {
  let inputs = config.plugins ?? []
  let plugins = inputs.map(used)
  let allows = (i: number, name: string) =>
    facetsOf(inputs[i])?.some((facet) => facet == name) ?? true
  let requests: (readonly [string, string])[] = []
  let slots = plugins.map((plugin, i) => {
    let take = (name: string) => {
      if (!allows(i, name)) return undefined
      let index = requests.length
      requests.push([plugin, name])
      return index
    }
    return {
      vocab: take('vocab'),
      cli: includeControls ? take('cli') : undefined,
    }
  })
  let modules = await subpaths(requests)
  let vocabs = plugins.map((plugin, i) => ({
    plugin,
    value: slots[i].vocab === undefined
      ? null
      : modules[slots[i].vocab!] as VocabFacet | null,
  }))
  let controls = (includeControls ? plugins : []).map((plugin, i) => {
    let v = slots[i].cli === undefined
      ? null
      : modules[slots[i].cli!] as CliFacet | null
    return {
      plugin,
      value: v
        ? {
          commands: (v.commands ?? []).map(({ run: _, ...data }) => data),
          ...v.globals ? { globals: v.globals } : {},
          ...v.tools ? { tools: Object.keys(v.tools) } : {},
        }
        : null,
    }
  })
  let documents = (value: VocabFacet | null, i: number) =>
    allows(i, 'vocab') ? entered(value, chosen(inputs[i]), plugins[i]) : []
  let docs = docsOf(
    vocabs.flatMap(({ plugin, value }, i) =>
      documents(value, i).map((d) => ({
        ...d,
        label: plugin,
        description: value?.description,
      }))
    ),
  )
  let vocab = loadVocab(
    docs,
    understood(vocabs.flatMap(({ value }) => value?.keywords ?? [])),
  )
  // The words as a graph is built over them (@yaks/host assembly), whose
  // schema takes longer to render than most commands take to answer.
  let worded = wordsOf(
    vocabs.flatMap(({ plugin, value }, i): Taken<'vocab'> =>
      value ? [[value, {}, plugin, chosen(inputs[i]), facetsOf(inputs[i])]] : []
    ),
  )
  return {
    facets: Object.fromEntries(
      [...new Set(plugins)].map((
        p,
      ) => [
        p,
        [
          'vocab',
          'graph',
          'tools',
          'effects',
          'routes',
          'ui',
          'service',
          'cli',
          'views',
        ].filter((name) =>
          inputs.some((_, i) => plugins[i] == p && allows(i, name)) &&
          exported(p, name)
        ),
      ]),
    ),
    vocabs: vocabs.map(({ plugin, value }, i) => ({
      plugin,
      value: value
        ? {
          description: value.description,
          docs: value.docs,
          // Only a config that chooses words can take one of these.
          ...value.named && chosen(inputs[i]) ? { named: value.named } : {},
          keywords: value.keywords,
        }
        : null,
      factories: !!(value?.derived || value?.backed),
    })),
    controls,
    tools: [
      ...declared({ keywords: vocab.keywords, search: !!fields(vocab).length }),
      ...vocabs.flatMap(({ value }, i) =>
        allows(i, 'tools') ? toolsIn(documents(value, i)) : []
      ),
      // The host's own, which no plugin declares (./operations.ts).
      ...toolsIn([cliDoc]),
    ].map((d) => ({ ...d, name: d.name ?? toolName(d) }))
      .filter(offered('cli')),
    owners: Object.fromEntries(
      vocabs.flatMap(({ plugin, value }, i) =>
        (allows(i, 'tools') ? toolsIn(documents(value, i)) : []).map((d) => [
          d.name ?? toolName(d),
          plugin,
        ])
      ),
    ),
    nouns: nounsIn([...docs, graphDoc]),
    pooled: !!vocab.comp('effect'),
    print: filePrint(worded.vocab, worded.derived),
  }
}
