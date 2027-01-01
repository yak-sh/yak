// SQLite diagnostics bound to the adapter's driver. ./tools.ts exposes
// these findings through the check tools without receiving the driver.
//
// These are the checks that cannot be run as graph queries. An orphaned
// component row and a reference to an entity that is gone are invisible to
// every query by construction — a read starts from the spine, so a row with no
// spine is not there to be found, which is exactly why the fleet's copies of
// them went unnoticed for months. They are questions about the file, so they
// belong to the package that owns the file, and they are run against the
// driver bound by `checks(driver)`, not the portable host.
//
// What the schema already prevents is most of it: every component table keys
// to `entity(id)` and every reference carries a foreign key, so neither state
// can be written while foreign keys are on (./ddl.ts). That makes this check
// cheap and precise instead of a scan: ask SQLite whether enforcement is on,
// and ask it which rows violate a key. A file that was written by a connection
// with `foreign_keys` off is how the impossible gets in, and that is the one
// thing worth reporting. A `keep` reference is deliberately key-free — it
// outlives the row it names, which is what "kept as history" means — so it is
// never a finding here.
//
// The archetype pointer is the same kind of question. @yaks/archetype
// maintains it inside the transaction, and ./archetype.ts `drift` reads the
// physical presence it should describe; a raw writer that inserts rows without
// naming the owners it touched leaves a pointer both the read path and the
// query planner trust. @yaks/archetype cannot run this check — it knows
// component sets and moves, not tables — so it lives here, where the file is.

import { tally } from '@yaks/fp'
import type { Finding } from '@yaks/tools'
import { drift } from './archetype.ts'
import { aside } from './aside.ts'
import { located } from './measure.ts'
import type { Driver } from '@yaks/sql'

// `pragma foreign_key_check` returns one row per violation: the table holding
// it, its rowid, and which of that table's foreign keys it broke.
type Violation = { table?: unknown; parent?: unknown; rowid?: unknown }

let broken = tally((r: Violation) => `${String(r.table)} → ${String(r.parent)}`)

/** One check of what the file holds. */
export type Asked = { check: 'storage' } | {
  check: 'archetypes'
  sample: number
}

/** Run a check on this thread, which it holds until it ends. A caller wants
 * {@link checks}. */
export let look = (driver: Driver, asked: Asked): Finding[] =>
  asked.check == 'storage' ? sound(driver) : pointed(driver, asked.sample)

let sound = (driver: Driver): Finding[] => {
  let found: Finding[] = Object.entries(broken(
    driver.query({ t: 'pragma', name: 'foreign_key_check' }),
  )).map(([said, n]) => ({
    level: 'fail',
    text: `${said}: ${n} row(s) point at an entity that is not there — ` +
      `a component row with no spine, or a reference to a deleted entity`,
  }))
  let verdict = driver.query({ t: 'pragma', name: 'integrity_check' })[0]
  let said = String(Object.values(verdict ?? {})[0] ?? 'unknown')
  if (said != 'ok') {
    found.push({
      level: 'fail',
      text: `SQLite's own integrity check answers ${said}`,
    })
  }
  return found
}

let pointed = (driver: Driver, sample: number): Finding[] => {
  let d = drift(driver, sample)
  let rest = d.drifted - d.sample.length
  return d.drifted
    ? [{
      level: 'fail',
      text: `${d.drifted} of ${d.checked} pointer(s) disagree with the ` +
        `tables their owner has rows in: ${d.sample.join(', ')}` +
        `${rest > 0 ? `, and ${rest} more` : ''}. Something wrote rows ` +
        `past the graph without naming the owners it touched, or this ` +
        `file was never classified at all (./archetype.ts backfill)`,
    }]
    : []
}

// Both checks read the whole database. A file's is read in a Worker over a
// read-only connection of its own (./check_worker.ts): on the caller's thread,
// a graph of gigabytes held a worker past its watchdog, which killed it, and
// the next one took the same call up again. A database in memory has no other
// connection to give it and is checked where it is.
let asking = async (
  driver: Driver,
  asked: Asked,
  signal?: AbortSignal,
): Promise<Finding[]> => {
  let file = located(driver)
  if (!file) return look(driver, asked)
  let found = await aside<Finding[]>(
    () =>
      new Worker(new URL('./check_worker.ts', import.meta.url), {
        type: 'module',
      }),
    { file, asked },
    signal,
  )
  // A check that was stopped has no verdict, and must not read as a clean one.
  if (!found) throw signal!.reason
  return found
}

/** The adapter's diagnostics, over the database its connection holds. */
export let checks = (driver: Driver) => ({
  storage: async (signal?: AbortSignal): Promise<Finding[]> => {
    // Enforcement first: every finding below is only as reliable as this
    // pragma, and a file written with it off is how a broken key gets in at
    // all. It is the connection's own setting, so it is asked here.
    let on = driver.query({ t: 'pragma', name: 'foreign_keys' })[0]
    let off: Finding[] = Number(Object.values(on ?? {})[0] ?? 0) ? [] : [{
      level: 'warn',
      text: 'this connection has `foreign_keys` off — the schema stops ' +
        'orphaned rows and dangling references only while it is on, and a ' +
        'writer that opened the file this way could have left either',
    }]
    return [...off, ...await asking(driver, { check: 'storage' }, signal)]
  },

  archetypes: (sample: number, signal?: AbortSignal): Promise<Finding[]> =>
    asking(driver, { check: 'archetypes', sample }, signal),
})
