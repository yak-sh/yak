// What one of the Operator's steps did, for the person it works for to open:
// the files a call read or wrote, each by its path with a short diff or
// excerpt; what else it was asked for; and what came back. Worked out once
// from the call and its result where they are kept (`detailsOf`), short and
// without credentials, so the page is sent this and never the raw rows
// (operator-draw.ts `wire`), and drawn from it with the kit (`drawDetails`).
//
// A call whose account says nothing its title doesn't comes to nothing here,
// and its step doesn't open. What an app's errors and tests say stays with the
// Operator, which fixes them, as does the text of a step's own failure.
import type { Bundle, Comp } from '@yaks/graph/bundle'
import { toolEid } from '@yaks/tools/result'
import { scrub } from '@yaks/session/scrub'
import { readable } from '@yaks/session/conversation'
import { markdown } from '@yaks/ui/prose'
import { Body, Diff, More } from '@yaks/ui/parts'
import { createElement as h, type ReactNode as Node } from 'react'

/** One thing a step shows: a file by its `path`, with what changed in it or
 * what it holds; words, in Markdown; text as it stands (`source`); or data,
 * by its names. */
export type Shown = {
  path?: string
  before?: string
  after?: string
  words?: string
  source?: string
  value?: unknown
}

/** What a call asked for and what came back. */
export type Details = { asked: Shown[]; came: Shown[] }

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

let named = (...names: string[]) => new Set(names.map(toolEid))
let FILES = toolEid('app_files')
// Their arguments and answers are an app's errors.
let ERRORS = named('app_errors', 'app_test', 'platform_bug')
// Their answers hold test output, or a page's console and errors.
let REPORTS = named('app_deploy', 'app_preview')
// Their answers are what a command printed, not Markdown.
let PRINTED = named('sandbox_shell', 'sandbox_exec', 'sandbox_wait')
// They take or answer a credential.
let KEYS = ['grant', 'secret_set', 'app_secret_set', 'app_upload_link']
let KEYED = named(...KEYS)
let CODE = ['script', 'command', 'cmd']

let SECRET =
  /secret|passw|token|credential|authorization|cookie|api_?key|key_hash|base64|^code$/i
