/** Small model-facing descriptions of JSON values kept whole in the graph. */
import {
  LexError,
  parse,
  ParseError,
  run,
  RuntimeError,
  type Value,
} from '@gabrielbryk/jq-ts'

export let RESULT_LIMIT: number = 16_384
export let RESULT_MAX: number = 33_554_432

let BAD_ESCAPE = /^Invalid escape sequence "(\\[\s\S])"$/
let LIMITS = { maxSteps: 1_000_000, maxDepth: 128 }

/** Regex escaping as it appears in a result_query JSON argument. */
export let jqRegex: string =
  'For a literal question mark or dot in a regex, use test("[?]") or test("[.]").'

let object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value == 'object' && !Array.isArray(value)
let names = (value: Record<string, unknown>) =>
  Object.keys(value).slice(0, 16).map((key) => key.slice(0, 48))
let typeOf = (value: unknown) =>
  value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
let withArticle = (type: string) =>
  (type == 'array' || type == 'object' || type == 'undefined' ? 'an ' : 'a ') +
  type
let root = (value: unknown) => {
  let type = withArticle(typeOf(value))
  if (object(value)) return type + ' with keys ' + JSON.stringify(names(value))
  if (Array.isArray(value)) return type + ' of length ' + value.length
  return type
}

// The lexer ends its span just after the bad escape. Repair that one string
// at a time so comments, interpolation, and existing escapes keep their text.
// What is left after the repairs is the filter and the error it still has,
// if any, so a syntax error past an escape is the one reported.
let escaped = (filter: string, error: unknown) => {
  let inserted: number[] = []
  for (let i = 0; i < 16; i++) {
    let escape = error instanceof LexError &&
      error.message.match(BAD_ESCAPE)?.[1]
    let at = error instanceof LexError ? error.span.end - 2 : -1
    if (!escape || filter.slice(at, at + 2) != escape) break
    filter = filter.slice(0, at) + '\\' + filter.slice(at)
    inserted.push(at)
    try {
      parse(filter)
      return { filter }
    } catch (next) {
      error = next
    }
  }
  return inserted.length ? { filter, error, inserted } : undefined
}

// A key written as a path, `{.title}`, and the shorthand it means.
let keyHint = (filter: string, error: Error & { span: { start: number } }) => {
  if (!error.message.endsWith('as object key')) return ''
  let path = filter.slice(error.span.start).match(/^\.([A-Za-z_]\w*)/)?.[1]
  return path
    ? `An object key is a name, not a path: write {${path}} or ` +
      `{${path}: .${path}} for {.${path}}. `
    : 'An object key is a name or a quoted string: write {title} or ' +
      '{title: .title}. '
}

let nullOperand = (filter: string, error: RuntimeError) => {
  let left = /^Cannot subtract \w+ from null$/.test(error.message)
  let right = /^Cannot subtract null from \w+$/.test(error.message)
  if (!left && !right) return
  let expr = filter.slice(error.span.start, error.span.end)
  try {
    let node = parse(expr)
    if (node.kind != 'Binary' || node.op != '-') return
    let { start, end } = (left ? node.left : node.right).span
    return expr.slice(start, end)
  } catch {
    // A span in a compound assignment may name the assignment itself.
  }
}

// Follow the pipes to the expression at a span, keeping the steps that make its
// input. An as-binding passes its original input to the body and can supply
// variables used there.
let follow = (filter: string, { start, end }: RuntimeError['span']) => {
  let node = parse(filter)
  let path: string[] = []
  while (node.kind == 'Pipe' || node.kind == 'As') {
    if (node.kind == 'As') {
      node = end <= node.bind.span.end ? node.bind : node.body
    } else if (end <= node.left.span.end) {
      node = node.left
    } else {
      path.push(filter.slice(node.left.span.start, node.left.span.end))
      node = node.right
    }
  }
  return node.span.start == start && node.span.end == end
    ? { node, path }
    : undefined
}

let slicePath = (filter: string, span: RuntimeError['span']) => {
  let found = follow(filter, span)
  if (found?.node.kind != 'Slice') return
  let { node, path } = found
  let target = filter.slice(node.target.span.start, node.target.span.end)
  let atRoot = target == '.' && !path.length
  if (target != '.' || atRoot) path.push(target)
  return { path: path.join(' | '), root: atRoot ? node.target.span : null }
}

