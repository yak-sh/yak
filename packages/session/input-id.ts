// The id of a session's input, apart from what takes it in (./intake.ts), so a
// page or a phone can name a line before it is taken without loading that.
import type { Eid } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'

/** The input the words named `id` become in the session that takes them
 * in: one id, so a request and its line are one, and giving them again
 * writes nothing. The words it is derived from are the ones its first rows
 * were named by. */
export let inputOf = (id: string): Eid => derivedEid('operator-input|' + id)
