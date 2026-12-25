/** One message of a support thread as a conversation's line. @module */
import { createElement as h, type ReactNode } from 'react'
import { Transcript } from '@yaks/ui/parts'
import type { Line } from '@yaks/ux/conversation'

/** The reader's own message at the right; one `from` somebody else at the
 * left, under their name. `more` goes under it. */
export let line = (
  id: string,
  words: ReactNode,
  at: string | null,
  from?: string,
  more?: ReactNode,
): Line => ({
  id,
  at: at ?? undefined,
  node: h(
    Transcript.Entry,
    { mod: from ? 'other' : 'theirs' },
    h(Transcript.Bubble, null, words),
    h(Transcript.Meta, null, from ?? 'You'),
    more,
  ),
})
