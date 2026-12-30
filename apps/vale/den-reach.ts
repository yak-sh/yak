// A path can push a wildlife home this far, but never further from its den
// than the den radius plus this allowance (homes.ts).
export const HOME_SHIFT = 24

/** Conservative sight-circle test: keep tangencies and the whole move allowance. */
export const denCanReach = (
  x: number,
  z: number,
  sight: number,
  denX: number,
  denZ: number,
  within: number,
): boolean => Math.hypot(x - denX, z - denZ) <= sight + within + HOME_SHIFT
