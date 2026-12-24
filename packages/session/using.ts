// Which model a session's next turn asks: the one it has selected, the one a
// caller names, and how a follow-up changes one into the other.
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { identityEid } from '@yaks/graph/identity'
import { edgeEid } from '@yaks/edge'
import { MODEL, PROVIDER } from '@yaks/model'
import { line, sub } from '@yaks/query'
import { defaultOffering, defaultUsing } from './default.ts'
import { seed } from './seed.ts'

let nameOf = (row: Bundle | undefined, comp: string) =>
  (row?.[comp] as Comp | undefined)?.name as string | undefined

/** Read configuration metadata only, following a fork's bounded prefix. */
export let selectedUsing = async (
  g: Graph,
  session: string,
  before?: number,
  seen: Set<string> = new Set<string>(),
): Promise<Comp | undefined> => {
  if (seen.has(session)) throw new Error('Cyclic session ancestry')
  seen.add(session)
  let rows = await g.read(
    line`.entry.session=${session}&.using&!ask${
      sub(before == null ? line`` : line`&.entry.seq<=${before}`)
    }&.order=-entry.seq&.limit=1&.fields=using`,
  )
  if (rows.length) return rows[0].using as Comp
  let [owner] = await g.get([session], ['using', 'fork'])
  if (owner?.using) return owner.using as Comp
  let from = (owner?.fork as Comp | undefined)?.from
  if (!from) return undefined
  let [anchor] = await g.get([String(from)])
  let entry = anchor?.entry as Comp | undefined
  return entry
    ? selectedUsing(g, String(entry.session), Number(entry.seq), seen)
    : undefined
}

// The `using` a call asks for by provider and model name, its rows seeded. A
// model named alone is asked wherever it is served, and only one nothing
// serves yet goes to the default's provider (./default.ts); a
// provider named alone takes the default model only where it is the
// default's.
export let usingNamed = async (
  graph: Graph,
  provider?: string,
  model?: string,
): Promise<Comp> => {
  if (!provider && !model) return await defaultUsing(graph)
  if (!provider) {
    let eid = identityEid(MODEL, [model!])
    let served = await graph.read(line`.serves .edge.to=${eid} .limit=1`)
    if (served.length) return { model: eid }
  }
  let fallback = provider && model ? undefined : await defaultOffering(graph)
  let [p, m] = fallback
    ? await graph.get([String(fallback.provider), String(fallback.model)])
    : []
  provider ??= nameOf(p, PROVIDER)!
  if (!model && provider == nameOf(p, PROVIDER)) model = nameOf(m, MODEL)
  if (!model) throw new Refused(`Choose a model for ${provider}`)
  if (!provider) throw new Refused(`Choose a provider for ${model}`)
  await graph.apply(seed({ provider, model }), { trusted: true })
  return {
    provider: identityEid(PROVIDER, [provider]),
    model: identityEid(MODEL, [model]),
  }
}

// The `using` a follow-up asks with: the one in force, changed only by what
// the send names. A provider named alone keeps the model in force, and a model
// named alone keeps the provider in force while it serves that model, so a
// session spawned on a command line goes on there.
export let following = async (
  graph: Graph,
  prior: Comp | undefined,
  provider?: string,
  model?: string,
): Promise<Comp> => {
  if (!prior) return await usingNamed(graph, provider, model)
  let [p, m] = await graph.get([
    String(prior.provider ?? ''),
    String(prior.model ?? ''),
  ])
  let held = nameOf(p, PROVIDER)
  if (!model && (!provider || provider == held && !prior.grade)) return prior
  if (model && !provider && prior.provider) {
    let edge = edgeEid(
      String(prior.provider),
      'serves',
      identityEid(MODEL, [model]),
    )
    let [served] = await graph.get([edge], ['serves'])
    if (served?.serves) provider = held
  }
  return await usingNamed(graph, provider, model ?? nameOf(m, MODEL))
}
