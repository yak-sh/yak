import type { Comp } from '@yaks/graph'
import type { Image } from '@yaks/tools/value'
import type { Space } from './directory-types.ts'

/** Answer from an app operation, before the door appends space news. */
export type Answer = {
  text: string
  space?: Space
  value?: Comp
  heard?: true
  images?: Image[]
}

