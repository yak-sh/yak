// The SQLite the repository's tests run on, wherever they run: one version,
// built one way. A machine's own library is whatever its package manager last
// installed (the box's Homebrew had 3.53.3, the gate's runner Ubuntu's 3.46.1
// with other options), and a query's plan, and the VM steps a cost test
// counts, are that library's: a bound that held where an agent landed failed
// on main's gate (T-132932). So the source and its options are pinned here,
// and `library()` builds it once into the user's cache, where every checkout
// on the machine finds it. bin/test.ts hands it to every test runtime by
// `DENO_SQLITE_PATH`, which @yaks/sqlite honors (packages/sqlite/sqlitepath.ts).
//
// The version is the published release nearest workerd's, the SQLite under
// every Durable Object on yaks.app, so the stand-in
// (packages/durable-object/testing.ts) refuses what production refuses.
// Workerd 2026-12-27 runs 3.56.0, which has no published tarball. Move this as
// workerd moves: 3.54.1 alone refused a common table expression named past 100
// cursors, and staying on it kept a rewrite that took most of a draft read's
// CPU after production had stopped needing it (T-12722).
//
// The options are Homebrew's, with what SQLite's own configure adds to them.
// On Linux that includes fdatasync, which syncs a file's data and the size it
// needs, where fsync also forces ext4's journal to commit for a changed mtime:
// that commit waits for every other process's ordered writes, and with a copy
// of the graph held at its disk cap (bin/limits) a server's checkpoint waited
// 10 s on it, off its CPU (T-133091).
// The library is linked -Bsymbolic. Homebrew's Deno links the machine's
// libsqlite3 (`ldd $(which deno)`), so that library's API is in the process
// before ours loads, and a second library linked without -Bsymbolic binds its
// calls to its own functions to the first one's: one built that way crashes in
// sqlite3MallocInit on its first call.
//
// The sqlite3 shell is built from the same source and options, plus what
// SQLite's own shell build adds that the box needs: sqlite_dbpage, the pages
// bin/backup streams a database from. Homebrew's shell is whatever its formula
// last chose: 3.55.0 links its shared library, built without sqlite_dbpage,
// and every night's backup failed from the day it was installed (T-7710).
//
//   deno run -A bin/sqlite.ts          # builds the library when absent, says its path
//   deno run -A bin/sqlite.ts shell    # the same for the sqlite3 shell

export let VERSION = '3.55.0'

// The tarball, from sqlite.org or a mirror of it: sqlite.org refuses
// connections from Google Cloud, where the gate's runner is. The digest pins
// the bytes, so whichever answers first gives the same source.
let TARBALL = 'sqlite-autoconf-3550000.tar.gz'
let SOURCES = [
  `https://www.sqlite.org/2026/${TARBALL}`,
  `https://distfiles.macports.org/sqlite3/${TARBALL}`,
]
let SHA256 = '1d9c4569215c99f8e8e1c4a8aa405a89105de45bb1ce010a6bfba9dfa74049e8'

export let OPTIONS = [
  'API_ARMOR',
  'COLUMN_METADATA',
  'DBSTAT_VTAB',
  'FTS3',
  'FTS3_PARENTHESIS',
  'FTS5',
  'GEOPOLY',
  'MATH_FUNCTIONS',
  'MEMORY_MANAGEMENT',
  'PERCENTILE',
  'PREUPDATE_HOOK',
  'RTREE',
  'SESSION',
  'STAT4',
  'UNLOCK_NOTIFY',
].map((o) => `-DSQLITE_ENABLE_${o}`).concat(
  '-DSQLITE_MAX_VARIABLE_NUMBER=250000',
  '-DSQLITE_USE_URI=1',
  '-DSQLITE_THREADSAFE=1',
  ...Deno.build.os == 'linux' ? ['-DHAVE_FDATASYNC=1'] : [],
)

export let SHELL = ['-DSQLITE_ENABLE_DBPAGE_VTAB']

let mac = Deno.build.os == 'darwin'
let LINK = mac ? ['-dynamiclib'] : ['-shared', '-Wl,-Bsymbolic']

// Each build: the file it makes, the members of the tarball it compiles, the
// compiler's arguments, and what names its place, which for the library
// stays what it was before the shell was built here.
type Build = { file: string; members: string[]; cc: string[]; how: string[] }
let LIBRARY: Build = {
  file: mac ? 'libsqlite3.dylib' : 'libsqlite3.so',
  members: ['sqlite3.c'],
  cc: ['-fPIC', ...LINK, 'sqlite3.c', ...OPTIONS, '-lm'],
  how: [...OPTIONS, ...LINK],
}
let SHELL_BUILD: Build = {
  file: 'sqlite3',
  members: ['sqlite3.c', 'sqlite3.h', 'shell.c'],
  cc: ['shell.c', 'sqlite3.c', ...OPTIONS, ...SHELL, '-lm', '-lpthread'],
  how: ['shell', ...OPTIONS, ...SHELL],
}

