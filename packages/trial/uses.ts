/** What an app a behavior attempt built takes of the platform: the UI kits,
 * our packages, the app's client, live reads, optimistic writes and router
 * views, and which AI design tics its styles show. Scores are read from the app's files with zero model tokens and
 * recorded beside the attempt as `app_score`. They inform a comparison;
 * nothing passes or fails on them.
 *
 * The app is the case's own files (its `app_files` read fixtures) with the
 * attempt's writes laid over them, in order.
 * @module
 */
import { keys, parse, valueAt } from '@yaks/copy'
import type { Action, Behavior } from './behavior.ts'

export type Files = Record<string, string>

export type AppScore = {
  app: string
  files: number
  packages: string[]
  kit: boolean
  client: boolean
  live: boolean
  optimistic?: boolean
  router: boolean
  tics: Tic[]
}

/** The checks a tally names, each as the tally says it. */
export let CHECKS = {
  kit: 'UI kits',
  client: 'client',
  live: 'live sync',
  optimistic: 'optimistic updates',
  router: 'router views',
} as const

/** The design tics a model leaves when nobody chose, each as a tally says
 * it: spaced capitals over a heading, a colored bar down one side of a
 * callout, a small round dot beside a status. */
export let TICS = {
  eyebrow: 'spaced capitals',
  bar: 'a side bar',
  dot: 'a status dot',
} as const
export type Tic = keyof typeof TICS

