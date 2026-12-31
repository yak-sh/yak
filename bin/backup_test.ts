import { assert, assertEquals, assertMatch, assertRejects } from '@std/assert'
import { test } from '@yaks/testing'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

let script = fileURLToPath(new URL('./backup', import.meta.url))
let text = (bytes: Uint8Array) => new TextDecoder().decode(bytes).trim()
test(
  'backup failure reports bounded progress without arbitrary stdout',
  async () => {
    let root = await Deno.makeTempDir({ prefix: 'yak-backup-report-' })
    try {
      await Deno.writeTextFile(
        `${root}/yak.json`,
        JSON.stringify({ tracker: { spool: 'spool' } }),
      )
      // Stand in for the bounded invocation: it reports several completed
      // steps, starts one more, then exits with timeout's status and no stderr.
      await Deno.writeTextFile(
        `${root}/timeout`,
        `#!/bin/bash
printf 'backup: begin staging\\n'
for n in {1..12}; do printf 'backup: stage yak.db %ss\\n' "$n"; done
printf 'backup: snapshots in /private/backup-staging\\n'
printf 'backup: begin check yak.db\\n'
exit 124
`,
        { mode: 0o700 },
      )
      let out = await new Deno.Command(Deno.execPath(), {
        args: [
          'run',
          '-A',
          new URL('./backup-run.ts', import.meta.url).pathname,
        ],
        env: {
          PATH: `${root}:${Deno.env.get('PATH')}`,
          YAK_CONFIG: `${root}/yak.json`,
          YAK_DATA: root,
        },
      }).output()
      assertEquals(out.code, 124, text(out.stderr))
      assertMatch(text(out.stdout), /snapshots in \/private\/backup-staging/)
      let files = [...Deno.readDirSync(`${root}/spool`)]
      assertEquals(files.length, 1)
      let report = await Deno.readTextFile(`${root}/spool/${files[0].name}`)
      let [{ error: { tags } }] = JSON.parse(report)
      assertEquals(tags.exit_code, 124)
      assertEquals(tags.backup_progress.split('\n'), [
        ...Array.from({ length: 11 }, (_, i) => `stage yak.db ${i + 2}s`),
        'begin check yak.db',
      ])
      assert(!report.includes('/private/backup-staging'))
    } finally {
      await Deno.remove(root, { recursive: true })
    }
  },
  { skip: Deno.build.os == 'windows' },
)

let sqlite = async (db: string, sql: string) => {
  let out = await new Deno.Command('sqlite3', {
    args: [
      '-batch',
      '-bail',
      '-init',
      '/dev/null',
      '-noheader',
      '-list',
      db,
      sql,
    ],
  }).output()
  assert(out.success, text(out.stderr))
  return text(out.stdout)
}

let fixture = async () => {
  let root = await Deno.makeTempDir({ prefix: 'yak-backup-' })
  let data = `${root}/data`
  let stage = `${root}/stage`
  let remote = `${root}/remote`
  let restore = `${root}/restored`
  let tools = `${root}/bin`
  for (let dir of [stage, tools, `${data}/images`]) {
    await Deno.mkdir(dir, { recursive: true })
  }
  await Deno.writeTextFile(`${data}/images/ab12`, 'image bytes')
  await Deno.writeTextFile(
    `${tools}/df`,
    '#!/bin/bash\nprintf "Filesystem 1024-blocks Used Available Capacity Mounted on\\n"\n' +
      'printf "fixture 10000 1000 %s 50%% /\\n" "$FIXTURE_FREE"\n',
    { mode: 0o700 },
  )
  // A test has no systemd user manager. Still run the commands it would cap.
  await Deno.writeTextFile(
    `${tools}/systemd-run`,
    `#!/bin/bash
set -eu
while [[ $1 == --* || $1 == -p ]]; do
  if [[ $1 == -p ]]; then shift 2; else shift; fi
done
exec "$@"
`,
    { mode: 0o700 },
  )
  // More tables than SQLite joins selects in one statement (500).
  let tables = Array.from({ length: 501 }, (_, i) => `create table t${i}(n);`)
  await sqlite(
    `${data}/tracker.db`,
    `begin; create table reports(n); insert into reports values(42);
     ${tables.join('')} commit;`,
  )
  return {
    root,
    data,
    remote,
    restore,
    run: (args: string[], free: number, places: Record<string, string> = {
      YAK_BACKUP_SNAPSHOT_DIR: stage,
      YAK_BACKUP_TRASH_DIR: `${root}/failed`,
    }) =>
      new Deno.Command(script, {
        args,
        env: {
          PATH: `${tools}:${Deno.env.get('PATH')}`,
          FIXTURE_FREE: String(free),
          YAK_BACKUP_BOUND: '1',
          YAK_DATA: data,
          ...places,
          YAK_BACKUP_REMOTE: remote,
          YAK_BACKUP_RESERVE: '100',
        },
      }).output(),
    close: () => Deno.remove(root, { recursive: true }),
  }
}

