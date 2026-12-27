import type { Bundle, Comp } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { type Line, line } from '@yaks/query'

// This converter is rehearsed with an explicitly composed scratch vocabulary.
// Registration in the hosted mover must wait for the app/retained-vocabulary scan.
// This is only a rehearsal while old writers still set dispatch{state}.
// Keep that vocabulary and its authoritative reader until the writer cutover.
// The envelope stays on queued/active/waiting rows; settling gives it up.
export let dispatchMove = (row: Bundle): Bundle[] => {
  let dispatch = row.dispatch as Comp | undefined
  let state = dispatch?.state
  if (
    typeof state != 'string' ||
    !['queued', 'active', 'waiting', 'settled'].includes(state)
  ) {
    return []
  }
  let marks = ['admitted', 'waiting']
  let was = Object.fromEntries(marks.map((name) => {
    let mark = row[name] as Comp | undefined
    return [
      name,
      Object.fromEntries(
        ['at', 'by', 'via'].map((prop) => [prop, token(mark?.[prop])]),
      ),
    ]
  }))
  return [{
    entity: row.entity,
    dispatch: state == 'settled' ? null : { state: null },
    admitted: state == 'active' ? {} : null,
    waiting: state == 'waiting' ? {} : null,
    $was: {
      dispatch: {
        state: token(state),
        args: token(dispatch?.args),
        order: token(dispatch?.order),
      },
      ...was,
    },
  }]
}

export let dispatchRule: {
  mark: `yak/store/${string}`
  find: Line
  live?: undefined
  move: typeof dispatchMove
} = {
  mark: 'yak/store/dispatch/1',
  find: line`.dispatch.state=queued,active,waiting,settled&*`,
  move: dispatchMove,
}
