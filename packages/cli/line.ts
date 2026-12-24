// The first thing the checkout's `yak` runs (bin/install): the command line,
// handed whole to the `yak serve` already running over the graph its config
// names (./routes.ts), which holds the CLI and that graph loaded. Starting the
// CLI itself, its launcher and its modules, costs several times what a read
// does.
//
// Where no server is listening, a read is handed to the heap snapshot kept for
// its config (./freeze.ts), which starts with the CLI already loaded.
//
// It imports nothing and is run with no config, because either would cost more
// than the request. So the two names it shares with the server (the header a
// request names its graph file in, the port a config leaves out) are written
// here as well as in @yaks/api/address, and line_test.ts asks the real route.
//
// Whatever it cannot have answered it leaves: it exits with LEFT, having run
// nothing, and the shim starts the CLI as it always did (./yak.ts). No server
// need be running. A line is sent only once the server says it is reading
// (`Expect: 100-continue`), so a connection lost before that ran nothing and
// is left too; one lost after is an error, never a second run. A server that
// does not start reading within WAIT is left as well: a hung one must not hold
// the commands that restart it.

/** The exit code that says nothing ran here: the shim runs the CLI. */
export let LEFT = 75

/** How long a server has to start reading a line, in milliseconds. */
export let WAIT = 500

/** The path a server answers a command line at. */
export let PATH = '/command'

/** A command line, and what the CLI reads of the process it was typed in. */
export type Line = {
  argv: string[]
  cwd: string
  /** the process that ran `yak`, whose session it may speak for */
  parent?: number
  /** how wide the terminal it prints to is, when it prints to one */
  columns?: number
  /** how long ago it started, in the caller's monotonic clock */
  ms: number
  /** Its monotonic start timestamp, as `performance.timeOrigin + ms`. */
  started?: number
  env: Record<string, string>
}

/** What a line printed, in order, by file descriptor, and its exit code. */
export type Said = { code: number; said: [fd: 1 | 2, text: string][] }

/** The part of a TCP connection this reads and writes. */
export type Wire = {
  read: (into: Uint8Array) => Promise<number | null>
  write: (bytes: Uint8Array) => Promise<number>
}

// The variables the CLI reads to place a line and say who it speaks for.
let NAMES = [
  'HOME',
  'XDG_CONFIG_HOME',
  'YAK_CONFIG',
  'YAKS_HOME',
  'YAKS_HOST',
  'YAKS_TIMING',
  'YAK_AS',
  'CLAUDE_CONFIG_DIR',
  'CLAUDE_CODE_SESSION_ID',
  'AI_AGENT',
  'TASKS_SESSION',
  'CODEX_THREAD_ID',
]

type Env = (name: string) => string | undefined

/// configOf(['task', 'list', '--config=/a.json'], () => undefined) -> '/a.json'
/// configOf(['--config', '/a.json'], () => undefined) -> '/a.json'
/// configOf(['task'], (n) => n == 'HOME' ? '/h' : undefined) -> '/h/.yak/yak.json'
/** The config a line names, else the one its environment does. */
export let configOf = (argv: string[], env: Env): string | undefined => {
  let at = argv.indexOf('--config')
  return (at >= 0 ? argv[at + 1] : undefined) ??
    argv.find((a) => a.startsWith('--config='))?.slice(9) ??
    env('YAK_CONFIG') ?? (env('HOME') && `${env('HOME')}/.yak/yak.json`)
}

/** Where the server for a config listens, and the graph file it serves. */
export let placed = (
  config: { db?: string; port?: number; hostname?: string },
  path: string,
): { hostname: string; port: number; db: string } | undefined => {
  let { db, port = 8787, hostname = '127.0.0.1' } = config
  if (!db || db == ':memory:') return
  return {
    hostname: ['0.0.0.0', '::', '[::]'].includes(hostname)
      ? '127.0.0.1'
      : hostname,
    port,
    db: new URL(db, `file://${path}`).pathname,
  }
}

/// unchunked('3\r\nabc\r\n2\r\nde\r\n0\r\n\r\n') -> 'abcde'
/** A chunked body, joined. It takes and gives one character per byte. */
export let unchunked = (body: string): string => {
  let out = ''
  for (let at = 0;;) {
    let end = body.indexOf('\r\n', at)
    let size = parseInt(body.slice(at, end), 16)
    if (end < 0 || Number.isNaN(size)) throw new Error('the answer was cut off')
    if (!size) return out
    let chunk = body.slice(end + 2, end + 2 + size)
    if (chunk.length < size) throw new Error('the answer was cut off')
    out += chunk
    at = end + 2 + size + 2
  }
}

