/** @jsxImportSource react */
// One Session status for every browser surface: the host's, from the session
// row.
import { type Ent, standing } from '../types.ts'
import { Dot } from './Dot.tsx'

// The dot's word, read O(1) — it never scans the log. The host derives a
// session's status from its transcript (pending, running, settled, stopped,
// failed); a failure facet on the session itself is authoritative over it.
export let graphStanding = (e: Ent) =>
  e.failed || e.exception ? 'failed' : standing(e)

// The dot reads the session row alone: no entry subscription, so a busy
// agent's growing log costs the dot nothing (was 157ms/render).
export let SessionDot = ({ e }: { e: Ent }) => (
  <Dot
    status={graphStanding(e)}
  />
)
