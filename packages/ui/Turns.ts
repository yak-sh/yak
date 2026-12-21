/**
 * A stretch of a conversation, in order: each `Turns.Turn` is `Who` said it
 * and `Text`, what they said (as much of it as the caller keeps). `Turn-on` is
 * the one the page is about, lit; `Turn-quiet` is one that is not prose (a
 * tool called, what it answered), muted. `Turns.More` says what came before or
 * after and was left out. When a turn has an address, the arrow beside
 * the sender opens it.
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import { createElement as h } from 'react'
import { block, type Part, type Props } from './el.ts'
import type { Colors, Specimen } from './theme.ts'

let Base = block('div', 'Turns', {
  Turn: 'div',
  By: 'span',
  Who: 'span',
  Open: 'a',
  Text: 'div',
  More: 'div',
})
let { Who: Sender, By, Open } = Base

/** A stretch of a conversation. */
export let Turns: Part & Record<'Turn' | 'Who' | 'Text' | 'More', Part> = Object
  .assign(Base, {
    Who: ({ href, ...props }: Props) => {
      let sender = h(Sender, {
        ...props,
        mod: href ? [props.mod, 'beside'].flat() : props.mod,
      })
      return href
        ? h(
          By,
          {},
          sender,
          h(Open, {
            href,
            'aria-label': 'Open turn',
            'data-tip': 'Open turn',
          }, '↗'),
        )
        : sender
    },
  })

/** What it is, in a line. */
export let description =
  'A stretch of a conversation: who said each turn, and what.'

/** Each turn a line of its own, who first; the lit one bold, a quiet one
 * muted. */
export let sheet = (c: Colors): Sheet => ({
  Turns: { gap: true },
  Turns_Turn: { block: true, spaced: true, row: true },
  'Turns_Turn-on': { bold: true },
  'Turns_Turn-quiet': { fg: c.muted },
  Turns_By: { row: true, width: 10 },
  Turns_Who: { fg: c.who, width: 10, ellipsis: true },
  'Turns_Who-beside': { width: 8 },
  Turns_Open: { fg: c.muted, width: 2 },
  Turns_Text: { grow: true, wrap: true },
  Turns_More: { fg: c.muted },
})

let { Turn, Who, Text, More } = Turns
let turn = (who: string, text: string, mod?: string) =>
  h(
    Turn,
    { mod, id: mod == 'on' ? 'turn' : undefined },
    h(Who, { href: mod == 'on' ? undefined : '#turn' }, who),
    h(Text, {}, text),
  )

/** Three turns, the middle one lit, and a quiet one. */
export let specimens = (): Specimen[] => [
  [
    'Turns, Turn, Who, Text, Turn-on, Turn-quiet, More',
    h(
      Turns,
      {},
      h(More, {}, '12 before'),
      turn('agent', 'The port runs; here is what is new since yesterday.'),
      turn(
        'Alex',
        "i'm talking about you porting endpoints i don't want!",
        'on',
      ),
      turn('agent', 'ran graph_query', 'quiet'),
      turn('agent', "You're right, and I was answering the wrong complaint."),
    ),
  ],
]
