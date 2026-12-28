// A tool list leads the prefix a provider caches, so while that prefix is warm
// a request sends the list the last one sent, byte for byte. What changed since
// is told in a line at the end of the conversation (`tool_context`), and the
// list as it then reads leads the next request that writes its prefix anew. A
// tool told that way is not declared to the provider, so one steady tool,
// `tool_call`, calls any tool by its name. Its call is recorded as a call to
// the tool it names (`by_name`), and is sent to the model again as it wrote it.
import type { Tool as Declared, ToolCall } from '@yaks/model'
import { CallError } from '@yaks/tools/errors'
import { catalogued, LOAD, unknown } from './deferred.ts'
import type { Tool } from './react.ts'

/** The name of the tool that calls another by name. */
export let BY_NAME = 'tool_call'

/** What `tool_call` says of itself, the same in every request. */
export let CALLER: Pick<
  Tool,
  'name' | 'title' | 'step' | 'description' | 'parameters'
> = {
  name: BY_NAME,
  title: 'Call a tool by name',
  step: { doing: 'Working…', done: 'Worked', icon: 'steps' },
  description:
    'Call a tool the conversation says you were given after your tool list was sent. With only its name, it answers what the tool does and the arguments it takes.',
  parameters: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'The tool to call.' },
      args: {
        type: 'object',
        description: 'Its arguments, {} for a tool that takes none.',
      },
    },
    required: ['name'],
  },
}

let object = (value: unknown): Record<string, unknown> | undefined => {
  try {
    let v = typeof value == 'string' ? JSON.parse(value) : value
    return v && typeof v == 'object' && !Array.isArray(v) ? v : undefined
  } catch {
    return undefined
  }
}

/**
 * The call a `tool_call` makes: to the tool it names, with the arguments it
 * gives. Undefined for a call to any other tool, or one giving no arguments.
 *
 * ```ts
 * let args = '{"name":"mail_send","args":{"to":"ada"}}'
 * byName({ kind: 'call', id: 'c', name: 'tool_call', args })
 * // { kind: 'call', id: 'c', name: 'mail_send', args: '{"to":"ada"}' }
 * byName({ kind: 'call', id: 'c', name: 'read', args }) // undefined
 * ```
 */
export let byName = (item: ToolCall): ToolCall | undefined => {
  if (item.name != BY_NAME) return
  let said = object(item.args), args = object(said?.args)
  return args && typeof said?.name == 'string' && said.name
    ? { ...item, name: said.name, args: JSON.stringify(args) }
    : undefined
}

let shown = ({ name, description, parameters }: Declared) =>
  JSON.stringify({ name, description, parameters })

/** The refusal of a call to a tool the turn's `tools` do not include. */
export let missing = (name: string, tools: Tool[]): string =>
  unknown([name], tools, undefined, tools.some((t) => t.name == LOAD))

/** The tools a turn holds, with `tool_call` beside them where there are any. */
export let calling = (tools: Tool[]): Tool[] =>
  !tools.length || tools.some((t) => t.name == BY_NAME) ? tools : [...tools, {
    ...CALLER,
    readOnly: true,
    run: ({ name }) => {
      let tool = tools.find((t) => t.name == name)
      if (!tool) throw new CallError('tool', missing(String(name), tools))
      return shown(tool) +
        `\nTo call it, give ${BY_NAME} its arguments as args.`
    },
  }]

let index = <T extends { name: string }>(tools: T[]) =>
  new Map(tools.map((t) => [t.name, t]))

let same = (a: Declared, b: Declared) => shown(a) == shown(b)

let part = (head: string, lines: string[]) =>
  lines.length ? [head + '\n' + lines.join('\n')] : []

// The tools `tool_load` lists in its description, a line each.
let listed = (tool?: Declared) =>
  tool?.description.split('\n').filter((l) => l.startsWith('- ')) ?? []

/**
 * What to tell a model of its tools: how those it has `now` differ from those
 * it `had`, or nothing where they are the same. `sent` is the list its cached
 * prefix holds, whose tools it calls directly; it reaches the others through
 * `tool_call`. A tool it finds by search (`deferred`) is told by name alone.
 * `why` says why a tool it had is gone, where that is known.
 *
 * ```ts
 * let tool = (name: string) => ({ name, description: name, parameters: {} })
 * let [read, spend] = [tool('read'), tool('spend')]
 * told([read, spend], [read, spend], [read, spend]) // ''
 * told([read, spend], [read], [read, spend]).split('\n').slice(2)
 * // ['No longer yours; a call to one is refused:', '- spend']
 * told([read], [read, spend], [read]).split('\n').at(-1)
 * // '{"name":"spend","description":"spend","parameters":{}}'
 * ```
 */
export let told = (
  had: Declared[],
  now: Declared[],
  sent: Declared[],
  why: (name: string) => string | undefined = () => undefined,
): string => {
  let before = index(had), after = index(now), lead = index(sent)
  let gone = had.filter((t) => !after.has(t.name))
  let differs = now.filter((t) => {
    let was = before.get(t.name)
    return t.name != LOAD && !(was && same(was, t))
  })
  let direct = differs.filter((t) => lead.has(t.name))
  let back = direct.filter((t) => same(lead.get(t.name)!, t))
  let changed = direct.filter((t) => !back.includes(t))
  let added = differs.filter((t) => !lead.has(t.name))
  let whole = (t: Declared) => !t.deferred
  let was = listed(before.get(LOAD)), is = listed(after.get(LOAD))
  let searchable = before.has(LOAD) && after.has(LOAD)
  let parts = [
    ...part(
      'No longer yours; a call to one is refused:',
      gone.map(({ name }) => {
        let reason = why(name)
        return `- ${name}${reason ? ': ' + reason : ''}`
      }),
    ),
    ...part(
      'As your tool list has them, to call directly:',
      back.map((t) => `- ${t.name}`),
    ),
    ...part(
      'Changed; call each directly, as it now reads:',
      changed.filter(whole).map(shown),
    ),
    ...part(
      `New; call each through ${BY_NAME}, with its name and args:`,
      added.filter(whole).map(shown),
    ),
    ...part(
      `New or changed; ${BY_NAME} with only a name answers how to call it:`,
      [...changed, ...added].filter((t) => t.deferred).map(catalogued),
    ),
    ...searchable
      ? [
        ...part(
          `${LOAD} can now load:`,
          is.filter((l) => !was.includes(l)),
        ),
        ...part(
          `${LOAD} no longer lists:`,
          was.filter((l) => !is.some((n) => nameOf(n) == nameOf(l)))
            .map((l) => `- ${nameOf(l)}`),
        ),
      ]
      : [],
  ]
  return parts.length
    ? [
      'Your tools changed. This corrects your tool list until the list is next sent anew.',
      ...parts,
    ].join('\n\n')
    : ''
}

let nameOf = (line: string) => line.slice(2).split(':')[0]