let sliceHint = (filter: string, value: Value, error: RuntimeError) => {
  if (error.message != 'Slice expected string or array') return ''
  try {
    let source = slicePath(filter, error.span)
    if (source) {
      let { path, root: target } = source
      let table = target && object(value) && rows(value)
      // The whole query, rewritten, would come back escaped inside a JSON
      // string; the one slice it changes reads plainly.
      if (target && table) {
        let slice = filter.slice(error.span.start, error.span.end)
        let fixed = table.path + slice.slice(target.end - error.span.start)
        return ` Slice target . has type object. Slice the rows at ${table.path}: ` +
          `in the query, write ${fixed} for ${slice}, and retry with the same id.`
      }
      let [type] = run(
        'first((' + path + ') | type | select(. != "array" and . != "string"))',
        value,
        { limits: { ...LIMITS, maxOutputs: RESULT_MAX } },
      )
      if (typeof type == 'string') {
        let next = type == 'object' ? path + ' | keys' : path
        return ' Slice target ' + path + ' has type ' + type + '. ' +
          (type == 'object'
            ? 'To list its keys, '
            : 'To read that value without slicing, ') +
          'retry with the same id and ' + JSON.stringify({ query: next }) + '.'
      }
    }
  } catch {
    // The diagnostic is bounded by the same evaluation limits.
  }
  let { start, end } = error.span
  return ' Failing slice: ' + filter.slice(start, end) + '.'
}

// A call that refuses null says only the type it wanted. Name the path that was
// null, asking of the first input the call fails on, not of any null beside it.
let nullHint = (filter: string, value: Value, error: RuntimeError) => {
  if (error.message == 'Step limit exceeded') return ''
  try {
    let found = follow(filter, error.span)
    if (found?.node.kind != 'Call' || !found.path.length) return ''
    let path = found.path.join(' | ')
    let call = filter.slice(error.span.start, error.span.end)
    let [isNull] = run(
      `first((${path}) | select(try ((${call}) | false) catch true)) | . == null`,
      value,
      { limits: { ...LIMITS, maxOutputs: RESULT_MAX } },
    )
    if (isNull !== true) return ''
    let table = rows(value)
    return ` ${path} evaluated to null.` +
      (table ? ` The rows are at ${table.path}.` : '')
  } catch {
    // The diagnostic is bounded by the same evaluation limits.
    return ''
  }
}

let stepHint = (error: RuntimeError) =>
  error.message == 'Step limit exceeded'
    ? ' Give the filter less to do: slice the input first, or find a word ' +
      'with indices("word") and slice around it instead of a regex repeat ' +
      'such as .{0,300}.'
    : ''

let caseHint = (value: Value, error: RuntimeError) => {
  if (!/^ascii_(?:down|up)case expects string$/.test(error.message)) return ''
  let [fn] = error.message.split(' ')
  let table = rows(value)
  let example = table
    ? `${table.path}[] | .. | strings | ${fn}`
    : `.. | strings | ${fn}`
  return ` Select a string field before ${fn}. To change case of all strings in ${
    table ? 'the result rows' : 'the input'
  }, retry with the same id and ${JSON.stringify({ query: example })}.`
}

// jq-ts quotes the value it refused, which can be the whole kept result. Its
// type says enough, and no message needs more than a line.
let QUOTED =
  /^(?:(null|boolean|number|string|array|object) \([\s\S]*\) (?=cannot be |can not be |is not valid |trailing )|(Cannot convert string|date) "[\s\S]*" (?=to number|does not match ))/
let why = ({ message }: Error) => {
  let said = message.replace(QUOTED, '$1$2 ')
  return said.length > 200 ? said.slice(0, 200) + '…' : said
}

// `inserted` are where the escape repairs put a backslash, so a position is
// said as it stands in the caller's own text.
let jqFailure = (
  error: Error,
  filter: string,
  value: Value,
  inserted: number[] = [],
): Error => {
  if (
    error instanceof ParseError || error instanceof LexError &&
      !BAD_ESCAPE.test(error.message)
  ) {
    let start = error.span.start
    let before = filter.slice(0, start).split('\n')
    let column = before.at(-1)!.length + 1 -
      inserted.filter((at) => at < start && at >= start - before.at(-1)!.length)
        .length
    let path = rows(value)?.path
    let query = path ? `${path}[:3]` : '.'
    return new Error(
      `jq syntax error at line ${before.length}, column ${column}: ` +
        `${why(error)}. ` +
        (error.message == 'Unterminated string literal'
          ? 'Close the string with a double quote. '
          : '') +
        keyHint(filter, error) +
        `Try ${JSON.stringify({ query })}. Input root is ${root(value)}.`,
    )
  }
  let said = 'jq query failed: ' + why(error) + '. Input root is ' +
    root(value) + '.'
  if (error instanceof LexError && BAD_ESCAPE.test(error.message)) {
    return new Error(said + ' ' + jqRegex)
  }
  let operand = error instanceof RuntimeError && nullOperand(filter, error)
  return new Error(
    operand
      ? said + ' The operand ' + operand + ' evaluated to null. ' +
        'If missing should count as zero, use (' + operand +
        ' // 0) in the subtraction.'
      : said +
        (error instanceof RuntimeError
          ? nullHint(filter, value, error) +
            sliceHint(filter, value, error) + caseHint(value, error) +
            stepHint(error)
          : ''),
  )
}

