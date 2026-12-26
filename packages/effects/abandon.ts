// A run given up on without its handler being called, such as one cut off on
// its last attempt: its handler is told (./registry.ts `abandoned`), so it can
// say so on what the run was for. The pool (./pool.ts) and the door workers
// claim through (./door.ts) tell it alike.
import type { Comp, Eid, ReadTx } from '@yaks/graph'
import { eventOf } from './run.ts'
import type { Report, Slot } from './registry.ts'
import type { Write } from './write.ts'

export let abandoned = async (
  slot: Slot | undefined,
  run: Eid,
  row: Comp,
  tx: ReadTx,
  write: Write,
  report: Report,
): Promise<void> => {
  let told = slot?.run?.abandoned
  if (!told) return
  let event = eventOf(run, row)
  try {
    let [found] = await tx.get([String(row.target)])
    event = eventOf(run, row, found)
    await told(event, tx, write)
  } catch (error) {
    report(error, { handler: slot!.id, event, slot })
  }
}
