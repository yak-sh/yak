import { resolvers } from '@yaks/fp'

// Limit work from an incoming subscribe through delivery of its first frame.
// ACKs, closes and relay messages do not wait here.
export let openingRoom = (most: number): <T>(
  owner: object,
  open: () => T | Promise<T>,
) => Promise<T> => {
  let owners = new Set<object>()
  let waiting: { owner: object; start: () => void }[] = []
  let advance = () => {
    while (owners.size < most) {
      let at = waiting.findIndex(({ owner }) => !owners.has(owner))
      if (at < 0) break
      let [{ owner, start }] = waiting.splice(at, 1)
      owners.add(owner)
      start()
    }
  }
  return async <T>(owner: object, open: () => T | Promise<T>): Promise<T> => {
    if (!owners.has(owner) && owners.size < most) owners.add(owner)
    else {
      let turn = resolvers<void>()
      waiting.push({ owner, start: () => turn.resolve() })
      await turn.promise
    }
    try {
      return await open()
    } finally {
      owners.delete(owner)
      advance()
    }
  }
}
