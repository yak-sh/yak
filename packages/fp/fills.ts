// What a module puts in another module's registry is nothing a reader asked
// for: the reader imports the registry and never the module that filled it. So
// a register door says what was put where (`filled`), a read says what it read
// (`used`), and an observer hears each module that filled it. The test runner
// is that observer, and records those modules as ones the reading file depends
// on (@yaks/testing). With no observer both answer their argument and do
// nothing else.
let observers = new Set<(filler: string) => void>()
let fillers = new WeakMap<object, Set<string>>()

/** Hear the address of each module that filled what is being used. */
export let watchFills = (
  listener: (filler: string) => void,
): () => void => {
  observers.add(listener)
  return () => {
    observers.delete(listener)
  }
}

/** Say a register door filled `held`, and answer it: the registry itself where
 * entries gather, or the entry where one replaces another, so that putting an
 * earlier one back keeps its own filler. The filler is the module that called
 * the door: the first on the stack that is neither this one nor the door's, so
 * a door calls this itself. */
export let filled = <T extends object | undefined>(held: T): T => {
  if (!held || !observers.size) return held
  let [own, door, ...above] = new Error().stack?.match(/file:\/\/[^\s():]+/g) ??
    []
  let filler = above.find((url) => url != own && url != door)
  if (filler) fillers.set(held, (fillers.get(held) ?? new Set()).add(filler))
  return held
}

/** Say `held` was read, and answer it. */
export let used = <T extends object | undefined>(held: T): T => {
  if (held && observers.size) {
    for (let filler of fillers.get(held) ?? []) {
      for (let listener of observers) listener(filler)
    }
  }
  return held
}
