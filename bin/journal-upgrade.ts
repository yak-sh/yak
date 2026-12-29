#!/usr/bin/env -S deno run -A
// Run from the bridge release, on a backed-up graph with all writers stopped.
// After this succeeds, leave those writers stopped and open with the release
// that uses attribution and versions. This command never removes the source.
import { aspects, history } from '@yaks/journal/graph'
import { dbOf, given, read, used } from '@yaks/cli/config'
import { compose } from '@yaks/cli/host'
import { open } from '@yaks/sqlite/db'
import { journalUpgrade } from '../packages/store/journal-upgrade.ts'

if (import.meta.main) {
  let [path, acknowledge] = Deno.args
  if (!path || acknowledge != '--writers-stopped' || Deno.args.length != 2) {
    throw new Error('usage: bin/journal-upgrade.ts <config> --writers-stopped')
  }
  let config = read(path)
  let journal = config.plugins?.find((p) => used(p) == '@yaks/journal')
  if (!journal || !aspects(given(journal)).values) {
    throw new Error('The config does not record legacy journal values')
  }
  let db = dbOf(config)
  if (db == ':memory:') throw new Error('A legacy journal must be a file')
  await Deno.stat(db)
  let driver = open(db)
  try {
    let host = await compose(config, ['graph'], undefined, {
      path,
      db: driver,
      readOnly: true,
      process: false,
    })
    try {
      let changed = journalUpgrade({
        driver,
        vocab: host.vocab,
        derived: host.derived,
        history: history({ ...given(journal), versions: true })!,
      })
      console.log(changed ? 'Verified versions written' : 'Already upgraded')
    } finally {
      await host.close()
    }
  } finally {
    driver.close()
  }
}
