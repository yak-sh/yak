// What an app's test run reaches, stood up in Deno: the compiler bundling
// with esbuild as yak-esbuild does, and an evaluator running each file's
// program in this process (trusted fixture code only). `asks` counts the
// compiles; `runs` the Workers.
import { compile } from '@yaks/esbuild/compile'
import type { Env } from './env.ts'
import { compiler } from '../../packages/esbuild/testing.ts'

let url = (source: string) =>
  'data:text/javascript,' + encodeURIComponent(source)

export let testing = () => {
  let seen = { asks: [] as string[], runs: 0 }
  let ESBUILD = compiler(async (req) => {
    let { ask, catalog } = await req.json()
    seen.asks.push(ask.worker?.entry ?? '')
    // The starter names platform packages its tests never import, which
    // this compiler's empty catalog does not hold.
    delete ask.files['package.json']
    return Response.json(await compile(ask, catalog))
  })
  let CODE_MODE: NonNullable<Env['CODE_MODE']> = async (modules, bridge) => {
    seen.runs++
    // The hosted evaluator holds the run's budget through `prepare`.
    await bridge.prepare(() => Promise.resolve())
    // Each file's globals are its own Worker's: kept on a fresh object the
    // program is handed in place of `globalThis`.
    let key = `app test ${crypto.randomUUID()}`
    let self = {} as Record<string, unknown>
    ;(globalThis as Record<string, unknown>)[key] = self
    try {
      let own = `self[${JSON.stringify(key)}]`
      // The bundle's files read `test`, `Deno` and `store` as globals.
      let tests = url(
        `const Deno = { test: (...a) => ${own}.test(...a) };\n` +
          `const test = Deno.test;\n` + modules['tests.js'],
      )
      let source = modules['script.js']
        .replace(
          "import { WorkerEntrypoint } from 'cloudflare:workers';",
          `class WorkerEntrypoint {}\nconst globalThis = ${own};`,
        )
        .replace('"./tests.js"', JSON.stringify(tests))
        .replace(
          '"./worker.js"',
          () =>
            JSON.stringify(url(
              (modules['worker.js'] ?? '').replaceAll(
                '"./app.js"',
                JSON.stringify(
                  url(
                    (modules['app.js'] ?? '')
                      .replace("'./tests.js'", JSON.stringify(tests)),
                  ),
                ),
              ),
            )),
        )
      let program = await import(url(source))
      return await new program.default().run(bridge)
    } finally {
      delete (globalThis as Record<string, unknown>)[key]
    }
  }
  return { seen, bindings: { ESBUILD, CODE_MODE } }
}
