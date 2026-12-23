// Linked chat accounts read through the directory door or its transaction.
import type { Bundle, Comp } from '@yaks/graph'
import { after } from '@yaks/fp'
import { type Line, line } from '@yaks/query'

let CONNECTION = 'connection'

/** Linked people read through either the directory door or its transaction. */
export let linkedAccounts = (
  read: (q: Line) => Bundle[] | Promise<Bundle[]>,
  integration: string | undefined,
  ids: string[],
): Map<string, string> | Promise<Map<string, string>> => {
  if (!integration || !ids.length) return new Map<string, string>()
  return after(
    read(
      line`.${CONNECTION}.integration=${integration}&.${CONNECTION}.account=${ids}&.secret.value&.${CONNECTION}.owner.person&*`,
    ),
    (rows) => {
      let found = new Map<string, string>()
      for (let b of rows) {
        let { owner, account } = (b[CONNECTION] ?? {}) as Comp
        if (owner && !found.has(String(account))) {
          found.set(String(account), String(owner))
        }
      }
      return found
    },
  )
}
