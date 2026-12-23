// Tools a transcript is offered by name until it loads them. A runner that
// holds more tools than a turn needs marks the rest `deferred`: their schemas
// stay out of the request, and one tool, `tool_load`, lists them by name and
// title. A transcript that calls it is sent their schemas from then on: a
// turn sends what the newest ask sent, and what the entries since loaded. A
// deferred tool runs whenever it is called, loaded or not, and once called it
// is sent too, so a request never replays a call to a tool it does not carry.
// The tools come first in a provider's cached prefix, so a set that only grows
// keeps that prefix whatever a turn reads of its transcript (an anchor, a
// window, a summary). A tool the runner holds but a turn does not is
// `withheld`: neither listed, sent nor run, and a `tool_load` naming it is told
// why, so the turn works with what it holds instead of guessing at names. A
// call naming some it cannot load loads the rest and names those it refused.
import type { Bundle } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import { CallError } from '@yaks/tools/errors'
import { found } from '@yaks/tools/registry'
import { toolEid } from '@yaks/tools/result'
import { validateToolInput } from '@yaks/vocab/tools'
import { CALL } from './native.ts'
import type { Tool } from './react.ts'

/** The name of the tool that loads deferred ones. */
export let LOAD = 'tool_load'

/** What the loader says of itself wherever it is offered: its name, title,
 * how a call to it reads to the person (@yaks/tools `stepOf`), and the first
 * of its description, which a turn follows with the tools it can load. */
export let LOADER: Pick<Tool, 'name' | 'title' | 'step' | 'description'> = {
  name: LOAD,
  title: 'Load tools',
  step: { doing: 'Getting ready…', done: 'Got ready', icon: 'steps' },
  description:
    'Load tools you are not sent yet by name. Their schemas are sent with your next turn. Load every one a task needs in one call.',
}

// A deferred tool as the catalog lists it: its title, or its description's
// first sentence.
let line = (t: Tool) =>
  `- ${t.name}: ${t.title ?? t.description.split(/(?<=\.)\s/)[0].slice(0, 120)}`

/** A tool as a request declares it. */
type Declared = Pick<Tool, 'name' | 'description' | 'parameters'>

/**
 * The tools a request declares while the provider still caches the last one's
 * (`sent`): those definitions as they were sent, less any no longer offered,
 * then the ones loaded since. A provider caches tools ahead of the whole
 * conversation, so one reworded description would have every running session
 * pay for its conversation again. A reworded or newly offered tool waits until
 * the cache expires or a checkpoint is cut; a call always runs the tool as it
 * is now.
 *
 * ```ts
 * import { steady } from './deferred.ts'
 * import { equal } from '@yaks/testing'
 *
 * let tool = (name: string, description = name) =>
 *   ({ name, description, parameters: {} })
 * let now = [tool('read', 'reworded'), tool('new'), tool('loaded')]
 * let sent = [tool('read'), tool('gone')]
 * equal(steady(now, sent, (name) => name == 'loaded'), [
 *   tool('read'),
 *   tool('loaded'),
 * ])
 * ```
 */
export let steady = <T extends Declared>(
  now: T[],
  sent: T[],
  loaded: (name: string) => boolean,
): T[] => {
  let offered = new Set(now.map((t) => t.name))
  let had = new Set(sent.map((t) => t.name))
  return [
    ...sent.filter((t) => offered.has(t.name)),
    ...now.filter((t) => !had.has(t.name) && loaded(t.name)),
  ]
}

/** The turn's available deferred tools, independent of the loader schema. */
export let catalog = (tools: Tool[]): string =>
  tools.filter((t) => t.deferred && !t.withheld).map(line).sort().join('\n')

/**
 * The tool among `known` a loaded name means: the name itself, or the name
 * without the `<server>__` prefixes a caller wrote before it.
 *
 * ```ts
 * let known = new Set(['task_list'])
 * named('tasks__task_list', known) // 'task_list'
 * named('mcp__tasks__task_list', known) // 'task_list'
 * named('task_lists', known) // undefined
 * ```
 */
export let named = (name: string, known: Set<string>): string | undefined => {
  for (let n = name;; n = n.slice(n.indexOf('__') + 2)) {
    if (known.has(n)) return n
    if (!n.includes('__')) return undefined
  }
}

/**
 * The refusal of names a turn cannot load: a withheld tool with why it is
 * withheld, and a name no tool has with the tools whose name, title or
 * description say what its words do (@yaks/tools/registry `found`), so the
 * next call names one that is there.
 *
 * ```ts
 * let tool = (name: string, description: string) => ({ name, description })
 * let tools = [
 *   tool('mail_send', 'Send a letter.'),
 *   tool('attachment_read', 'Read a file the person sent.'),
 * ]
 * unknown(['file_attach'], tools)
 * // 'There is no tool called file_attach; nearest: attachment_read. Load one by a name tool_load lists.'
 * unknown(['code_mode'], tools, new Map([['code_mode', 'it writes']]))
 * // 'code_mode is not held in this turn: it writes. Load one by a name tool_load lists.'
 * ```
 */
