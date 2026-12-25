// Deno's explicit file arguments override configuration exclusions, and its
// --ignore is not a reliable answer: deno 2.9 formatted an ignored
// pnpm-lock.yaml when a `**` exclusion stood beside it and deno.lock came
// first among the paths. So a path an exclusion names is never passed at
// all; the exclusions also go to Deno as --ignore for what it walks itself.
// Deno keeps file-type support and all formatting options. A checkout without
// a Deno config never chose Deno's formatter, so it is not formatted: Deno's
// defaults would rewrite a Rails app's Markdown and YAML it never authored.
import { parse, type ParseError, printParseErrorCode } from 'jsonc-parser'
import * as disk from '@yaks/file/io'

let object = (value: unknown): value is Record<string, unknown> =>
  value != null && typeof value == 'object' && !Array.isArray(value)
let paths = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((path): path is string => typeof path == 'string')
    : []

// An exclusion as Deno reads one: a glob (`**` any depth, `*` and `?` within
// one segment) or a path, which also covers everything beneath it.
let pattern = (glob: string): RegExp =>
  new RegExp(
    '^' +
      glob.replace(/^\.\//, '').replace(/\/+$/, '')
        .split(/(\*\*\/|\*\*|\*|\?)/)
        .map((part) =>
          part == '**/'
            ? '(?:.*/)?'
            : part == '**'
            ? '.*'
            : part == '*'
            ? '[^/]*'
            : part == '?'
            ? '[^/]'
            : part.replace(/[.+^${}()|[\]\\]/g, '\\$&')
        ).join('') +
      '(?:/.*)?$',
  )

/// excluded(['pnpm-lock.yaml'], './pnpm-lock.yaml') -> true
/// excluded(['**/.wrangler'], 'workers/yak/.wrangler/tmp/a.js') -> true
/// excluded(['bench/flake-ci-*.json'], 'bench/flake-ci-1.json') -> true
/// excluded(['workers/yak/fixtures'], './workers/yak/fixtures/a/b.ts') -> true
/// excluded(['pnpm-lock.yaml'], 'packages/a/mod.ts') -> false
/// excluded(['bench/flake-ci-*.json'], 'bench/flake-ci/a.json') -> false
/** Whether any exclusion names a checkout-relative path. */
export let excluded = (globs: string[], path: string): boolean => {
  let file = path.replace(/^\.\//, '')
  return globs.some((g) => !g.startsWith('!') && pattern(g).test(file))
}

export let formatting = (
  files: string[],
  config: unknown,
  file = 'deno.json',
): string[] => {
  let root = object(config) ? config : {}
  let fmt = object(root.fmt) ? root.fmt : {}
  let globs = [...new Set([...paths(root.exclude), ...paths(fmt.exclude)])]
  let kept = files.filter((path) => !excluded(globs, path))
  // Deno given no path formats the whole checkout.
  return kept.length
    ? [
      'fmt',
      '--config',
      file,
      '--permit-no-files',
      ...globs.map((path) => '--ignore=' + path),
      ...kept,
    ]
    : []
}

let read = (path: string) =>
  disk.readTextFile(path).catch((e) => {
    if (disk.isNotFound(e)) return undefined
    throw e
  })

/** The checkout's Deno config, or undefined when it has none. */
export let formatConfig = async (
  cwd: string,
  source: (path: string) => Promise<string | undefined> = read,
): Promise<{ file: string; config: unknown } | undefined> => {
  for (let file of ['deno.json', 'deno.jsonc']) {
    let text = await source(disk.join(cwd, file))
    if (text == null) continue
    let errors: ParseError[] = []
    let config: unknown = parse(text, errors, { allowTrailingComma: true })
    let error = errors[0]
    if (error) {
      throw new SyntaxError(
        `${file} at offset ${error.offset}: ${
          printParseErrorCode(error.error)
        }`,
      )
    }
    return { file, config: config ?? {} }
  }
}
