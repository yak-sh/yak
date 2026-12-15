/** Bounds shared by the page and its receiver. @module */

/** Maximum size in bytes of a JPEG of the visible page. */
export let SNAPSHOT_BYTES: number = 3_000_000

/** How many steps the tracker keeps, and how much of each to include. */
export let TRAIL_LENGTH: number = 30
export let TRAIL_WIDTH: number = 170

/** The device's pixel ratio, bounded for high-density screens. */
export let snapshotScale = (ratio = 1): number =>
  Math.min(3, Math.max(1, ratio || 1))
