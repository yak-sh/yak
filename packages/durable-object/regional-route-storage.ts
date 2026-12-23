import type { Driver } from '@yaks/sql'
import { ordered, single } from '@yaks/sqlite/beside'
import type {
  RegionalCopyPersistence,
  RegionalCopySnapshot,
} from './regional-serving-copy.ts'

/** Route bodies survive eviction; invalidation deletes them with the epoch update. */
export let regionalStorage = (
  sql: Pick<Driver, 'query'> & Required<Pick<Driver, 'tx'>>,
): RegionalCopyPersistence => {
  let position = 0
  let held = single(sql, 'regional_state')
  let routes = ordered(sql, 'regional_answers')
  return {
    read: () => {
      held.raise()
      routes.raise()
      let body = held.read()
      if (body == null) return undefined
      let answers = routes.all()
      position = answers.at(-1)?.position ?? 0
      return {
        state: JSON.parse(body) as RegionalCopySnapshot['state'],
        answers: answers.map(({ key, body }) => [key, body]),
      }
    },
    write: ({ state, clear, remove, put }) => {
      let next = (clear ? 0 : position) + (put ? 1 : 0)
      sql.tx(() => {
        held.write(JSON.stringify(state))
        if (clear) routes.clear()
        for (let key of remove ?? []) routes.del(key)
        if (put) routes.put(put[0], put[1], next)
      })
      position = next
    },
  }
}