let hex = async (bytes: Uint8Array<ArrayBuffer>) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    (b) => b.toString(16).padStart(2, '0'),
  ).join('')

/** Where a build lives: its version and a digest of how it is built, so
 * a change to either is a build of its own. */
let place = async (
  build: Build,
  cache = Deno.env.get('XDG_CACHE_HOME') ?? `${Deno.env.get('HOME')}/.cache`,
) => {
  let how = new TextEncoder().encode([SHA256, ...build.how].join(' '))
  // A sandbox without network is lent the host's builds, read-only.
  let builds = Deno.env.get('YAK_SQLITE_BUILDS') ?? `${cache}/yak/sqlite`
  return `${builds}/${VERSION}-${(await hex(how)).slice(0, 12)}`
}

let run = async (cmd: string, args: string[], cwd: string) => {
  let out = await new Deno.Command(cmd, { args, cwd, stderr: 'piped' })
    .output()
  if (!out.success) {
    throw new Error(
      `${cmd} ${args[0]} failed building SQLite ${VERSION}: ${
        new TextDecoder().decode(out.stderr).trim()
      }`,
    )
  }
}

/** Compile with the machine's C compiler, or, where there is none, as in an
 * Operator's sandbox, with Zig's. Zig compiles for the very CPU it runs on
 * unless told otherwise, and a sandbox's files may wake on another. */
export let compile = async (
  args: string[],
  cwd: string,
  start = run,
): Promise<void> => {
  try {
    await start('cc', args, cwd)
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error
    try {
      await start('zig', ['cc', '-mcpu=baseline', ...args], cwd)
    } catch (failure) {
      if (!(failure instanceof Deno.errors.NotFound)) throw failure
      throw new Error(
        `building SQLite ${VERSION} needs a C compiler, and neither cc nor ` +
          'zig is on PATH',
        { cause: error },
      )
    }
  }
}

// The pinned tarball from the first source that gives it, each given 20 s.
let source = async () => {
  let failed = []
  for (let url of SOURCES) {
    try {
      let got = await fetch(url, { signal: AbortSignal.timeout(20_000) })
      if (!got.ok) throw new Error(`${got.status}`)
      let bytes = new Uint8Array(await got.arrayBuffer())
      if (await hex(bytes) == SHA256) return bytes
      throw new Error('not the source pinned (sha256 differs)')
    } catch (e) {
      failed.push(`${url}: ${(e as Error).message}`)
    }
  }
  throw new Error(`no source gave SQLite ${VERSION}:\n${failed.join('\n')}`)
}

// Fetch, check, unpack the members it compiles, compile, and put the file in
// place by a rename, so a run that builds beside another finds it whole.
let make = async (build: Build, dir: string) => {
  let work = `${dir}.${Deno.pid}`
  await Deno.mkdir(work, { recursive: true })
  try {
    await Deno.writeFile(`${work}/source.tar.gz`, await source())
    let top = TARBALL.replace('.tar.gz', '')
    await run(
      'tar',
      [
        '-xzf',
        'source.tar.gz',
        '--strip-components=1',
        ...build.members.map((m) => `${top}/${m}`),
      ],
      work,
    )
    await compile(['-O2', '-o', build.file, ...build.cc], work)
    await Deno.mkdir(dir, { recursive: true })
    await Deno.rename(`${work}/${build.file}`, `${dir}/${build.file}`)
  } finally {
    await Deno.remove(work, { recursive: true }).catch(() => {})
  }
}

// A build's path, made first when this machine has none.
let built = async (build: Build, cache?: string): Promise<string> => {
  let dir = await place(build, cache)
  let path = `${dir}/${build.file}`
  if (await Deno.stat(path).then(() => false, () => true)) {
    console.error(
      `building SQLite ${VERSION}'s ${build.file} once, into ${dir}: about a minute`,
    )
    await make(build, dir)
  }
  return path
}

/** The pinned library's path, built first when this machine has none. */
export let library = (cache?: string): Promise<string> => built(LIBRARY, cache)

/** The pinned sqlite3 shell's path, built first when this machine has none. */
export let shell = (cache?: string): Promise<string> =>
  built(SHELL_BUILD, cache)

if (import.meta.main) {
  console.log(await (Deno.args[0] == 'shell' ? shell() : library()))
}