let supported = Deno.build.os == 'linux' && (await new Deno.Command('bash', {
  args: [
    '-c',
    // `command -v a b` succeeds when any one is found: ask for each.
    'for c in sqlite3 zstd rclone awk flock; do command -v "$c" >/dev/null || exit 1; done',
  ],
}).output()).success

test(
  'low-space backup restores pages from both the database and its WAL',
  async () => {
    let f = await fixture()
    let path = `${f.data}/yak.db`
    let db = new DatabaseSync(path)
    try {
      db.exec(`
        PRAGMA page_size=4096;
        PRAGMA journal_mode=WAL;
        PRAGMA wal_autocheckpoint=0;
        CREATE TABLE entity (id INTEGER PRIMARY KEY, body BLOB);
        INSERT INTO entity VALUES (1, zeroblob(300000));
        PRAGMA wal_checkpoint(TRUNCATE);
        UPDATE entity SET body='from WAL' WHERE id=1;
        INSERT INTO entity VALUES (2, 'also from WAL');
        INSERT INTO entity VALUES (3, zeroblob(400000));
      `)
      assert((await Deno.stat(`${path}-wal`)).size > 0)
      assert((await Deno.stat(path)).size > 45 * 1024)
      let backup = await f.run([], 145)
      assert(backup.success, text(backup.stderr))
      assertMatch(text(backup.stdout), /streaming yak\.db with 45 KiB/)
      let restored = await f.run(['restore', f.restore], 145)
      assert(restored.success, text(restored.stderr))
      assertEquals(
        await sqlite(
          `${f.restore}/yak.db`,
          'select body from entity where id < 3 order by id;' +
            'select length(body) from entity where id = 3; pragma quick_check;',
        ),
        'from WAL\nalso from WAL\n400000\nok',
      )
      assertEquals(
        await sqlite(`${f.restore}/tracker.db`, 'select n from reports'),
        '42',
      )
    } finally {
      db.close()
      await f.close()
    }
  },
  { skip: !supported },
)

test(
  'a backup with room stages a paced page copy, WAL pages included',
  async () => {
    let f = await fixture()
    let path = `${f.data}/yak.db`
    let db = new DatabaseSync(path)
    try {
      db.exec(`
        PRAGMA journal_mode=WAL;
        PRAGMA wal_autocheckpoint=0;
        CREATE TABLE entity (id INTEGER PRIMARY KEY, body BLOB);
        INSERT INTO entity VALUES (1, zeroblob(300000));
        PRAGMA wal_checkpoint(TRUNCATE);
        UPDATE entity SET body='from WAL' WHERE id=1;
      `)
      await Deno.mkdir(`${f.data}/roles`)
      await Deno.writeTextFile(`${f.data}/roles/serve.json`, '{"fixture":true}')
      let prior = `${f.remote}/snapshots/2026-01-01T000000Z`
      await Deno.mkdir(prior, { recursive: true })
      await Deno.writeTextFile(
        `${prior}/yak.db.zst`,
        'unfinished earlier backup',
      )
      let backup = await f.run([], 1_000_000, {
        YAK_BACKUP_SNAPSHOT_DIR: `${f.root}/stage`,
        YAK_BACKUP_TRASH_DIR: `${f.root}/failed`,
        YAK_BACKUP_KEEP_EXISTING: '1',
      })
      assert(backup.success, text(backup.stderr))
      assertEquals(
        await Deno.readTextFile(`${prior}/yak.db.zst`),
        'unfinished earlier backup',
      )
      assertMatch(
        text(backup.stdout),
        /backup: begin stage yak\.db\nbackup: stage yak\.db [0-9]+s/,
      )
      assertMatch(
        text(backup.stdout),
        /begin verify upload tracker\.db[\s\S]*begin stage yak\.db/,
      )
      assertMatch(text(backup.stdout), /begin check yak\.db/)
      assertMatch(text(backup.stdout), /begin verify upload files/)
      let restored = await f.run(['restore', f.restore], 1_000_000)
      assert(restored.success, text(restored.stderr))
      assertEquals(
        await Deno.readTextFile(`${f.restore}/roles/serve.json`),
        '{"fixture":true}',
      )
      assertEquals(
        await sqlite(
          `${f.restore}/yak.db`,
          'select body from entity; pragma quick_check;',
        ),
        'from WAL\nok',
      )
    } finally {
      db.close()
      await f.close()
    }
  },
  { skip: !supported },
)

test(
  'a compressed snapshot that reaches the reserve never publishes a night',
  async () => {
    let f = await fixture()
    try {
      await sqlite(
        `${f.data}/yak.db`,
        'create table entity(body); insert into entity values(randomblob(300000));',
      )
      let backup = await f.run([], 145)
      assert(!backup.success)
      assertMatch(
        text(backup.stderr),
        /reached its 46080 byte staging limit/,
      )
      let restore = await f.run(['restore', f.restore], 145)
      assert(!restore.success)
      assertMatch(text(restore.stderr), /no complete night at all/)
    } finally {
      await f.close()
    }
  },
  { skip: !supported },
)

