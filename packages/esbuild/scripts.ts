/**
 * An esbuild plugin that puts each `script(fn)` (@yaks/ui/script) in its
 * place as `fn`'s source compiled apart (`inline`): a bundle that keeps
 * names wraps each function named inside `fn` in a helper the bundle
 * defines, which the page's inline script made of `fn`'s text would call
 * and not have ("L$1 is not defined").
 *
 * `fn` is read from its module as this process loads it, where its source
 * is its own, so it is a name the module exports.
 *
 * @module
 */
import type { Plugin } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { inline } from './inline.ts'

let USES = /^import\b[^;]*['"]@yaks\/ui\/script['"]/m
let CALL = /\bscript\(\s*([A-Za-z_$][\w$]*)\s*\)/g

/** Each `script(fn)` in `source`, the module at `path`, as `fn`'s text. */
export let compiled = async (path: string, source: string): Promise<string> => {
  let module: Record<string, unknown> | undefined
  let texts = new Map<string, string>()
  for (let [, name] of source.matchAll(CALL)) {
    if (texts.has(name)) continue
    module ??= await import(pathToFileURL(path).href)
    let fn = module![name]
    if (typeof fn != 'function') {
      throw Error(`script(${name}) in ${path}: export ${name} from its module`)
    }
    texts.set(name, JSON.stringify(await inline(String(fn))))
  }
  return source.replace(CALL, (call, name) => texts.get(name) ?? call)
}

/** The plugin, for a bundle whose inline scripts are made by `script`. */
export let scripts: Plugin = {
  name: 'scripts',
  setup(build) {
    build.onLoad({ filter: /\.tsx?$/ }, async ({ path }) => {
      let source = await readFile(path, 'utf8')
      if (!USES.test(source)) return
      return {
        contents: await compiled(path, source),
        loader: path.endsWith('x') ? 'tsx' : 'ts',
      }
    })
  },
}
