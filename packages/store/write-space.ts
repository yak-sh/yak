// Which stores an explicitly aimed write reads: a borrowed word lives in
// another app of the same space, so its text to guard is there.

type Placed = { space: { eid: string }; app: { eid: string } }

/** The members of `reach` in `target`'s space, and `target` among them. No
 * other space can supply the text the write guards. */
export let inWriteSpace = <R extends Placed>(
  reach: R[],
  target: R,
): { scope: R[]; one: R } => {
  let scope = reach.filter((r) => r.space.eid == target.space.eid)
  let one = scope.find((r) => r.app.eid == target.app.eid) ?? target
  if (!scope.includes(one)) scope.push(one)
  return { scope, one }
}