test(
  'low-space backup does not publish a damaged database',
  async () => {
    let f = await fixture()
    try {
      let db = `${f.data}/yak.db`
      await sqlite(
        db,
        `
        PRAGMA page_size=4096;
        CREATE TABLE entity (body BLOB);
        INSERT INTO entity VALUES (zeroblob(300000));
      `,
      )
      // Damage the type byte of the entity b-tree root, not the schema page.
      using file = await Deno.open(db, { write: true })
      await file.seek(4096, Deno.SeekMode.Start)
      assertEquals(await file.write(Uint8Array.of(0xff)), 1)
      let backup = await f.run([], 145)
      assert(!backup.success)
      assertMatch(text(backup.stdout), /streaming yak\.db/)
      assertMatch(text(backup.stderr), /malformed|failed quick_check/i)
      let restore = await f.run(['restore', f.restore], 145)
      assert(!restore.success)
      assertMatch(text(restore.stderr), /no complete night at all/)
    } finally {
      await f.close()
    }
  },
  { skip: !supported },
)

test(
  'a staged copy that fails its check leaves no night to restore',
  async () => {
    let f = await fixture()
    try {
      let db = `${f.data}/yak.db`
      await sqlite(
        db,
        `
        PRAGMA page_size=4096;
        CREATE TABLE entity (body BLOB);
        INSERT INTO entity VALUES (zeroblob(300000));
        CREATE TABLE whole (n);
      `,
      )
      using file = await Deno.open(db, { write: true })
      await file.seek(4096, Deno.SeekMode.Start)
      assertEquals(await file.write(Uint8Array.of(0xff)), 1)
      let backup = await f.run([], 1_000_000)
      assert(!backup.success)
      assertMatch(text(backup.stdout), /stage yak\.db/)
      assertMatch(text(backup.stderr), /yak\.db failed quick_check: .+/)
      // The upload runs beside the check, so its bytes may be there.
      let restored = await f.run(['restore', f.restore], 1_000_000)
      assert(!restored.success)
      assertMatch(text(restored.stderr), /no complete night at all/)
      await assertRejects(() => Deno.stat(f.restore), Deno.errors.NotFound)
    } finally {
      await f.close()
    }
  },
  { skip: !supported },
)

test(
  'a failed backup told no directories keeps its copy on the disk the graph is on',
  async () => {
    let f = await fixture()
    try {
      let disk = `${f.root}/disk`
      await Deno.mkdir(disk)
      await sqlite(
        `${disk}/yak.db`,
        'create table entity(body); insert into entity values(randomblob(300000));',
      )
      await Deno.symlink(`${disk}/yak.db`, `${f.data}/yak.db`)
      let backup = await f.run([], 145, {})
      assert(!backup.success)
      let kept = [...Deno.readDirSync(`${disk}/backup-failures`)]
      assertEquals(kept.length, 1)
      let { path } = JSON.parse(
        await Deno.readTextFile(
          `${disk}/backup-failures/${kept[0].name}/source.json`,
        ),
      )
      assert(path.startsWith(`${disk}/backup-staging/yak-backup.`), path)
      assertEquals([...Deno.readDirSync(`${disk}/backup-staging`)], [])
      await assertRejects(
        () => Deno.stat(`${f.data}/trash`),
        Deno.errors.NotFound,
      )
    } finally {
      await f.close()
    }
  },
  { skip: !supported },
)

test(
  'a complete backup deletes only nights 30 days in the trash',
  async () => {
    let f = await fixture()
    try {
      await sqlite(
        `${f.data}/yak.db`,
        'create table entity(body); insert into entity values(1);',
      )
      let night = async (path: string, days: number) => {
        await Deno.mkdir(`${f.remote}/${path}`, { recursive: true })
        let file = `${f.remote}/${path}/counts`
        await Deno.writeTextFile(file, path)
        let then = new Date(Date.now() - days * 86_400_000)
        await Deno.utime(file, then, then)
      }
      await night('trash/snapshots/2026-01-01T000000Z', 31)
      await night('trash/snapshots/2026-01-02T000000Z', 29)
      await night('snapshots/2026-01-03T000000Z', 40)
      // A night is its files: a bucket has no empty directories to leave.
      let names = (path: string) =>
        [...Deno.readDirSync(`${f.remote}/${path}`)].map((e) => e.name)
          .filter((n) =>
            [...Deno.readDirSync(`${f.remote}/${path}/${n}`)].length
          )
          .sort()

      let failed = await f.run([], 101)
      assert(!failed.success)
      assertEquals(names('trash/snapshots').length, 2)

      let backup = await f.run([], 1_000_000)
      assert(backup.success, text(backup.stderr))
      assertEquals(names('trash/snapshots'), ['2026-01-02T000000Z'])
      assertEquals(names('snapshots').length, 2)
      assert(names('snapshots').includes('2026-01-03T000000Z'))
    } finally {
      await f.close()
    }
  },
  { skip: !supported },
)
