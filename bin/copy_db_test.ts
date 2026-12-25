import { assert, assertEquals, assertMatch } from '@std/assert'
import { test } from '@yaks/testing'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

let script = fileURLToPath(new URL('./copy-db', import.meta.url))
let GiB = 1024 * 1024

let fixture = async () => {
  let root = await Deno.makeTempDir({ prefix: 'yak-copy-' })
  let tools = `${root}/bin`
  await Deno.mkdir(tools)
  await Deno.mkdir(`${root}/out`)
  await Deno.writeTextFile(
    `${tools}/df`,
    '#!/bin/sh\necho header\necho "fixture 0 0 $FIXTURE_FREE 50% /"\n',
    { mode: 0o700 },
  )
  // A test has no systemd user manager. Still run the command it would cap.
  await Deno.writeTextFile(
    `${tools}/systemd-run`,
    '#!/bin/sh\nwhile :; do case $1 in -p) shift 2 ;; --*) shift ;; *) break ;; esac; done\nexec "$@"\n',
    { mode: 0o700 },
  )
  let live = new DatabaseSync(`${root}/live.db`)
  live.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA wal_autocheckpoint=0;
    CREATE TABLE entity (body);
    INSERT INTO entity VALUES (randomblob(3000000));
    PRAGMA wal_checkpoint(TRUNCATE);
    INSERT INTO entity VALUES ('from WAL');
  `)
  let to = `${root}/out/copy.db`
  return {
    to,
    root,
    live,
    // `blocks` caps each file the copy may write, in KiB: a disk that fills.
    run: async (
      free: number,
      blocks = 'unlimited',
      env: Record<string, string> = {},
      args = [to, `${root}/live.db`],
    ) => {
      let out = await new Deno.Command('bash', {
        args: [
          '-c',
          `trap '' XFSZ; ulimit -f ${blocks}; exec "$@"`,
          'bash',
          script,
          ...args,
        ],
        env: {
          PATH: `${tools}:${Deno.env.get('PATH')}`,
          FIXTURE_FREE: String(free),
          YAK_COPIES: `${root}/none`,
          ...env,
        },
      }).output()
      return { ok: out.success, err: new TextDecoder().decode(out.stderr) }
    },
    files: async () =>
      (await Array.fromAsync(Deno.readDir(`${root}/out`))).map((e) => e.name)
        .sort(),
    close: async () => {
      live.close()
      await Deno.remove(root, { recursive: true })
    },
  }
}

let supported = Deno.build.os == 'linux' && (await new Deno.Command('bash', {
  args: ['-c', 'command -v sqlite3'],
}).output()).success

test('a copy holds what the WAL holds and replaces an older one', async () => {
  let f = await fixture()
  try {
    await Deno.writeTextFile(f.to, 'an older copy')
    await Deno.writeTextFile(`${f.to}-wal`, 'its log')
    let out = await f.run(6 * GiB)
    assert(out.ok, out.err)
    assertEquals(await f.files(), ['copy.db'])
    let copy = new DatabaseSync(f.to, { readOnly: true })
    let row = copy.prepare('select body from entity where rowid = 2').get()
    copy.close()
    assertEquals(row?.body, 'from WAL')
  } finally {
    await f.close()
  }
}, { skip: !supported })

test('a copy that would crowd its disk never starts', async () => {
  let f = await fixture()
  try {
    await Deno.writeTextFile(f.to, 'an older copy')
    let out = await f.run(5 * GiB + 1024)
    assert(!out.ok)
    assertMatch(out.err, /5121 MiB free.*a disk with room/)
    assertEquals(await f.files(), ['copy.db'])
    assertEquals(await Deno.readTextFile(f.to), 'an older copy')
  } finally {
    await f.close()
  }
}, { skip: !supported })

test('a copy that fails gives its space back', async () => {
  let f = await fixture()
  try {
    let out = await f.run(6 * GiB, '1000')
    assert(!out.ok)
    assertMatch(out.err, /disk/)
    assertEquals(await f.files(), [])
  } finally {
    await f.close()
  }
}, { skip: !supported })

test(
  'copies share a baseline on their own disk, and go with their links',
  async () => {
    let f = await fixture()
    try {
      let copies = `${f.root}/copies`
      await Deno.mkdir(copies)
      await Deno.mkdir(`${f.root}/data`)
      await Deno.symlink(`${f.root}/live.db`, `${f.root}/data/yak.db`)
      let env = { YAK_COPIES: copies, YAK_DATA: `${f.root}/data` }
      let copy = async (...args: string[]) => {
        let out = await f.run(6 * GiB, 'unlimited', env, args)
        assert(out.ok, out.err)
      }
      let rows = (path: string) => {
        // Deno's node:sqlite opens no database through a link.
        let db = new DatabaseSync(Deno.realPathSync(path), { readOnly: true })
        let n = db.prepare('select count(*) n from entity').get()!.n
        db.close()
        return n
      }
      let homes = async () =>
        (await Array.fromAsync(Deno.readDir(copies)))
          .filter((e) => e.isDirectory).length
      let first = `${f.root}/out/first.db`, second = `${f.root}/out/second.db`
      await copy(first)
      assertEquals(rows(first), 2)
      assert(
        (await Deno.realPath(first)).startsWith(await Deno.realPath(copies)),
      )
      f.live.exec("INSERT INTO entity VALUES ('later')")
      await copy(second)
      assertEquals(rows(second), 2)
      assertEquals(await homes(), 2)
      await Deno.remove(first)
      await copy('--fresh', second)
      assertEquals(rows(second), 3)
      assertEquals(await homes(), 1)
    } finally {
      await f.close()
    }
  },
  { skip: !supported },
)
