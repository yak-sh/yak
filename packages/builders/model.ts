// The model is one registered builder tool. It opens an ordinary transcript;
// its completed entry is adapted to the same output value code tools return.

import { line } from '@yaks/query'
import type { Binding, Bundle, Comp, Eid, Graph, Tool, Tx } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { link } from '@yaks/edge'
import { kindOf, textOf } from '@yaks/session/state'
import { toolEid } from '@yaks/tools/result'
import { toolsSaid } from '@yaks/vocab/tools'
import doc from './vocab.json' with { type: 'json' }
import { ids } from './build.ts'
import { handles, lengthened, shortened } from './handles.ts'

export { handles, lengthened, shortened } from './handles.ts'

export let MODEL = 'builder_model'
let definition = toolsSaid(doc).find((tool) => tool.name == MODEL)!
export let modelToolEid = (): Eid => toolEid(MODEL)

export type Desk = {
  persona?: string
  actor?: string
}

let comp = (b: Bundle | undefined, name: string): Comp | undefined =>
  b?.[name] as Comp | undefined
let str = (v: unknown): string => v == null ? '' : String(v)

let values = (binding: Binding): Map<string, unknown[]> => {
  let out = new Map<string, unknown[]>()
  let walk = (row: Binding) => {
    for (let [name, value] of Object.entries(row.vars)) {
      let list = out.get(name) ?? []
      if (!list.some((one) => JSON.stringify(one) == JSON.stringify(value))) {
        list.push(value)
      }
      out.set(name, list)
    }
    for (let group of row.collections ?? []) {
      if (!group.members.length) {
        for (let name of group.vars) {
          if (!(name in row.vars) && !out.has(name)) out.set(name, [])
        }
      }
      for (let child of group.members) walk(child)
    }
  }
  walk(binding)
  return out
}

// A collection's members, by the variable each binds its entity to: every
// member as the variables it binds and its parent does not. A value variable
// inside a bracket says its distinct values and loses which member held one;
// the member variable keeps each member's values together.
let members = (binding: Binding): Map<string, Record<string, unknown>[]> => {
  let out = new Map<string, Record<string, unknown>[]>()
  let walk = (row: Binding) => {
    for (let group of row.collections ?? []) {
      if (!group.members.length) {
        for (let name of group.entityVars) {
          if (!(name in row.vars) && !out.has(name)) out.set(name, [])
        }
      }
      for (let member of group.members) {
        let own = Object.fromEntries(
          Object.entries(member.vars).filter(([name]) => !(name in row.vars)),
        )
        for (let [name, value] of Object.entries(own)) {
          if (!member.entities.includes(value as Eid)) continue
          out.set(name, [...out.get(name) ?? [], own])
        }
        walk(member)
      }
    }
  }
  walk(binding)
  return out
}

let VAR = /\$\$|\$([a-zA-Z_][\w]*)/g

/** Fill $var from the frozen binding tree; $$ is a literal dollar sign. A
 * variable naming a bracket's members says them as a JSON list, each member
 * on a line of its own as the variables it binds: `[$p .note,
 * doc.body=$body]` makes `$p` `[{"p":"n1","body":"…"}, …]`. */
export let render = (template: string, binding: Binding): string => {
  let vars = values(binding)
  let rows = members(binding)
  return template.replace(VAR, (_part, name) => {
    if (!name) return '$'
    let listed = rows.get(name)
    if (listed) {
      return listed.length
        ? `[\n${listed.map((row) => JSON.stringify(row)).join(',\n')}\n]`
        : '[]'
    }
    let held = vars.get(name)
    if (!held) throw new Error(`builder template has no $${name} binding`)
    let value = held.length == 1 ? held[0] : held
    return typeof value == 'string' ? value : JSON.stringify(value)
  })
}

// Every string the template's variables say, members' values included, in
// the order the template says them.
let said = (template: string, binding: Binding): string[] => {
  let vars = values(binding)
  let rows = members(binding)
  let out = new Set<string>()
  for (let [, name] of template.matchAll(VAR)) {
    if (!name) continue
    let held = rows.get(name)?.flatMap(Object.values) ?? vars.get(name) ?? []
    for (let value of held.flat()) if (typeof value == 'string') out.add(value)
  }
  return [...out]
}

/** The images a template names: each `$var` whose value is an image artifact
 * goes to the model as that image, labeled with the handle the prompt shows
 * it as. A builder whose query reads `.built.artifact=$sheet` and whose
 * template says "keep to the character sheet $sheet" sends the sheet. */
let images = async (
  graph: Graph,
  template: string,
  binding: Binding,
): Promise<Eid[]> => {
  let named = said(template, binding)
  if (!named.length) return []
  let rows = new Map(
    (await graph.get(named, ['artifact'])).map((row) => [row.entity.eid, row]),
  )
  return named.filter((eid) =>
    str(comp(rows.get(eid), 'artifact')?.media_type).startsWith('image/')
  )
}

