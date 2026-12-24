// What an act is and whether a request is inside its rules: pure values, with
// no graph. An act's rules are its JSON Schema, and the schema may leave no
// place for free text, since whoever carries the act out reads the arguments.

import { errorsText, toolCheck } from '@yaks/vocab/tools'

/** A JSON Schema, as configuration writes it. */
export type Schema = Record<string, unknown>

/** An administrative act: what it does and the schema of its arguments. */
export type Act = { description: string; input: Schema }

/** Every act by name, as configuration gives them. */
export type Acts = Record<string, Act>

let object = (v: unknown): v is Schema =>
  !!v && typeof v == 'object' && !Array.isArray(v)

const PLAIN = ['number', 'integer', 'boolean']
const BOUNDS: Record<string, string[]> = {
  object: ['properties', 'required', 'additionalProperties'],
  array: ['items', 'minItems', 'maxItems', 'uniqueItems'],
  string: ['pattern', 'minLength', 'maxLength'],
  number: ['minimum', 'maximum', 'multipleOf'],
  integer: ['minimum', 'maximum', 'multipleOf'],
  boolean: [],
}
const ALWAYS = ['type', 'description', 'enum', 'const']

/** The schema with each `pattern` covering the whole string, or an error
 * naming the place that would admit free text or a keyword not read here.
 *
 * ```ts
 * import { closed } from '@yaks/steward'
 * import { equal, throws } from '@yaks/testing'
 *
 * equal(closed({ type: 'string', pattern: '[a-z]+' }), {
 *   type: 'string',
 *   pattern: '^(?:[a-z]+)$',
 * })
 * await throws(() => closed({ type: 'string' }), 'any text')
 * ```
 */
export let closed = (s: unknown, at = 'input'): Schema => {
  let no = (why: string) => new Error(`${at} ${why}`)
  if (!object(s)) throw no('must be a JSON Schema object')
  let fixed = 'enum' in s || 'const' in s
  let type = String(s.type)
  if (!fixed && !Object.hasOwn(BOUNDS, type)) {
    throw no(`needs a type: ${Object.keys(BOUNDS).join(', ')}`)
  }
  let known = [...ALWAYS, ...BOUNDS[type] ?? []]
  let odd = Object.keys(s).filter((k) => !known.includes(k))
  if (odd.length) throw no(`uses ${odd.join(', ')}, which acts do not support`)
  if (fixed || PLAIN.includes(type)) return s
  if (type == 'string') {
    if (typeof s.pattern != 'string') {
      throw no('admits any text: give it an enum, a const or a pattern')
    }
    return { ...s, pattern: `^(?:${s.pattern})$` }
  }
  if (type == 'array') return { ...s, items: closed(s.items, `${at}[]`) }
  if (s.additionalProperties !== false) {
    throw no('must set additionalProperties to false')
  }
  return {
    ...s,
    properties: Object.fromEntries(
      Object.entries(object(s.properties) ? s.properties : {}).map((
        [k, v],
      ) => [k, closed(v, `${at}.${k}`)]),
    ),
  }
}

/** Configured acts, their schemas checked and closed. */
export let ready = (acts: Acts): Acts =>
  Object.fromEntries(
    Object.entries(acts).map(([name, act]) => {
      if (object(act.input) && act.input.type != 'object') {
        throw new Error(`${name}.input must be an object schema`)
      }
      return [name, { ...act, input: closed(act.input, `${name}.input`) }]
    }),
  )

/** Why a request is outside the rules of `acts` (from `ready`), or undefined
 * when it is inside them.
 *
 * ```ts
 * import { ready, refusal } from '@yaks/steward'
 * import { equal } from '@yaks/testing'
 *
 * let acts = ready({
 *   guest_reboot: {
 *     description: 'Reboot a guest.',
 *     input: {
 *       type: 'object',
 *       properties: { guest: { enum: [101, 105] } },
 *       required: ['guest'],
 *       additionalProperties: false,
 *     },
 *   },
 * })
 * equal(refusal(acts, 'guest_reboot', { guest: 101 }), undefined)
 * equal(typeof refusal(acts, 'guest_reboot', { guest: 107 }), 'string')
 * ```
 */
export let refusal = (
  acts: Acts,
  name: string,
  args: unknown,
): string | undefined => {
  if (!Object.hasOwn(acts, name)) {
    return `The steward has no such act. Its acts: ${
      Object.keys(acts).join(', ') || 'none'
    }`
  }
  let { input } = acts[name]
  let errors = toolCheck(input)(args)
  return errors.length
    ? `Outside the rules of ${name}: ${errorsText(errors, input, args)}`
    : undefined
}

/** A request in one line, made from its data: `guest_reboot guest=101`. */
export let titled = (act: string, args: Record<string, unknown>): string =>
  [act, ...Object.entries(args).map(([k, v]) => `${k}=${JSON.stringify(v)}`)]
    .join(' ')
