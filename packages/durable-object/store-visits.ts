/** Coordinates ordinary visits with an exclusive draft binding on one object. */
import { resolvers } from '@yaks/fp'
import { RESTORING } from './bookmarks.ts'

export type StoreVisits = {
  /** The draft currently holding the object, if any. Check again after waiting. */
  readonly draft: Promise<void> | null
  /** Enter a shared visit or an exclusive draft and return its release. */
  enter(draft: boolean): Promise<() => void>
}

/** Drafts prevent new visits from starting while existing visits drain. */
export let storeVisits = (rewound: () => boolean): StoreVisits => {
  let visits = 0
  let quiet: (() => void) | null = null
  let draft: Promise<void> | null = null
  let leave = () => {
    if (--visits == 0) {
      quiet?.()
      quiet = null
    }
  }
  return {
    get draft() {
      return draft
    },
    async enter(exclusive) {
      while (draft) await draft
      if (rewound()) {
        throw Object.assign(new Error(RESTORING), {
          retryable: true,
          durableObjectReset: true,
        })
      }
      if (!exclusive) {
        visits++
        return leave
      }
      let done = resolvers<void>()
      draft = done.promise
      if (visits) {
        let drained = resolvers<void>()
        quiet = drained.resolve
        await drained.promise
      }
      return () => {
        draft = null
        done.resolve()
      }
    },
  }
}
