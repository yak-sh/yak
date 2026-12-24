import { createElement as h } from 'react'
import type { Bundle, Comp } from '@yaks/graph'
import { recalledItems } from '@yaks/memory/earlier'
import { Rows, StepLabel } from '@yaks/ui/parts'
import { type Said, step } from '@yaks/session/conversation'

export let RECALL_SOURCE = 'operator:earlier'

let recalled = (b: Bundle) =>
  (b.prompt as Comp | undefined)?.source == RECALL_SOURCE
    ? recalledItems(String((b.content as Comp | undefined)?.body ?? ''))
    : []

/** What automatic recall brought to a turn, as a quiet list of excerpts:
 * evidence beside the words, never items to open or act on. */
export let remembered = (b: Bundle): Said | null => {
  let items = recalled(b)
  if (!items.length) return null
  let n = items.length
  let text = `Remembered ${n} earlier ${n == 1 ? 'item' : 'items'}`
  return {
    is: 'step',
    preview: h(StepLabel, { icon: 'remember' }, text),
    text: [text, ...items.map((item) => item.text)].join('\n\n'),
    node: step(
      'remember',
      text,
      '',
      h(
        Rows,
        { mod: 'quiet' },
        items.map(({ id, text }) => h(Rows.Item, { key: id }, text)),
      ),
    ),
  }
}
