/** A revocable tier granted by the platform. */
export type Comp = {
  tier: 'plus' | 'pro'
  reason: string
  by: string
  /** Ends when a paid subscription at this tier or higher starts. */
  trial?: boolean
}

/** The effective tier and any operational comp on a named space. */
export type SpaceComp = {
  space: string
  tier: 'free' | 'plus' | 'pro' | null
  comp: Comp | null
}