let contract =
  'Answer with JSON: {"outputs": [...]}, one output for each the ' +
  'request asks for, each {"slot":"stable-name",' +
  '"inputs":["input-id"],"components":{}}, ' +
  'or {"outputs": []} where it asks for none. ' +
  'Fill components with the component names and property values the request ' +
  'asks for, directly as JSON objects. ' +
  'Cite only selected input ids.'

let instructions = (base: unknown): string => {
  let text = str(base)
  return text.endsWith(contract)
    ? text
    : [text, contract].filter(Boolean).join('\n\n')
}
let request = (template: string, binding: Binding): string =>
  `${render(template, binding)}\n\nInputs: ${
    ids(binding).join(', ') || '(none)'
  }\n`

/** Run the adapter through @yaks/tools; no model execution lives here. */
export let modelTool = (desk: Desk = {}): Tool => ({
  ...definition,
  run: async (call: Bundle, graph: Graph): Promise<Bundle[]> => {
    let args = comp(call, 'call')?.args as {
      binding: Binding
      template?: string
      using?: Comp
      sending?: Comp
    }
    let using = args.using ?? {}
    let sending = args.sending ?? {}
    if (!using.model) throw new Error('model builder has no using.model')
    // Retrying the adapter must not open another model session, including a
    // call whose session was minted before this idempotency boundary existed.
    if (
      (await graph.read(line`.session.source=${call.entity.eid}&.limit=1`))
        .length
    ) {
      return []
    }
    let session: Eid = derivedEid(`builder_session|${call.entity.eid}`)
    // The model reads every id the binding holds as a short handle, and
    // `adapted` reads its answer back through the same binding.
    let template = args.template ?? ''
    let prompt = request(template, shortened(args.binding))
    let shown = handles(args.binding).short
    let seen = await images(graph, template, args.binding)
    return [
      {
        entity: { eid: session },
        session: {
          source: call.entity.eid,
          ...(desk.actor ? { actor: desk.actor } : {}),
        },
        ...call.withholds ? { withholds: call.withholds } : {},
      },
      ...seen.map((artifact, at) => ({
        entity: {
          eid: derivedEid(`builder_image|${call.entity.eid}|${artifact}`),
        },
        entry: { session, seq: at + 1 },
        content: { body: shown.get(artifact) ?? artifact },
        attachment: { artifact, audience: 'model' },
      })),
      {
        entity: { eid: derivedEid(`builder_prompt|${call.entity.eid}`) },
        entry: { session, seq: seen.length + 1 },
        content: { body: prompt },
        using,
        sending: {
          ...sending,
          instructions: instructions(sending.instructions),
        },
      },
      ...(desk.persona ? [link(session, 'references', desk.persona)] : []),
    ]
  },
})

/** One completed ask answers once: generated media wins over companion prose. */
export let adapted = async (
  tx: Pick<Tx, 'get' | 'read'>,
  replies: Bundle[],
): Promise<Bundle | undefined> => {
  let said = replies.find((row) => comp(row, 'attachment')?.artifact) ??
    replies.find((row) => kindOf(row) == 'output')
  if (!said) return
  let ask = str(comp(said, 'output')?.source)
  // A turn asking for tools is still working, even if it includes media.
  if (ask && (await tx.read(line`.call.source=${ask}&.limit=1`)).length) return
  let session = str(comp(said, 'entry')?.session)
  if (!session || !said.output) return
  let [transcript] = await tx.get([session])
  let call = str(comp(transcript, 'session')?.source)
  if (!call) return
  let [asked] = await tx.get([call])
  let binding = (comp(asked, 'call')?.args as { binding?: Binding })?.binding
  let value: unknown
  if (said.attachment) {
    let artifact = str(comp(said, 'attachment')?.artifact)
    if (!artifact || !binding) {
      throw new Error('model builder attachment has no binding')
    }
    value = {
      outputs: [{
        slot: 'main',
        inputs: ids(binding),
        components: {},
        artifact,
      }],
    }
  } else if (kindOf(said) == 'output') {
    // Prose a model writes beside the tool calls it asks for is the model at
    // work; its answer is the output of an ask that asked for nothing more.
    // Its outputs alone: what a model session spent is its entries', never
    // what its answer says (./cost.ts). A reply that is not the contract (JSON
    // cut short, prose) is still answered, as the text it said, so the build
    // records the failure without spending again on unchanged work.
    let text = textOf(said)
    try {
      // A model often fences its JSON as Markdown code.
      let told = JSON.parse(
        text.replace(/^\s*```(?:json)?\s*\n|\n\s*```\s*$/g, ''),
      )
      value = told && typeof told == 'object' && !Array.isArray(told)
        ? {
          outputs: binding ? lengthened(told.outputs, binding) : told.outputs,
        }
        : { said: text }
    } catch {
      value = { said: text }
    }
  } else return
  return {
    entity: { eid: derivedEid(`builder_model|${call}|${ask}`) },
    output: { source: call, value },
  }
}
