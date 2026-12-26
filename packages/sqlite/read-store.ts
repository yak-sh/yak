import { retained } from './purge.ts'
import { trashed } from './trash-versions.ts'
// The capabilities an installed store lends a read-only host.
import {
  type BindOpts,
  type Derived,
  type Driver,
  revision,
  worn,
} from '@yaks/sql'
import type { Vocab } from '@yaks/vocab'
import { Refused } from '@yaks/graph/errors'
import type { Store } from './mod.ts'
import { bytesOf, grown, indexed, standing, tabled } from './ddl.ts'
import { checks } from './check.ts'
import { migrations } from './migration.ts'
import { statements } from './statements.ts'
import { ast, screened } from './read.ts'
import { screens } from './screens.ts'
import { options, reader } from './reader.ts'
import { unit } from './unit.ts'
import { writeLog } from './writes.ts'
import { printed } from './plan.ts'
import { burying } from './buried.ts'
import { measure } from './measure.ts'
import { bindings } from './rules.ts'
import { branching } from './branches.ts'
import { lasting, versions } from './lent.ts'
import type { History } from './history.ts'
import { bindStorage } from './shape.ts'
import { newest } from './watch.ts'

/** Bind every committed-store capability without admitting write callbacks.
 * Index plugins receive the same statement, revision and schema descriptions
 * as a writable store; the database driver enforces statement read-onlyness. */
export let storage = (
  driver: Driver,
  vocab: Vocab,
  base: BindOpts & { history?: History; schemaDerived?: Derived } = {},
): Store => {
  vocab = bindStorage(driver, vocab)
  if (base.history) {
    base = {
      ...base,
      versions: versions(driver, vocab, () => opts()),
      ...base.backed ? { backed: lasting(base.backed) } : {},
    }
  }
  let opts = options(driver, vocab, base)
  let sql = statements(driver)
  let graves = burying(driver, vocab)
  let screening = screens(driver, vocab, base.derived)
  let refuse = (): never => {
    throw new Refused('a read-only store cannot write')
  }
  return {
    ...reader(driver, vocab, base),
    trash: (eids, page) =>
      unit(
        driver,
        () => trashed(driver, vocab, opts(), eids, page),
        'read',
      ),
    // Listed here; made and dropped by a writer.
    ...base.history
      ? { branches: branching(driver, vocab, base.history, opts) }
      : {},
    statements: {
      ...sql,
      atomic: (body) => unit(driver, body, 'read'),
      archetypes: true,
      versions: base.versions,
      kept: base.kept,
    },
    size: () => bytesOf(driver),
    checks: checks(driver),
    writes: writeLog(driver),
    migrations: migrations(driver),
    revision: () => revision(driver, 'data'),
    newest: (comp) => newest(driver, vocab, comp),
    worn: worn(vocab, base.derived),
    ddl: () => [
      ...tabled(vocab, base.schemaDerived ?? base.derived, !!driver.file),
      ...grown(vocab, standing(driver, vocab)),
      ...indexed(vocab, true),
    ],
    grown: () => grown(vocab, standing(driver, vocab)),
    print: () =>
      printed(vocab, base.schemaDerived ?? base.derived, !!driver.file),
    screen: (q, o) => {
      let compile = () => screened(driver, vocab, q, { ...opts(), ...o })
      // One reader's sight, or a moment of their own, is compiled alone.
      return o || base.visibility || base.eids ? compile() : screening(
        typeof q == 'string' ? q : JSON.stringify(q),
        ast(q),
        compile,
      )
    },
    bindings: (matches, bundles, covers) =>
      unit(
        driver,
        () =>
          bindings(driver, vocab, matches, bundles, covers, {
            ...base,
            ...opts(),
          }),
        'read',
      ),
    buried: (before, page) => unit(driver, () => graves(before, page), 'read'),
    measure: (signal) => measure(driver, signal),
    purgeTrash: refuse,
    purgeHistory: refuse,
    retained: (values) => unit(driver, () => retained(driver, values), 'read'),
    install: refuse,
    maintain: refuse,
    raise: refuse,
    analyze: refuse,
    tx: refuse,
  }
}