// Each tic as the body of one CSS rule that draws it.
let drawn: Record<Tic, (rule: string) => boolean> = {
  eyebrow: (r) =>
    /text-transform\s*:\s*uppercase/i.test(r) &&
    /letter-spacing\s*:\s*(0?\.\d*[1-9]|[1-9])/.test(r),
  bar: (r) =>
    /inset\s+[2-9]px\s+0(?![.\d])/.test(r) ||
    /border-(left|inline-start)(-width)?\s*:\s*([2-9]|1\d)px/.test(r) &&
      /background|border-radius/.test(r),
  dot: (r) =>
    /(^|[;{\s])(width|inline-size)\s*:\s*([4-9]|1[0-2])(\.\d+)?px/.test(r) &&
    /border-radius\s*:\s*(50%|9{3,}|100%)/.test(r) &&
    /animation|box-shadow/.test(r),
}

/** The tics a stylesheet's rules draw, in TICS order. */
/// tics('.kicker { letter-spacing: .14em; text-transform: uppercase }') -> ['eyebrow']
/// tics('.note { border-left: 4px solid gold; border-radius: 10px }') -> ['bar']
/// tics('blockquote { border-left: 2px solid gray }') -> []
/// tics('.live i { width: 8px; border-radius: 50%; animation: pulse 2s }') -> ['dot']
export let tics = (css: string): Tic[] => {
  let rules = [...css.matchAll(/\{([^{}]*)\}/g)].map(([, body]) => body)
  return (Object.keys(TICS) as Tic[]).filter((t) => rules.some(drawn[t]))
}

let code = /\.(html?|[cm]?[jt]sx?)$/
let styled = /\.(html?|css|[cm]?[jt]sx?)$/
let comments = /\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|(^|[^:\\])\/\/.*$/gm
let specifiers = /(?:\bfrom|\bimport)\s*\(?\s*['"]([^'"]+)['"]/g
let reads = /\b(?:subscribe|watch|useRows|useAnswered)\s*\(|<Answer\b/
let writes = /\b(?:apply|edit|useStoreEdit)\s*\(|<Submit\b/
let handRolled =
  /localStorage\.setItem|method\s*:\s*['"](?:POST|PUT|PATCH|DELETE)['"]/i

/** The scores of one app's files. Comments are left out. */
export let score = (app: string, files: Files): AppScore => {
  let text = Object.entries(files)
    .filter(([path]) => code.test(path))
    .map(([, body]) => body.replace(comments, '$1'))
    .join('\n')
  let packages = [
    ...new Set(
      [...text.matchAll(specifiers)].flatMap(([, spec]) =>
        spec.match(/@yaks\/[\w-]+/)?.[0] ?? []
      ),
    ),
  ].sort()
  let live = reads.test(text)
  return {
    app,
    files: Object.keys(files).length,
    packages,
    kit: packages.includes('@yaks/ui') || packages.includes('@yaks/ux'),
    client: text.includes('api/client.js'),
    live,
    ...writes.test(text) || handRolled.test(text)
      ? { optimistic: writes.test(text) && live && !handRolled.test(text) }
      : {},
    router: /\brouter\s*\(/.test(text),
    tics: tics(
      Object.entries(files).filter(([path]) => styled.test(path))
        .map(([, body]) => body).join('\n'),
    ),
  }
}

let hidden = /<(script|style|template)\b[\s\S]*?<\/\1>|<!--[\s\S]*?-->/gi
let worded =
  /\b(?:placeholder|title|alt|aria-label|label)\s*=\s*(?:"([^"{}]+)"|'([^'{}]+)')/g
let between = />([^<>{}]*\p{L}[^<>{}]*)</gu
let entity = (s: string) =>
  s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")

// The words one file puts on a page: a copy file's snippets, the text and
// worded attributes of markup, and the text between JSX tags.
let words = (path: string, body: string): string[] => {
  if (/(^|\/)copy\.json$/.test(path)) {
    let copy = parse(body)
    return keys(copy).flatMap((key) => valueAt(copy, key) ?? [])
  }
  if (!/\.(html?|[jt]sx)$/.test(path)) return []
  let markup = body.replace(comments, '$1').replace(hidden, '')
  return [
    ...[...markup.matchAll(between)].map(([, text]) => text),
    ...[...markup.matchAll(worded)].map(([, a, b]) => a ?? b),
  ].map((text) => entity(text).replace(/\s+/g, ' ').trim())
}

/// appWords({ 'index.html': '<h1>Recipes</h1><script>x</script><input placeholder="Search">', 'copy.json': '{"a": "Add one"}' }) -> 'Add one\nRecipes\nSearch'
/** The words an app's pages show, read from its files as a visitor would see
 * them, a line each, in no page's order: what a cold reader is shown of an
 * app no browser opened. Text a script builds at run time is missed. */
export let appWords = (files: Files): string =>
  [
    ...new Set(
      Object.entries(files).sort(([a], [b]) => a < b ? -1 : 1)
        .flatMap(([path, body]) => words(path, body)).filter(Boolean),
    ),
  ].join('\n')

let str = (v: unknown) => typeof v == 'string' ? v : undefined

let written = ({ name, ok, args }: Action) =>
  name == 'app_files' && ok && (args.op ?? 'write') == 'write'
    ? [
      { path: str(args.path), content: str(args.content) },
      ...Array.isArray(args.files) ? args.files : [],
    ].flatMap(({ path, content }) =>
      str(path) && str(content) != null
        ? [{ app: String(args.app ?? ''), path: path!, content: content! }]
        : []
    )
    : []

/** The app an attempt wrote most files of, as the case gave it and the
 * attempt left it, or nothing when it wrote none. */
export let builtApp = (
  spec: Behavior,
  actions: Action[],
): { app: string; files: Files } | undefined => {
  let wrote = actions.flatMap(written)
  let count = (app: string) => wrote.filter((w) => w.app == app).length
  let app = wrote.map((w) => w.app).sort((a, b) => count(b) - count(a))[0]
  if (app == null) return
  let given = spec.tools.filter((t) => t.name == 'app_files')
    .flatMap((t) => t.fixtures)
    .flatMap(({ args = {}, reply }) =>
      args.app == app && args.op == 'read' && str(args.path)
        ? [[String(args.path), reply] as const]
        : []
    )
  return {
    app,
    files: Object.fromEntries([
      ...given,
      ...wrote.filter((w) => w.app == app)
        .map((w) => [w.path, w.content] as const),
    ]),
  }
}

/** The scores of the app an attempt built, if it built one. */
export let appScore = (
  spec: Behavior,
  actions: Action[],
): AppScore | undefined => {
  let built = builtApp(spec, actions)
  return built && score(built.app, built.files)
}

/** One line of what an app takes and misses. */
export let takes = (s: AppScore): string => {
  let named = (pass: boolean) =>
    Object.entries(CHECKS).flatMap(([key, label]) =>
      s[key as keyof typeof CHECKS] === pass ? [label] : []
    )
  let shown = (s.tics ?? []).map((t) => TICS[t])
  return [
    `${s.app} takes ${[...named(true), ...s.packages].join(', ') || 'nothing'}`,
    ...named(false).length ? [`misses ${named(false).join(', ')}`] : [],
    ...shown.length ? [`shows ${shown.join(', ')}`] : [],
  ].join('; ')
}
