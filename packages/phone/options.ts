import type { Observe } from '@yaks/outside'

/** What a config passes to @yaks/phone: which lent texter sends, by name
 * (`stash` keeps texts in memory), and where the owner's copies go. */
export type Options = {
  sender?: { via: string }
  /** the owner's addresses: the first is sent a copy of every text
   * (./copy.ts), as @yaks/mail's `bcc` is sent every letter */
  copy?: string[]
  /** the address the copies are letters from */
  copyFrom?: string
}

/** Provider selection and credentials, passed to that provider's factory. */
export type Transport = {
  via: string
  key?: string
  profile?: string
  user?: string
  number?: string
  tollFree?: boolean
  /** the kinds of number a provider that sells them sells here */
  sells?: ('local' | 'toll_free')[]
  /** the provider's application whose webhook hears calls here: a number
   * bought with no route for its calls is put on it */
  calls?: string
  /** the carrier profile for held numbers’ outbound softphone calls */
  outbound?: string
  api?: string
  /** the only API methods a person's own account may be asked, as the
   * integration they connected it through lists them (@yaks/connections
   * `Integration.methods`) */
  methods?: string[]
  fetch?: typeof fetch
  /** hears how the provider answers (@yaks/outside) */
  observe?: Observe
}
