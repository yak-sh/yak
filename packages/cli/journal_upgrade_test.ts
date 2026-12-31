/// <reference lib="deno.ns" />
// An older graph on disk, one of its texts already in a pack, upgraded by the
// command after an attempt that was cut short: what each step left is gathered
// as the file loads, and the cases read it.
import { equal, match, ok, test } from '@yaks/testing'
import { address } from '@yaks/blob'
import { recordPack, storePack } from '@yaks/blob/packs'
import { artifactsAt } from '@yaks/file/blobs'
import { mint } from '@yaks/graph'
import { history, logFor } from '@yaks/journal/graph'
import { journalUpgrade as move } from '@yaks/journal/upgrade'
import { col, eq, tally, val } from '@yaks/sql'
import { open } from '@yaks/sqlite/db'
import { unit } from '@yaks/sqlite/unit'
import { type Config, read } from './config.ts'
import { compose } from './host.ts'
import { journalUpgrade } from './journal_upgrade.ts'

let dir = Deno.makeTempDirSync()
let path = `${dir}/yak.json`, db = `${dir}/yak.db`
let blob = { use: '@yaks/blob', with: { packed: true } }
let older = {
  db: 'yak.db',
  plugins: ['@yaks/kernel', blob, '@yaks/doc', '@yaks/task', '@yaks/journal'],
  port: 9,
}
let newer = {
  ...older,
  plugins: older.plugins.with(4, {
    use: '@yaks/journal',
    with: { versions: true },
  } as never),
}
let write = (config: unknown) =>
  Deno.writeTextFileSync(path, JSON.stringify(config))
let written = () => JSON.parse(Deno.readTextFileSync(path)) as Config

let lived = mint(), dead = mint()
let long = 'magpie keeps its words\n' + 'x'.repeat(4000)

// The graph as the config on disk opens it, for `use` alone.
let within = async <T>(
  use: (host: Awaited<ReturnType<typeof compose>>) => T | Promise<T>,
) => {
  let host = await compose(
    { ...read(path), duties: false },
    ['graph'],
    undefined,
    { path, process: false },
  )
  try {
    return await use(host)
  } finally {
    await host.close()
  }
}
let refusal = (run: () => Promise<unknown>) =>
  run().then(() => '', (error) => String(error.message))
let told = () =>
  within((host) => [lived, dead].map((eid) => logFor(host).history(eid)))

let said: string[] = []
let c = {
  config: path,
  out: (line: string) => void said.push(line),
  note: () => {},
}

let seen = await (async () => {
  try {
    write(older)
    await within(async ({ graph }) => {
      await graph.apply([
        {
          entity: { eid: lived },
          // Its status is read from marks no write has made a table for.
          task: {},
          doc: { title: 'First', body: long },
        },
        { entity: { eid: dead }, doc: { title: 'Doomed', body: 'short' } },
      ])
      await graph.apply([{ entity: { eid: lived }, doc: { body: 'after' } }])
      await graph.apply([{ entity: { eid: dead }, $delete: true }])
    })
    let sql = open(db)
    let sha = address(long)
    let object = await storePack(artifactsAt(db), new Map([[sha, long]]))
    unit(sql, () => {
      recordPack(sql, object, [sha])
      sql.query({
        t: 'delete',
        from: 'blob_text',
        where: eq(col('sha'), val(sha)),
      })
    })
    let values = tally(sql, 'journal_field')
    let before = await told()

    write(newer)
    let early = await refusal(told)
    write(older)
    // `sql` still has the file open.
    let shared = await refusal(() => journalUpgrade(c))
    sql.close()

    let cut = await within((host) => {
      let driver = open(db)
      return refusal(() =>
        move({
          driver,
          vocab: host.vocab,
          derived: host.derived,
          history: history({ versions: true })!,
        }, {
          limit: 1,
          turned: () => {
            throw new Error('cut short')
          },
        })
      ).finally(() => driver.close())
    })
    let unchanged = written()
    write(newer)
    let halfway = await refusal(told)
    write(older)

    let first = await journalUpgrade(c)
    let config = written()
    let after = await told()
    let second = await journalUpgrade(c)
    let again = written()

    // The old way of writing, tried on the upgraded graph; then the command
    // again, as after a cut between the graph's move and the config's.
    write(older)
    let old = await refusal(told)
    let mended = await journalUpgrade(c)
    let fixed = written()
    await within(({ graph }) =>
      graph.apply([{ entity: { eid: lived }, doc: { title: 'Third' } }])
    )
    let last = await told()
    let end = open(db)
    let left = tally(end, 'journal_field')
    end.close()
    return {
      values,
      before,
      early,
      shared,
      cut,
      unchanged,
      halfway,
      first,
      config,
      after,
      second,
      again,
      old,
      mended,
      fixed,
      last,
      left,
    }
  } finally {
    Deno.removeSync(dir, { recursive: true })
  }
})()

test('an older graph is refused with versions on, naming the command to run', () => {
  ok(seen.early.includes('yak journal upgrade'), seen.early)
})

test('the upgrade refuses while another process has the graph open', () => {
  ok(seen.shared.includes('another process has'), seen.shared)
})

test('an interrupted upgrade leaves the config, and is still owed', () => {
  equal(seen.cut, 'cut short')
  equal(seen.unchanged as unknown, older)
  ok(seen.halfway.includes('yak journal upgrade'), seen.halfway)
})

test('run again it finishes: history, packed text and graves read as before', () => {
  equal(seen.first, 0)
  ok(JSON.stringify(seen.before).includes('magpie'))
  equal(seen.after, seen.before)
  equal(seen.config as unknown, newer)
})

test('a second run changes nothing', () => {
  equal(seen.second, 0)
  equal(seen.again, seen.config)
})

test('an upgraded graph refuses to record values, and the command mends its config', () => {
  ok(seen.old.includes('@yaks/journal#versions'), seen.old)
  equal(seen.mended, 0)
  equal(seen.fixed as unknown, newer)
  match(seen.last[0].length, seen.before[0].length + 1)
  equal([seen.values > 0, seen.left], [true, seen.values])
})