let bytesOf = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0))

let send = async (wire: Wire, bytes: Uint8Array) => {
  while (bytes.length) bytes = bytes.subarray(await wire.write(bytes))
}

/** Ask the server at the end of `wire` to run a line over the graph file `db`.
 * Undefined where it ran nothing. */
export let ask = async (
  wire: Wire,
  db: string,
  line: Line,
  wait = WAIT,
): Promise<Said | undefined> => {
  let body = new TextEncoder().encode(JSON.stringify(line))
  let buffer = new Uint8Array(65536)
  let got = ''
  let more = async () => {
    let n = await wire.read(buffer)
    // One character per byte, so lengths in a reply count bytes.
    if (n) {
      let bytes = buffer.subarray(0, n)
      for (let i = 0; i < n; i += 8192) {
        got += String.fromCharCode(...bytes.subarray(i, i + 8192))
      }
    }
    return n != null
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  let late = new Promise<false>((done) =>
    timer = setTimeout(() => done(false), wait)
  )
  try {
    await send(
      wire,
      new TextEncoder().encode(
        [
          `POST ${PATH} HTTP/1.1`,
          'host: localhost',
          'connection: close',
          'expect: 100-continue',
          'content-type: application/json',
          `content-length: ${body.length}`,
          `x-yak-db: ${encodeURI(db) == db ? db : ''}`,
          '\r\n',
        ].join('\r\n'),
      ),
    )
    while (!got.includes('\r\n\r\n')) {
      if (!await Promise.race([more(), late])) return
    }
  } catch {
    return
  } finally {
    clearTimeout(timer)
  }
  if (!got.startsWith('HTTP/1.1 100')) return
  got = got.slice(got.indexOf('\r\n\r\n') + 4)
  await send(wire, body)
  while (await more());
  let end = got.indexOf('\r\n\r\n')
  if (end < 0) throw new Error('the server closed before it answered')
  let head = got.slice(0, end).toLowerCase()
  let status = Number(head.split(' ')[1])
  // 503 is a read a stopping server let go of; any other failure of the
  // server's may have come after the command ran.
  if (status >= 500 && status != 503) {
    throw new Error(`the server answered ${status}`)
  }
  if (status != 200) return
  let rest = got.slice(end + 4)
  let length = /\r\ncontent-length: (\d+)/.exec(head)
  if (length && rest.length < Number(length[1])) {
    throw new Error('the answer was cut off')
  }
  let said = /\r\ntransfer-encoding: chunked/.test(head)
    ? unchunked(rest)
    : rest
  return JSON.parse(new TextDecoder().decode(bytesOf(said)))
}

/** What is kept of the snapshot a config's reads start from (./freeze.ts):
 * the commit it was built at, the commands it answers, and the snapshot, or
 * none where that commit's could not be built. */
export type Frozen = { commit: string; commands: string[]; blob?: string }

/** Where the snapshot of the checkout at `root` for a config is kept, less its
 * extension: a config that says something else has another. */
export let frozenAt = async (
  root: string,
  path: string,
  text: string,
  env: Env,
): Promise<string> => {
  let cache = env('XDG_CACHE_HOME') ?? `${env('HOME')}/.cache`
  let sum = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify([root, path, text])),
  )
  let name = Array.from(
    new Uint8Array(sum),
    (b) => b.toString(16).padStart(2, '0'),
  ).join('')
  return `${cache}/yak/frozen/${name}`
}

/// covers(['graph show'], ['--json', 'graph', 'show', 'T-1']) -> true
/// covers(['graph show'], ['graph', 'apply']) -> false
/** Whether a line may be one of these commands. One that only looks like it is
 * left by the snapshot, so a wrong yes costs time alone. */
export let covers = (commands: string[], argv: string[]): boolean =>
  commands.some((c) => ` ${argv.join(' ')} `.includes(` ${c} `))

/// unedited('# branch.oid abc\n# branch.head main\n') -> 'abc'
/// unedited('# branch.oid abc\n1 .M N... a.ts\n') -> undefined
/** The commit a checkout holds, by `git status --porcelain=v2 --branch`, where
 * no tracked file differs from it. */
