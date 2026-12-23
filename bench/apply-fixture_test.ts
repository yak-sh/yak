/** The apply benches wait for a write the store could not begin at once. */
import type { Bundle } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { applyBundles, runApplies } from './apply-fixture.ts'

test('applies run in order when one waits for the write lock', async () => {
  let written: unknown[] = []
  let write = (bundles: Bundle[]) => {
    written.push(...bundles.map((b) => b.entity.eid))
    return bundles
  }
  let calls = 0
  let apply = (bundles: Bundle[]) =>
    ++calls == 2 ? Promise.resolve().then(() => write(bundles)) : write(bundles)
  let bundles = applyBundles('edit', 4)
  let out = await runApplies({ g: { apply } }, bundles, 'alone')
  equal(written, bundles.map((b) => b.entity.eid))
  equal(out, bundles)
})
