// Which transcript entries are a person's own words. Every entry with words is
// one of the transcript's kinds (./README.md "Storage model"); a person's words
// are the entries that are none of the others.

import type { Bundle, Comp } from '@yaks/graph'

/** What a transcript's kinds are that are none of the person's words. */
export let NOT_INPUT = [
  'operator_stopped',
  'output',
  'result',
  'refusal',
  'exception',
  'notice',
  'task_context',
  'tool_context',
  'read_context',
  'failed',
  'stop',
  'interrupted',
  'call',
  'reasoning',
  'ask',
  'prompt',
  'tool_progress',
]

/** A person's own words: an entry with words that is none of the other
 * kinds. */
export let theirs = (b: Bundle): boolean =>
  !!(b.content as Comp | undefined)?.body && !NOT_INPUT.some((c) => b[c])
