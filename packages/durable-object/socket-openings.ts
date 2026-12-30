import { resolvers } from '@yaks/fp'

// Limit how many subscribes are read and answered at once. ACKs, closes and
// relay messages do not wait here. One owner's openings run in order, and each
// waits for its owner to be `ready` (its earlier frames acknowledged) before it
// takes room, so an owner slow to acknowledge holds up only itself.
export let openingRoom = (most: number): <T>(
  owner: object,
  ready: () => void | Promise<void>,
  open: () => T | Promise<T>,
) => Promise<T> => {
  let running = 0
  let waiting: (() => void)[] = []
  let last = new WeakMap<object, Promise<unknown>>()
  let admitted = async <T>(open: () => T | Promise<T>): Promise<T> => {
    if (running < most) running++
    else {
      let turn = resolvers<void>()
      waiting.push(() => turn.resolve())
      await turn.promise
    }
    try {
      return await open()
    } finally {
      // A finished opening hands its room straight to the next.
      let next = waiting.shift()
      if (next) next()
      else running--
    }
  }
  return <T>(
    owner: object,
    ready: () => void | Promise<void>,
    open: () => T | Promise<T>,
  ): Promise<T> => {
    let before = last.get(owner)
    let mine = (async () => {
      await before
      await ready()
      return await admitted(open)
    })()
    last.set(owner, mine.catch(() => {}))
    return mine
  }
}
