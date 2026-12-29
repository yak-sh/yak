// Remove query operands and file paths from refusal prose before it is kept
// or mailed. Caller-facing recovery instructions are not changed.
import { argsOf, type Bundle } from '@yaks/graph'

// Advice can quote a complete query as a JSON string, or show comparisons
// inline. Inline operands can contain quoted spaces, lists and ranges.
let QUERY = /(\bq:\s*)"(?:\\[\s\S]|[^"\\])*(?:"|$)/g
let OPERAND =
  /((?<![\w.<])[.*+]?\w+(?:\.\w+)*)(!=|~=|<=|>=|->|<-|=|[<>](?![=-]))(?!<value>)(?:"(?:\\[\s\S]|[^"\\])*(?:"|$)|'(?:\\[\s\S]|[^'\\])*(?:'|$)|[^\s&|();"'`])+/g

export let queryValues = (said: string): string =>
  said
    .replace(QUERY, '$1<query>')
    .replace(/(\bwrite )\.[^\n]+$/g, (retry, lead) =>
      said.includes('filters nothing:') ? `${lead}<query>` : retry)
    .replace(
      /(Use the bare word )[\s\S]*( to search all indexed text\.)/g,
      '$1<value>$2',
    )
    .replace(/(Use the bare word )(?!<value>)[\s\S]*$/, '$1<value>')
    .replace(
      /(cannot compile words: )[\s\S]*( needs a search index)/,
      '$1<value>$2',
    )
    .replace(/(cannot compile \.kind: )[\s\S]*( names no kind)/, '$1<value>$2')
    .replace(/'\.in=[\s\S]*(' chooses the app\.)/, "'.in=<value>$1")
    .replace(OPERAND, '$1$2<value>')

// Older, uncounted occurrences have only the prose, not the call arguments.
// Drop file-specific recovery instructions as a unit: they can list paths as
// well as repeat the requested path in a suggested call.
export let fileCause = (said: string): string => {
  if (/^no file /i.test(said)) return 'No file at <path>.'
  if (/^No test file at /.test(said)) return 'No test file at <path>.'
  let patch = /^(find matched (?:\d+|<n>) times in )/.exec(said)
  if (patch) return `${patch[1]}<path>.`
  if (/^Offset (?:\d+|<n>) is outside /.test(said)) {
    return 'Read offset is outside <path>.'
  }
  if (/^no history for /i.test(said)) return 'No history for <path>.'
  if (/^Repeated file path: /.test(said)) return 'Repeated file path: <path>.'
  if (/^nothing has replaced /.test(said)) return 'Nothing has replaced <path>.'
  if (/^there was no file at /.test(said)) {
    return 'There was no file at <path> at the requested time.'
  }
  if (/ has not been written since /.test(said)) {
    return '<path> has not been written since the requested time.'
  }
  if (/'s history — op history lists /.test(said)) {
    return 'No matching revision in the history of <path>.'
  }
  if (/'s bytes .* are no longer kept /.test(said)) {
    return 'The bytes of <path> are no longer kept.'
  }
  return said
}

let paths = (value: unknown): string[] => {
  if (!value || typeof value != 'object') return []
  if (Array.isArray(value)) return value.flatMap(paths)
  return Object.entries(value).flatMap(([name, item]) => {
    if (name == 'path' || name == 'paths' || name == 'into') {
      return (Array.isArray(item) ? item : [item]).filter((p): p is string =>
        typeof p == 'string' && p.length > 0
      )
    }
    return ['edits', 'files', 'drafts'].includes(name) ? paths(item) : []
  })
}

export let fileValues = (said: string, call: Bundle): string => {
  let values = paths(argsOf(call)).flatMap((p) => {
    let relative = p.replace(/^\/+/, '')
    return [
      p,
      relative,
      JSON.stringify(p).slice(1, -1),
      JSON.stringify(relative).slice(1, -1),
    ]
  }).filter(Boolean).sort((a, b) => b.length - a.length)
  if (!values.length) return said
  let literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return said.replace(
    new RegExp([...new Set(values)].map(literal).join('|'), 'g'),
    '<path>',
  )
}