let ID =
  /^(#[\da-f]{8,}|[\da-f]{40}|[\da-f]{64}|[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12})$/i

let cut = (text: string, most: number) =>
  text.length > most ? text.slice(0, most) + '…' : text

// The first lines of a text.
let excerpt = (text: string, lines = 12) => {
  let all = scrub(text).trimEnd().split('\n')
  return cut(all.slice(0, lines).join('\n'), 900) +
    (all.length > lines ? '\n…' : '')
}

let empty = (v: unknown) =>
  v == null || v === '' ||
  typeof v == 'object' && !Object.keys(v as object).length

// A value without credentials, ids or the graph's own bookkeeping, at most
// `most` entries of `long` characters each, `deep` levels down.
let tidy = (v: unknown, most: number, long: number, deep: number): unknown => {
  if (typeof v == 'string') {
    return ID.test(v.trim()) ? undefined : cut(scrub(v), long)
  }
  if (v == null || typeof v != 'object') return v
  // One of something is that thing.
  if (Array.isArray(v) && v.length == 1) return tidy(v[0], most, long, deep)
  if (deep < 1) return
  let keep = (kept: [string, unknown][]) =>
    kept.map(([k, x]) => [k, tidy(x, most, long, deep - 1)] as const)
      .filter(([, x]) => !empty(x))
  if (Array.isArray(v)) {
    let kept = keep(Object.entries(v.slice(0, most))).map(([, x]) => x)
    return v.length > most ? [...kept, `and ${v.length - most} more`] : kept
  }
  let held = Object.entries(v).filter(([k]) =>
    k != 'entity' && !k.startsWith('$') && !SECRET.test(k)
  )
  return Object.fromEntries([
    ...keep(held.slice(0, most)),
    ...held.length > most ? [['…', `and ${held.length - most} more`]] : [],
  ])
}

// The fullest account of a value that is still short.
let short = (v: unknown): unknown => {
  let out: unknown
  for (let [most, long, deep] of [[11, 400, 3], [6, 160, 3], [5, 120, 2]]) {
    out = tidy(v, most, long, deep)
    if ((JSON.stringify(out) ?? '').length <= 3000) break
  }
  return out
}

let valued = (v: unknown): Shown[] => {
  let value = short(v)
  return empty(value) ? [] : [{ value }]
}

// The files a write or an edit names, each with what it put there.
let written = (args: Comp): Shown[] => {
  let list = (v: unknown) => Array.isArray(v) ? v as Comp[] : []
  let given = [
    ...list(args.edits),
    ...list(args.files),
    ...list(args.drafts).flatMap((d) => list(d?.files)),
  ]
  let each = given.length ? given : [args]
  let shown = each.flatMap((f): Shown[] => {
    let path = String(f?.path ?? args.path ?? '')
    if (!path) return []
    return typeof f.find == 'string'
      ? [{
        path,
        before: excerpt(f.find),
        after: excerpt(String(f.replace ?? '')),
      }]
      : typeof f.content == 'string'
      ? [{ path, source: excerpt(f.content) }]
      : [{ path }]
  })
  let rest = shown.length - 8
  return rest > 0
    ? [...shown.slice(0, 8), { words: `And ${rest} more.` }]
    : shown
}

// Several files as one read answers them (yaks.app's files_read.ts
// `perusal`): each its path and sha, then its text in a fence.
let READ = /^(.+) — sha256 [\da-f]{64}\n(`{3,})[^\n]*\n([\s\S]*?)\n?\2$/gm
let LISTED = /^(.+) — sha256 [\da-f]{64}$/gm

let files = (args: Comp, body: string): Details | undefined => {
  let op = String(
    args.op ??
      (args.edits || args.find != null
        ? 'patch'
        : args.content != null || args.base64 != null || args.files ||
            args.drafts
        ? 'write'
        : args.path || args.paths
        ? 'read'
        : 'list'),
  )
  if (op == 'write' || op == 'patch') return { asked: written(args), came: [] }
  if (op == 'read' && args.path && !args.encoding) {
    return {
      asked: [],
      came: body ? [{ path: String(args.path), source: excerpt(body) }] : [],
    }
  }
  if (op == 'read') {
    let all = [...body.matchAll(READ)]
    let came = all.slice(0, 8).map(([, path, , text]): Shown => ({
      path,
      source: excerpt(text, 6),
    }))
    if (all.length > 8) came.push({ words: `And ${all.length - 8} more.` })
    if (came.length) return { asked: [], came }
  }
  if (op == 'list') {
    let paths = [...body.matchAll(LISTED)].map(([, path]) => path)
    if (paths.length) {
      return { asked: [], came: [{ source: excerpt(paths.join('\n'), 40) }] }
    }
  }
}

// An answer in words, or the data it is.
let answered = (body: string, printed: boolean): Shown[] => {
  let text = body.trim()
  if (/^[[{]/.test(text)) {
    try {
      // Rows can be followed by the long texts they name.
      let value = JSON.parse(
        text.match(/^[[{]\n[\s\S]*?\n[\]}](?=\n|$)/)?.[0] ?? text,
      )
      // What a script returned, without the list of calls it made.
      return valued(value?.calls && 'value' in value ? value.value : value)
    } catch {
      return [{ source: excerpt(text) }]
    }
  }
  if (printed) return text ? [{ source: excerpt(text, 20) }] : []
  let words = scrub(text)
    // A guide page opens with its own front matter.
    .replace(/^---\n[\s\S]*?\n---\n/, '')
    .replace(/,? ?—? ?sha256 [\da-f]{64}/g, '')
    .trim()
  return words && !ID.test(words) ? [{ words: cut(words, 1200) }] : []
}

/** What the call `b` asked for and its `result` answered, less what `title`,
 * the step's own words, already says. */
export let detailsOf = (
  b: Bundle,
  result: Bundle | undefined,
  title: string,
): Details => {
  let call = comp(b, 'call')!
  let to = String(call.to)
  if (ERRORS.has(to)) return { asked: [], came: [] }
  let args = (call.args ?? {}) as Comp
  let failed = !!(result?.refusal || result?.exception || result?.failed)
  let body = result && !failed
    ? String(comp(result, 'content')?.body ?? '')
    : ''
  let filed = to == FILES ? files(args, body) : undefined
  if (filed) return filed
  // The tool a call has another run (an approval, a command, a reminder).
  let runs = KEYS.includes(String(args.tool ?? args.name ?? ''))
  let code = CODE.filter((k) => typeof args[k] == 'string')
  let rest = Object.fromEntries(
    Object.entries(args).filter(([k, v]) =>
      !code.includes(k) && !(to == FILES && k == 'op') &&
      !(KEYED.has(to) && k == 'value') && !(runs && k == 'args') &&
      !(typeof v == 'string' && title.includes(v))
    ),
  )
  return {
    asked: [
      ...code.map((k): Shown => ({ source: excerpt(String(args[k])) })),
      ...valued(rest),
    ],
    came: REPORTS.has(to) || KEYED.has(to) || runs
      ? []
      : answered(body, PRINTED.has(to)).filter((s) =>
        !s.words || !title.includes(s.words)
      ),
  }
}

let drawShown = (s: Shown): Node[] => [
  ...s.path ? [h(More.Value, {}, h(Body.Code, {}, s.path))] : [],
  ...s.before != null || s.after != null
    ? [h(Diff, { before: s.before, after: s.after })]
    : [],
  ...s.source ? [h(Body.Source, { mod: 'detail' }, s.source)] : [],
  ...s.words ? [markdown(s.words)] : [],
  ...s.value === undefined ? [] : [readable(s.value)],
]

/** A step's account as its fold draws it (@yaks/session `stepDetails`). */
export let drawDetails = (
  { asked, came }: Details,
): { asked: Node[]; came: Node[] } => ({
  asked: asked.flatMap(drawShown),
  came: came.flatMap(drawShown),
})