export let unknown = (
  missing: string[],
  tools: Pick<Tool, 'name' | 'title' | 'description'>[],
  withheld: Map<string, string> = new Map(),
): string => {
  let said = (t: (typeof tools)[number]) =>
    `${t.name} ${t.title ?? ''} ${t.description}`
  return missing.map((n) => {
    let why = withheld.get(named(n, new Set(withheld.keys())) ?? '')
    if (why) return `${n} is not held in this turn: ${why.replace(/\.+$/, '')}`
    let near = found(n.split('__').at(-1)!, tools, said).slice(0, 5)
    return `There is no tool called ${n}` +
      (near.length ? `; nearest: ${near.map((t) => t.name).join(', ')}` : '')
  }).join('. ') + `. Load one by a name ${LOAD} lists.`
}

// What `tool_load` takes: the names of the tools to load.
let parameters = {
  type: 'object',
  properties: {
    names: {
      type: 'array',
      items: { type: 'string' },
      description: 'The tools to load.',
    },
  },
  required: ['names'],
}

// The names a `tool_load` call gives, read as its run is handed them
// (@yaks/vocab/tools `validateToolInput`), so a list a model wrote as a
// string of JSON loads what it names; arguments its run refuses load nothing.
let namesOf = (call: Bundle): string[] => {
  try {
    return validateToolInput({ inputSchema: parameters }, argsOf(call))
      .names as string[]
  } catch {
    return []
  }
}

/**
 * The tools a runner offers, with `tool_load` beside them when any is
 * deferred: its description lists each deferred one, and its call names
 * those to send from then on. A withheld tool is left out, and named in
 * `tool_load`'s refusal with why.
 *
 * ```ts
 * let tool = (name: string, deferred = false) =>
 *   ({ name, description: `${name}.`, parameters: {}, deferred, run: () => name })
 * loading([tool('search'), tool('buy', true)]).map((t) => t.name)
 * // ['search', 'buy', 'tool_load']
 * let sell = { ...tool('sell'), withheld: 'it spends' }
 * loading([tool('search'), tool('buy', true), sell]).map((t) => t.name)
 * // ['search', 'buy', 'tool_load']
 * ```
 */
export let loading = (offered: Tool[], separate = false): Tool[] => {
  let withheld = new Map(
    offered.flatMap((t) => t.withheld ? [[t.name, t.withheld]] : []),
  )
  let tools = offered.filter((t) => !t.withheld)
  let later = tools.filter((t) => t.deferred)
  if (!later.length || tools.some((t) => t.name == LOAD)) {
    return tools
  }
  let known = new Set(later.map((t) => t.name))
  let sent = new Set(tools.filter((t) => !t.deferred).map((t) => t.name))
  let load: Tool = {
    ...LOADER,
    description: LOADER.description +
      (separate
        ? ' The current context lists the tools you can load.'
        : ' These are the tools you can load:\n' + later.map(line).join('\n')),
    parameters,
    readOnly: true,
    run: (args) => {
      let names = (args.names ?? []) as string[]
      let held = names.flatMap((n) => named(n, sent) ?? [])
      let missing = names.filter((n) => !named(n, known) && !named(n, sent))
      let refused = missing.length ? unknown(missing, tools, withheld) : ''
      let loaded = names.flatMap((n) => named(n, known) ?? [])
      if (!loaded.length && !held.length) throw new CallError('tool', refused)
      return [
        ...loaded.length ? [`Loaded ${loaded.join(', ')}.`] : [],
        ...held.length ? [`${held.join(', ')} you hold already.`] : [],
        'Call them directly.',
        ...refused ? [refused] : [],
      ].join(' ')
    },
  }
  return [...tools, load]
}

/**
 * The tools a request sends: every one not deferred, and the deferred ones
 * `sent` names (what the newest ask sent), a `tool_load` call among `entries`
 * named or a call among them called.
 *
 * ```ts
 * import { toolEid } from '@yaks/tools/result'
 *
 * let tool = (name: string, deferred = false) =>
 *   ({ name, description: name, parameters: {}, deferred, run: () => name })
 * let load = {
 *   entity: { eid: 'c' },
 *   call: { to: toolEid('tool_load'), args: { names: ['shop__buy'] } },
 * }
 * let sold = { entity: { eid: 'd' }, call: { to: toolEid('sell') } }
 * let tools = [tool('search'), tool('buy', true), tool('sell', true)]
 * schemas(tools, [load]).map((t) => t.name) // ['search', 'buy']
 * schemas(tools, [sold]).map((t) => t.name) // ['search', 'sell']
 * let quoted = { ...load, call: { ...load.call, args: { names: '["buy"]' } } }
 * schemas(tools, [quoted]).map((t) => t.name) // ['search', 'buy']
 * let wrong = { ...load, call: { ...load.call, args: { names: 7 } } }
 * schemas(tools, [wrong]).map((t) => t.name) // ['search']
 * schemas(tools, [], ['sell', 'search']).map((t) => t.name) // ['search', 'sell']
 * ```
 */
export let schemas = (
  tools: Tool[],
  entries: Bundle[],
  sent: string[] = [],
): Tool[] => {
  if (!tools.some((t) => t.deferred)) return tools
  let known = new Set(tools.filter((t) => t.deferred).map((t) => t.name))
  let load = toolEid(LOAD)
  let loaded = new Set([
    ...sent.map(toolEid),
    ...entries.flatMap((b) => {
      let to = (b[CALL] as { to?: unknown } | undefined)?.to
      if (to != load) return to ? [to] : []
      return namesOf(b).map((n) => toolEid(named(n, known) ?? n))
    }),
  ])
  return tools.filter((t) => !t.deferred || loaded.has(toolEid(t.name)))
}
