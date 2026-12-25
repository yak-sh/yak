// The memory a model request holds for the files it shows as they are, and
// the allowance that the requests of one object share.
import { queryMemory } from '@yaks/durable-object'
import type { Model, Request as Step } from '@yaks/model'

/** The memory every model request of one object holds for the files it
 * shows as they are, together: its isolate holds 128 MB beside every other
 * object in it, and an object runs several requests at once (an Operator's
 * steps, operator-store.ts `max`; an app's builds). A request waits for room
 * while others hold it ({@link sharing}). What a file costs is
 * {@link shownCost}. */
export let SHOWN = 24 * 1024 * 1024

/** The memory a file of `size` bytes holds while a request shows it: its
 * bytes, and three copies of their base64: the data a provider's request
 * shape carries (@yaks/openai media.ts `dataUrl`), the JSON text of the whole
 * request, and that text encoded as the body sent. Counting one copy let an
 * Operator show 10 MB of pictures at once, holding over 50 MB of a 128 MB
 * isolate in one model request.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(shownCost(3), 15)
 * assertEquals(shownCost(4), 28)
 * ```
 */
export let shownCost = (size: number): number =>
  size + 3 * 4 * Math.ceil(size / 3)

// What a request's files cost while it is out, all of them, whoever put
// them there.
let costOf = (req: Step) =>
  [...req.items, ...req.turnContext ?? []].reduce(
    (sum, item) =>
      'bytes' in item ? sum + shownCost(item.bytes.byteLength) : sum,
    0,
  )

/**
 * One allowance ({@link SHOWN}) that every request through a model it holds
 * shares: a request waits for room while others hold what their files cost,
 * the way the Builder's conversation reads share theirs (build.ts). One
 * costing more than the whole allowance takes all of it, and so goes alone.
 * A request with no files waits for nothing.
 */
export let sharing = (): (model: Model) => Model => {
  let files = {}
  let allowance = queryMemory(() => files, (answer) => answer, {
    page: SHOWN,
    store: SHOWN,
  })
  return (model) =>
    Object.assign(async (req: Step) => {
      let cost = Math.min(costOf(req), SHOWN)
      if (!cost) return await model(req)
      return await allowance.value((spend) => {
        spend(cost)
        return model(req)
      }, { admission: cost, signal: req.signal })
    }, model)
}
