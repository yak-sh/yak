// What a seat moving owes outside the directory: its space's Operator looks at
// its members again (`tell_seats`), and a departed owner's softphone sign-ins
// are revoked (`revoke_softphones`, owed by ./directory-graph.ts `departing`).
// Either may run twice: the Operator only looks again, and a sign-in already
// gone is not there to revoke.
import type { Comp } from '@yaks/graph'
import { type Handlers, maintenance, patient } from '@yaks/effects'
import { asked, type Ended } from '@yaks/workerd/ended'
import { idOf } from '@yaks/platform/listing'

/** What a seat moving asks of its host, where the Operators and the phone
 * companies' keys are. */
export type Seats = {
  /** tell a space's Operator that a seat in it moved */
  reseated(space: string): Promise<Ended>
  /** revoke the softphone sign-ins these seats of a space held */
  ownersLeft(space: string, seats: string[]): Promise<Ended>
}

type At = { at?: string } | undefined

/** `tell_seats` and `revoke_softphones`, over what the host does for them. */
export let seating = (
  seats: Seats,
  silent: (error: unknown) => boolean,
): Handlers => ({
  tell_seats: maintenance(patient(async ({ entity, kind, before }, tx) => {
    let [seat] = before ? [] : await tx.get([entity.eid], ['member', 'created'])
    // A removal's `before` is the row as it stood, its components by name.
    let member = (before ?? seat)?.member as Comp | undefined
    if (!member?.space) return
    let space = idOf(member.space as string)
    let [home] = await tx.get([space], ['space', 'created'])
    if (!home?.space) return
    // A seat born with its space: there is no Operator to tell yet.
    let born = (home.created as At)?.at
    if (kind == 'created' && born && born == (seat?.created as At)?.at) return
    await asked(() => seats.reseated(space))
  }, silent)),
  revoke_softphones: maintenance(patient(async ({ entity }, tx, write) => {
    let [row] = await tx.get([entity.eid], ['softphone_revocation'])
    let owed = row?.softphone_revocation as
      | { space: string; seats: string[] }
      | undefined
    if (!owed) return
    await asked(() => seats.ownersLeft(owed.space, owed.seats))
    await write([{ entity, tombstone: {} }])
  }, silent)),
})
