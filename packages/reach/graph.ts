// The graph plugin this package contributes: `graph_show` of an entity that
// moved says where it went.

import type { Plugin } from '@yaks/graph'
import { idOf } from '@yaks/id'
import { movedTo } from './moved.ts'

/** A line beside each `moved` entity a `graph_show` answers. */
export let plugins = (): Plugin[] => [{
  name: '@yaks/reach',
  remark: (b) => {
    let to = movedTo(b)
    return to && `${idOf()(b.entity)} moved to ${to.label}: ${to.href}`
  },
}]
