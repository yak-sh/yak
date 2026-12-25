// tsgo's command line checks every imported source body. Its program API
// resolves the same complete program, but can check just the selected files:
// dependencies still supply their inferred types without becoming more work.
import type { Diagnostic } from 'typescript-native/unstable/async'

/** The native program's diagnostic doors, without starting a compiler. */
export type Program = {
  getProgramDiagnostics(): Promise<readonly Diagnostic[]>
  getConfigFileParsingDiagnostics(): Promise<readonly Diagnostic[]>
  getSyntacticDiagnostics(file: string): Promise<readonly Diagnostic[]>
  getBindDiagnostics(file: string): Promise<readonly Diagnostic[]>
  getSemanticDiagnostics(file: string): Promise<readonly Diagnostic[]>
}

/** What a check found, and the sources it had no time to check. */
export type Checked = { found: Diagnostic[]; left: string[] }

// How many sources are asked about at once: a compiler answers them on its
// threads, and one at a time leaves those idle.
let AT_ONCE = 16

/** Diagnostics of the project and the selected sources, including parsing
 * and binding failures. Imported types remain part of the native program.
 * Whole-program global diagnostics belong to --all: the native API's global
 * request checks every imported body before returning those diagnostics.
 * Sources are started in the order given, several at once. Once `late`
 * settles, those not yet checked are `left`, and what the others found is
 * kept. */
export let diagnostics = async (
  program: Program,
  roots: string[],
  late: Promise<unknown> = new Promise(() => {}),
): Promise<Checked> => {
  let over = false
  let out = late.then(() => {
    over = true
  })
  // The answers, or nothing when they did not come in time.
  let take = async (asked: Promise<readonly Diagnostic[]>[]) => {
    let all = Promise.all(asked)
    all.catch(() => {})
    let got = await Promise.race([all, out])
    return got ? got.flat() : undefined
  }
  let whole = await take([
    program.getProgramDiagnostics(),
    program.getConfigFileParsingDiagnostics(),
  ])
  let by: (Diagnostic[] | undefined)[] = roots.map(() => undefined)
  let next = 0
  let worker = async () => {
    while (next < roots.length && !over) {
      let at = next++, root = roots[at]
      by[at] = await take([
        program.getSyntacticDiagnostics(root),
        program.getBindDiagnostics(root),
        program.getSemanticDiagnostics(root),
      ])
    }
  }
  if (whole) await Promise.all(Array.from({ length: AT_ONCE }, worker))
  let found = [...whole ?? [], ...by.flatMap((d) => d ?? [])]
  return {
    found: [...new Map(found.map((d) => [JSON.stringify(d), d])).values()],
    left: roots.filter((_, at) => !by[at]),
  }
}

/** The native API's process lifetime, with a boundary tests can supply. */
export type API = {
  updateSnapshot(params: { openProjects: string[] }): Promise<{
    getProject(config: string): { program: Program } | undefined
  }>
  close(): Promise<void>
}

/** Check one project and always close its compiler, including on failure. */
export let check = async (
  api: API,
  config: string,
  roots: string[],
  late: Promise<unknown> = new Promise(() => {}),
): Promise<Checked> => {
  let over = false
  let out = late.then(() => {
    over = true
  })
  try {
    let opened = api.updateSnapshot({ openProjects: [config] })
    opened.catch(() => {})
    let snapshot = await Promise.race([opened, out])
    if (!snapshot) return { found: [], left: roots }
    let project = snapshot.getProject(config)
    if (!project) throw new Error(`Cannot open native type project ${config}`)
    return await diagnostics(project.program, roots, late)
  } finally {
    // A busy compiler answers a close only once its work is done.
    let closed = api.close()
    if (over) closed.catch(() => {})
    else await closed
  }
}

let message = (d: Diagnostic): string =>
  [d.text, ...d.messageChain?.map(message) ?? []].join('\n  ')

/** A native diagnostic in the command line format check-types reports. */
export let format = (
  d: Diagnostic,
  read = (path: string) => Deno.readTextFileSync(path),
  cwd = Deno.cwd(),
): string => {
  if (!d.fileName) return `error TS${d.code}: ${message(d)}`
  let before = read(d.fileName).slice(0, Math.max(0, d.pos)).split('\n')
  let file = d.fileName.startsWith(cwd + '/')
    ? d.fileName.slice(cwd.length + 1)
    : d.fileName
  return `${file}(${before.length},${
    before.at(-1)!.length + 1
  }): error TS${d.code}: ${message(d)}`
}

/** One compiler for the checks running at once: each takes it as its own, it
 * parses what their programs share only once, and the last to close it ends
 * it. Its process starts with a request of its own before any project opens:
 * a native API asked twice before it has started one starts two, and the one
 * it forgets keeps this process from exiting. `starting` surrounds that start. */
export let pooled = (
  make: () => API,
  starting = <T>(start: () => Promise<T>): Promise<T> => start(),
): () => API => {
  let held: { api: API; started?: Promise<unknown> } | undefined
  let users = 0
  return () => {
    let one = held ??= { api: make() }
    users++
    return {
      updateSnapshot: async (params) => {
        await (one.started ??= starting(() =>
          one.api.updateSnapshot({ openProjects: [] })
        ))
        return await one.api.updateSnapshot(params)
      },
      close: async () => {
        if (--users) return
        held = undefined
        await one.api.close()
      },
    }
  }
}

/** `check` under a native compiler of its own, started in `cwd`. */
export let compileIn = async (
  cwd: string,
  config: string,
  roots: string[],
  late?: Promise<unknown>,
): Promise<Checked> => {
  let { API } = await import('typescript-native/unstable/async')
  return await check(new API({ cwd }), config, roots, late)
}

if (import.meta.main) {
  // `--until=<epoch ms>` first bounds the check; each source it leaves is said
  // as `unchecked <path>`.
  let until = Number(Deno.args[0].match(/^--until=(\d+)$/)?.[1] ?? NaN)
  let bounded = !Number.isNaN(until)
  let [config, ...roots] = bounded ? Deno.args.slice(1) : Deno.args
  let late = bounded
    ? new Promise((done) =>
      Deno.unrefTimer(setTimeout(done, Math.max(0, until - Date.now())))
    )
    : undefined
  let { found, left } = await compileIn(Deno.cwd(), config, roots, late)
  for (let path of left) console.log(`unchecked ${path}`)
  if (found.length) {
    console.log(found.map((d) => format(d)).join('\n'))
    Deno.exitCode = 1
  }
  // Out of time, the compiler is still at work: its caller ends it.
  if (left.length) Deno.exit()
}
