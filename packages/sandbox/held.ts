// Which archives a container's object names, asked by the id its archives are
// kept under. Only the object knows its current one: a save cut before the
// head moved leaves a newer archive in the bucket that nothing restores.
import type { Held } from './recovery.ts'

type Named = {
  idFromString(id: string): unknown
  get(id: unknown): unknown
}

/** The archives object `id` names, whichever of `classes` it is of, or null
 * where it is of none. */
export let heldBy = async (
  classes: (object | undefined)[],
  id: string,
): Promise<Held | null> => {
  for (let of of classes as (Named | undefined)[]) {
    if (!of) continue
    let object
    try {
      // A namespace refuses the id of another's object.
      object = of.get(of.idFromString(id))
    } catch {
      continue
    }
    return await (object as { held(): Promise<Held> }).held()
  }
  return null
}