/**
 * The values a jq filter makes of a kept result, with bounded work even for
 * a recursive filter. Preserve backslashes in escapes jq does not recognize,
 * so regex escapes can be entered directly. Refusals describe the root and
 * can point to an offending expression or give a query the caller can retry.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * equal(jqOver('.a', { a: 1 }), [1])
 * ```
 */
export let jqOver = (
  filter: string,
  value: unknown,
  outputs = RESULT_MAX,
): unknown[] => {
  let options = { limits: { ...LIMITS, maxOutputs: outputs } }
  try {
    return run(filter, value as Value, options)
  } catch (error) {
    let fixed = escaped(filter, error)
    if (!fixed) throw jqFailure(error as Error, filter, value as Value)
    if (fixed.error) {
      throw jqFailure(
        fixed.error as Error,
        fixed.filter,
        value as Value,
        fixed.inserted,
      )
    }
    try {
      return run(fixed.filter, value as Value, options)
    } catch (error) {
      throw jqFailure(error as Error, fixed.filter, value as Value)
    }
  }
}
export let resultBytes = (value: unknown): number =>
  new TextEncoder().encode(JSON.stringify(value) ?? 'null').length

let rows = (
  value: unknown,
  path = '.',
  depth = 0,
): { value: unknown[]; path: string } | undefined => {
  if (Array.isArray(value)) return { value, path }
  if (!object(value)) return
  for (let key of ['result', 'rows', 'data', 'values']) {
    if (Array.isArray(value[key])) {
      return {
        value: value[key],
        path: path == '.' ? '.' + key : path + '.' + key,
      }
    }
  }
  if (depth >= 4) return
  for (let key of ['structuredContent', 'value']) {
    let table = rows(
      value[key],
      path == '.' ? '.' + key : path + '.' + key,
      depth + 1,
    )
    if (table) return table
  }
}
type Shape = {
  type: string
  keys?: string[]
  characters?: number
  rows?: number
  path?: string
  columns?: string[]
}
let shape = (value: unknown): Shape => {
  let table = rows(value)
  return {
    type: typeOf(value),
    ...object(value) ? { keys: names(value) } : {},
    ...typeof value == 'string' ? { characters: value.length } : {},
    ...table
      ? {
        rows: table.value.length,
        path: table.path,
        columns: [
          ...new Set(
            table.value.slice(0, 3).flatMap((row) =>
              object(row) ? names(row) : []
            ),
          ),
        ].slice(0, 16),
      }
      : {},
  }
}
let sample = (value: unknown, depth = 0): unknown => {
  if (typeof value == 'string') {
    return value.length > 256 ? value.slice(0, 256) + '…' : value
  }
  if (depth >= 4 && value && typeof value == 'object') return '[…]'
  if (Array.isArray(value)) {
    return value.slice(0, 3).map((v) => sample(v, depth + 1))
  }
  if (!object(value)) return value
  return Object.fromEntries(
    Object.entries(value).slice(0, 8).map(([k, v]) => [
      k.slice(0, 80),
      sample(v, depth + 1),
    ]),
  )
}
let preview = (value: unknown) => {
  let out = sample(value)
  let text = JSON.stringify(out) ?? 'null'
  return resultBytes(out) > 4096 ? text.slice(0, 1000) + '…' : out
}

export type ResultSummary = {
  id: string
  bytes: number
  shape: ReturnType<typeof shape>
  preview: unknown
  message: string
}
export let resultSummary = (
  id: string,
  value: unknown,
  bytes: number = resultBytes(value),
): ResultSummary => ({
  id,
  bytes,
  shape: shape(value),
  preview: preview(value),
  message: 'The complete result is kept in this space’s graph. ' +
    'Use result_query({id, query}) with jq syntax to narrow it, or ' +
    'await results.read(id) inside code_mode. The preview is abbreviated.',
})

export let RESULT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    bytes: { type: 'number' },
    shape: { type: 'object' },
    preview: {},
    message: { type: 'string' },
    space: { type: 'string' },
    app: { type: 'string' },
    scope: { type: 'string' },
  },
  required: ['id', 'bytes', 'shape', 'preview', 'message'],
}
