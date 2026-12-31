// Scripts on a computer: each runs in a `deno` child of its own, denied every
// permission, so it reads no file, variable or address and starts nothing. A
// child and not a Worker of this process, because a Worker past its memory
// takes the whole process with it. The child reaches the host's tools through
// its own pipes, a line of JSON each way.
import { command } from '@yaks/process/command'
import { execPath } from '@yaks/process/system'
import { CallError } from '@yaks/tools/errors'
import { type Evaluate, LIMITS } from './mod.ts'

/** What an evaluator needs of the child it starts. */
export type Child = {
  started: Promise<void>
  stdin: WritableStream<Uint8Array>
  stdout: ReadableStream<Uint8Array>
  kill: () => void
}

/** The runtime's `cloudflare:workers` for a script run outside it: its
 * entrypoint class, and the `scheduler` its deadline waits on. */
export let entrypoint = (name: string, fields = ''): string =>
  `class ${name} { ${fields} }
const scheduler = {wait: (ms, {signal}) => new Promise((resolve, reject) => {
  let id = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => {clearTimeout(id); reject(signal.reason)}, {once: true});
})};`

let url = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`

// A script's /tmp is its own memory, as a child may touch no disk.
let DISK = "import * as tmp from 'node:fs/promises';"
let held = `let kept = new Map();
let found = (path) => {
  if (!kept.has(path)) throw new Error('ENOENT: ' + path);
  return kept.get(path);
};
const tmp = {
  async readFile(path, options) {
    let data = Buffer.from(found(path));
    let encoding = typeof options === 'string' ? options : options?.encoding;
    return encoding == null ? data : data.toString(encoding);
  },
  async writeFile(path, data) { kept.set(path, Buffer.from(data)); },
  async readdir(path) {
    let at = path.replace(/[/]*$/, '/');
    return [...new Set([...kept.keys()].filter((p) => p.startsWith(at))
      .map((p) => p.slice(at.length).split('/')[0]))].sort();
  },
  async unlink(path) { found(path); kept.delete(path); },
  async mkdir() {},
};`

/** The child's whole program, sent as its source: it reads the script from the
 * first line, runs it, and writes each call it makes and then its answer. It
 * names nothing outside itself. */
export let main = async (
  input: ReadableStream<Uint8Array>,
  output: WritableStream<Uint8Array>,
): Promise<void> => {
  let out = output.getWriter()
  let say = (said: unknown) =>
    out.write(new TextEncoder().encode(JSON.stringify(said) + '\n'))
  let waiting = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >()
  let asked = 0
  let ask = (op: string) => (...args: unknown[]) =>
    new Promise((resolve, reject) => {
      waiting.set(++asked, { resolve, reject })
      say({ id: asked, op, args }).catch(reject)
    })
  let begin = async (code: string) => {
    let { default: Entry } = await import(code)
    let bridge = {
      call: ask('call'),
      read: ask('read'),
      until: ask('until'),
      file: ask('file'),
      mount: ask('mount'),
    }
    await say({ done: await new Entry().run(bridge) })
  }
  let text = new TextDecoder()
  let held = ''
  for await (let chunk of input) {
    held += text.decode(chunk, { stream: true })
    let lines = held.split('\n')
    held = lines.pop()!
    for (let line of lines) {
      let said = JSON.parse(line)
      if (said.code) {
        begin(said.code).catch((e) => say({ failed: String(e?.message ?? e) }))
        continue
      }
      let of = waiting.get(said.id)
      waiting.delete(said.id)
      if (said.error == null) of?.resolve(said.value)
      else of?.reject(new Error(said.error))
    }
  }
}

// The child's own console would write among its lines of JSON.
// An app's tests put their own `Deno` in place of the runtime's.
let program =
  `for (let k of ['log', 'info', 'debug']) console[k] = console.error;
