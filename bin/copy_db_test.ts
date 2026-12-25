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
  // Names the filesystem, and logs each `cp`: the clone's own command.
  await Deno.writeTextFile(
    `${tools}/stat`,
    '#!/bin/sh\nif [ "$1" = -f ]; then echo "$FIXTURE_FS"; else echo 1; fi\n',
    { mode: 0o700 },
  )
  await Deno.writeTextFile(
    `${tools}/cp`,
    `#!/bin/sh\necho "$@" >> '${root}/cloned'\nPATH=\${PATH#*:} exec cp "$@"\n`,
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
    live,
    cloned: () => Deno.stat(`${root}/cloned`).then(() => true, () => false),
    // `blocks` caps each file the copy may write, in KiB: a disk that fills.
    run: async (free: number, blocks = 'unlimited', fs = 'ext4') => {
      let out = await new Deno.Command('bash', {
        args: [
          '-c',
          `trap '' XFSZ; ulimit -f ${blocks}; exec "$@"`,
          'bash',
          script,
          to,
          `${root}/live.db`,
        ],
        env: {
          PATH: `${tools}:${Deno.env.get('PATH')}`,
          FIXTURE_FREE: String(free),
          FIXTURE_FS: fs,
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

test('a closed database is cloned within its ZFS dataset', async () => {
  let f = await fixture()
  try {
    f.live.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    let out = await f.run(6 * GiB, 'unlimited', 'zfs')
    assert(out.ok, out.err)
    assert(await f.cloned())
    assertEquals(await f.files(), ['copy.db'])
    let copy = new DatabaseSync(f.to, { readOnly: true })
    let row = copy.prepare('select body from entity where rowid = 2').get()
    copy.close()
    assertEquals(row?.body, 'from WAL')
  } finally {
    await f.close()
  }
}, { skip: !supported })

test('a database with a WAL is never cloned', async () => {
  let f = await fixture()
  try {
    let out = await f.run(6 * GiB, 'unlimited', 'zfs')
    assert(out.ok, out.err)
    assert(!await f.cloned())
    let copy = new DatabaseSync(f.to, { readOnly: true })
    let row = copy.prepare('select body from entity where rowid = 2').get()
    copy.close()
    assertEquals(row?.body, 'from WAL')
  } finally {
    await f.close()
  }
}, { skip: !supported })

test('a clone that fails gives its space back', async () => {
  let f = await fixture()
  try {
    f.live.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    let out = await f.run(6 * GiB, '1000', 'zfs')
    assert(!out.ok)
    assert(await f.cloned())
    assertEquals(await f.files(), [])
  } finally {
    await f.close()
  }
}, { skip: !supported })