export let unedited = (status: string): string | undefined =>
  /^[12u] /m.test(status)
    ? undefined
    : /^# branch\.oid (\S+)/m.exec(status)?.[1]

// Run a line in the snapshot kept for its config. The snapshot starts while
// git says whether the checkout still holds the commit it was built at, and is
// given the line only then, so a stale one runs nothing.
let thaw = async (
  line: Line,
  path: string,
  text: string,
  env: Env,
): Promise<Said | undefined> => {
  if (!import.meta.url.startsWith('file:')) return
  let root = decodeURIComponent(new URL('../..', import.meta.url).pathname)
    .replace(/\/$/, '')
  let kept: Frozen = JSON.parse(
    Deno.readTextFileSync(`${await frozenAt(root, path, text, env)}.json`),
  )
  if (!kept.blob || !covers(kept.commands, line.argv)) return
  let status = new Deno.Command('git', {
    args: [
      '--no-optional-locks',
      '-C',
      root,
      'status',
      '--porcelain=v2',
      '--branch',
      '--untracked-files=no',
    ],
    // Git run from a hook inherits the caller's repository.
    clearEnv: true,
    env: Object.fromEntries(
      Object.entries(Deno.env.toObject()).filter(([k]) =>
        !k.startsWith('GIT_')
      ),
    ),
    stdout: 'piped',
    stderr: 'null',
  }).output()
  let child = new Deno.Command('node', {
    args: ['--snapshot-blob', kept.blob, 'yak'],
    env: { NODE_OPTIONS: '' },
    stdin: 'piped',
    stdout: 'piped',
    stderr: 'null',
  }).spawn()
  let answer = child.output()
  let to = child.stdin.getWriter()
  let { stdout } = await status
  if (unedited(new TextDecoder().decode(stdout)) == kept.commit) {
    await to.write(new TextEncoder().encode(JSON.stringify(line)))
  }
  await to.close()
  let { code, stdout: said } = await answer
  return code ? undefined : JSON.parse(new TextDecoder().decode(said))
}

let print = (fd: 1 | 2, text: string) => {
  let bytes = new TextEncoder().encode(text + '\n')
  let to = fd == 1 ? Deno.stdout : Deno.stderr
  try {
    while (bytes.length) bytes = bytes.subarray(to.writeSync(bytes))
  } catch (error) {
    // Whoever was reading has read enough (`yak task list | head`).
    if (!(error instanceof Deno.errors.BrokenPipe)) throw error
  }
}

let run = async (argv: string[]): Promise<number> => {
  let env = (name: string) => Deno.env.get(name) || undefined
  // A line about another moment or branch of the graph opens it itself.
  if (env('YAK_AT') || env('YAK_BRANCH')) return LEFT
  let wire: Deno.TcpConn
  let at: ReturnType<typeof placed>
  let line: Line
  let path: string
  let text: string
  try {
    let cwd = Deno.cwd()
    let named = configOf(argv, env)
    if (!named) return LEFT
    path = new URL(named, `file://${cwd}/`).pathname
    text = Deno.readTextFileSync(path)
    at = placed(JSON.parse(text), path)
    if (!at) return LEFT
    let ms = performance.now()
    line = {
      argv,
      cwd,
      parent: Number(env('YAK_PARENT')) || undefined,
      columns: Deno.stdout.isTerminal() && !env('NO_COLOR')
        ? Deno.consoleSize().columns || 80
        : undefined,
      ms,
      started: performance.timeOrigin + ms,
      env: Object.fromEntries(
        NAMES.flatMap((name) => env(name) ? [[name, env(name)!]] : []),
      ),
    }
  } catch {
    return LEFT
  }
  try {
    wire = await Deno.connect(at)
  } catch {
    // Nothing serves this graph, so a read opens it in the snapshot kept for
    // it, where there is one. Whatever goes wrong there, the CLI answers.
    let answer = await thaw(line, path, text, env).catch(() => undefined)
    if (!answer) return LEFT
    for (let [fd, text] of answer.said) print(fd, text)
    return answer.code
  }
  try {
    let answer = await ask(wire, at.db, line)
    if (!answer) return LEFT
    for (let [fd, text] of answer.said) print(fd, text)
    return answer.code
  } catch (error) {
    print(2, `yak: ${(error as Error).message}; the command may have run`)
    return 1
  }
}

if (import.meta.main) Deno.exit(await run(Deno.args))