let { stdin, stdout } = Deno;
Object.defineProperty(globalThis, 'Deno', { value: undefined, writable: true, configurable: true });
await (${main})(stdin.readable, stdout.writable);`

// Each permission is denied by name. Node's child_process in Deno, which
// @yaks/process starts a child through, adds `-A` to a `deno` started with no
// permission flag, so one left without any would be granted them all.
let DENIED = ['read', 'write', 'net', 'env', 'run', 'sys', 'ffi', 'import']
  .map((name) => `--deny-${name}`)

// The modules that import others: the rest hold a caller's own code, whose
// text is left as it stands.
let LINKING = ['script.js', 'browser.js', 'worker.js', 'app.js']

/** A module's source with each module it imports written in as a data URL. */
let linked = (modules: Record<string, string>, name: string): string => {
  let text = modules[name]
  if (name == 'files.js') return text.replace(DISK, () => held)
  if (!LINKING.includes(name)) return text
  return text
    .replace(
      "import { WorkerEntrypoint } from 'cloudflare:workers';",
      () => entrypoint('WorkerEntrypoint'),
    )
    .replace(
      /(['"])\.\/([\w-]+\.js)\1/g,
      (as, _, to) =>
        to in modules && to != name
          ? JSON.stringify(url(linked(modules, to)))
          : as,
    )
}

let launch = (): Child => {
  let child = command(execPath(), {
    args: [
      'run',
      '--quiet',
      '--no-prompt',
      '--no-config',
      '--no-lock',
      '--no-remote',
      '--no-npm',
      ...DENIED,
      `--v8-flags=--max-old-space-size=${LIMITS.memoryMiB}`,
      url(program),
    ],
    cwd: '/',
    clearEnv: true,
    env: { NO_COLOR: '1', DENO_NO_UPDATE_CHECK: '1', DENO_DIR: '/dev/null' },
    stdin: 'piped',
    stdout: 'piped',
    stderr: 'null',
  }).spawn()
  child.status.catch(() => {})
  return {
    started: child.started,
    stdin: child.stdin,
    stdout: child.stdout,
    kill: () => child.kill('SIGKILL'),
  }
}

let lines = async function* (stream: ReadableStream<Uint8Array>) {
  let text = new TextDecoder()
  let held: string[] = []
  for await (let chunk of stream) {
    let parts = text.decode(chunk, { stream: true }).split('\n')
    while (parts.length > 1) {
      yield held.join('') + parts.shift()
      held = []
    }
    held.push(parts[0])
  }
}

// What a child asks of the bridge, one line of JSON each.
type Asked =
  & { id: number }
  & (
    | { op: 'call'; args: [set: string, name: string, args: string] }
    | { op: 'until'; args: [] }
    | { op: 'read'; args: [id: string] }
    | { op: 'file'; args: [app: string, args: string] }
    | { op: 'mount'; args: [app: string, paths: string[]] }
  )

/** An evaluator that runs each script in a child `start` begins (a `deno` with
 * no permissions by default), killed when the script answers or is withdrawn. */
export let evaluator = (start: () => Child = launch): Evaluate =>
async (
  modules,
  bridge,
  signal,
) => {
  signal.throwIfAborted()
  let child = start()
  signal.addEventListener('abort', child.kill, { once: true })
  let input = child.stdin.getWriter()
  // A child killed meanwhile hears no answer.
  let tell = (said: unknown) =>
    input.write(new TextEncoder().encode(JSON.stringify(said) + '\n'))
      .catch(() => {})
  let answer = async (asked: Asked) => {
    let { id } = asked
    try {
      if (asked.op == 'until' && !bridge.until) return
      let value = asked.op == 'until'
        ? await bridge.until!()
        : asked.op == 'read'
        ? await bridge.read(...asked.args)
        : asked.op == 'file'
        ? await bridge.file!(...asked.args)
        : asked.op == 'mount'
        ? await bridge.mount!(...asked.args)
        : await bridge.call(...asked.args)
      await tell({ id, value: value ?? null })
    } catch (e) {
      await tell({ id, error: e instanceof Error ? e.message : String(e) })
    }
  }
  try {
    await child.started
    let code = linked(modules, 'script.js')
    await tell({ code: url(code) })
    for await (let line of lines(child.stdout)) {
      let said = JSON.parse(line)
      if ('done' in said) return said.done
      if ('failed' in said) throw new CallError('script', said.failed)
      void answer(said)
    }
    signal.throwIfAborted()
    throw new CallError(
      'script',
      `the script ended before it answered, as one does past its ${LIMITS.memoryMiB} MiB ` +
        'of memory: read less at once. Calls it made may have completed',
    )
  } finally {
    signal.removeEventListener('abort', child.kill)
    child.kill()
  }
}
