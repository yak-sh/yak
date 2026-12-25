// Which stores a call aimed at one app reads. A read of that app's ids is
// its own store's to answer; a write also reads the other apps of the space,
// since a borrowed word lives in one of them and its text to guard is there.
import { minted } from '@yaks/graph'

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

/** The members of `reach` a line's `.in=` names: by `<space>/<app>`, or by the
 * app's slug alone. */
export let aimedAt = <
  R extends { space: { slug: string }; app: { slug: string } },
>(
  reach: R[],
  said: string,
): R[] =>
  reach.filter((r) =>
    said == `${r.space.slug}/${r.app.slug}` ||
    !said.includes('/') && said == r.app.slug
  )

/** Whether a line asks for minted eids and nothing else. Aimed at one app,
 * its store answers it, resolving aliases with its own rows, so nothing is
 * looked up before it: no directory filter and no second request. A compound
 * line may compose borrowed components across homes, and is resolved first. */
export let exactIds = (line: string): boolean => {
  let id = '.entity.eid='
  return line.startsWith(id) && line.slice(id.length).split(',').every(minted)
}
