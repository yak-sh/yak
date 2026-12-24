// What an app page's first paint waits on, told to the hold its page runs
// (@yaks/serving/hold).

/** Keep an app page out of sight until `promise` settles, while it is still
 * held for its first paint (`holdProgram`): a read of the page's store, or a
 * subscription's first answer. Anywhere else, and once the page shows, it
 * does nothing. Answers `promise`. */
export let held = <T>(promise: Promise<T>): Promise<T> => {
  let hold = (globalThis as Record<symbol, unknown>)[Symbol.for('yaks.hold')]
  if (typeof hold == 'function') hold(promise)
  return promise
}
