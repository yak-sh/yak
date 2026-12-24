import type { Comp } from './directory-types.ts'

/** The effective tier and any operational comp on a named space. */
export type SpaceComp = {
  space: string
  tier: 'free' | 'plus' | 'pro' | null
  comp: Comp | null
}

export type { Comp } from './directory-types.ts'
