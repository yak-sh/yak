/**
 * Where a reader stands in a list that changes under them: an item, by its
 * id, and how far into it their view begins, rather than a distance from the
 * list's start. Items loading above, an item above growing, and items
 * arriving below all leave that item where it was on the screen; an item
 * removed hands its place to the item after it. A reader at the list's end
 * follows it instead, and stays at the end as items arrive.
 *
 * Pure: the terminal's list (@yaks/tui VirtualList) measures in rows and the
 * browser's (@yaks/ux anchored) in pixels, and both keep their reader here.
 *
 * @module
 */

/** An item by its id, and how far past its start the view begins. Negative
 * when the view begins in a gap above it. */
export type Anchor = { id: string; offset: number }

/** Where a reader stands: at an item, or following the end. */
export type ViewportState = { anchor?: Anchor; follow: boolean }

/** An item as it is laid out: where it starts, measured from the view's
 * start (or any origin, the same for every box), and how tall it is. */
export type Box = { id: string; top: number; height: number }

/** The anchor once the list's ids went from `was` to `now`: kept while its
 * item stays, else at the start of the nearest item after it that stayed,
 * else of the nearest before it. Items loaded above or below meanwhile
 * change nothing. */
export let rekey = (
  anchor: Anchor | undefined,
  was: readonly string[],
  now: readonly string[],
): Anchor | undefined => {
  if (!anchor || !now.length) return undefined
  let kept = new Set(now)
  if (kept.has(anchor.id)) return anchor
  let at = was.indexOf(anchor.id)
  let after = was.slice(at + 1).find((id) => kept.has(id))
  let before = was.slice(0, Math.max(0, at)).findLast((id) => kept.has(id))
  return { id: after ?? before ?? now[0], offset: 0 }
}

/** The anchor of a view that begins at `top`: the first item that reaches
 * below it, and how far into that item it begins. */
export let anchorAt = (
  boxes: readonly Box[],
  top = 0,
): Anchor | undefined => {
  let box = boxes.find((b) => b.top + b.height > top) ?? boxes.at(-1)
  return box && { id: box.id, offset: top - box.top }
}

/** Where a view anchored at `anchor` begins, laid out as `boxes`, or
 * undefined when its item is not among them: as far past its item's start
 * as it was. */
export let topOf = (
  anchor: Anchor,
  boxes: readonly Box[],
): number | undefined => {
  let box = boxes.find((b) => b.id == anchor.id)
  return box && box.top + anchor.offset
}

/** The item and offset `by` past `at`, among `count` items of `size(index)`
 * each, measured only as far as the walk goes: it stops at the list's first
 * and last items. */
export let walk = (
  at: { index: number; offset: number },
  by: number,
  size: (index: number) => number,
  count: number,
): { index: number; offset: number } => {
  let index = at.index
  let offset = Math.min(at.offset, size(index) - 1) + by
  while (offset < 0 && index > 0) offset += size(--index)
  offset = Math.max(0, offset)
  while (offset >= size(index) && index < count - 1) offset -= size(index++)
  return { index, offset: Math.max(0, Math.min(offset, size(index) - 1)) }
}

/** Whether a reader follows the end after their view moved from `was` to
 * `now`: once they are at it, and no longer once they moved up from it. */
export let follows = (
  follow: boolean,
  { was, now, end }: { was: number; now: number; end: boolean },
): boolean => end ? true : now < was ? false : follow
