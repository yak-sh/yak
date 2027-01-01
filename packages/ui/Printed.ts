/**
 * A text as a model is given it, in its parts, with a margin beside each:
 * `<Printed><Printed.Sheet>` holds `Printed.Part`s, each its `Prose` (formatted on a sheet) or `Text` (verbatim, in the code face) and its `Margin` (what a page
 * says about that part, in the page's own type: its cost, where it came
 * from, its controls). The sheet runs unbroken down the text column, so the
 * printed words read as one document and nothing in the margin reads as part
 * of it. Each line of a margin is a `Fact`; `Fact-why`, the context a part
 * was written in, is cut to a few lines. A `Rule` is a separator the text
 * itself prints.
 *
 * Under a part's text, a `Proposal` holds a change waiting to be made to it
 * (a `Diff`, or the words of a new one), marked apart from what is printed
 * now. `Part-pending` marks a part with one, `Part-gone` a part a proposal
 * takes out. A `Line` is one printed line naming something not printed in
 * full: pressed, it opens its `Peek`, what it names, shown as not given.
 * `Line-open` is one open.
 *
 * At a phone's width the margin sits over its part, outside the sheet.
 *
 * @module
 */

import { toggle } from './DisclosureMark.ts'
import type { Sheet as Styles } from './sheet.ts'
import { createElement as h } from 'react'
import { block, type Part } from './el.ts'
import type { Colors, Specimen } from './theme.ts'
import { Diff } from './Diff.ts'
import { Body } from './Body.ts'

/** A printed text, in parts, each with its margin. */
export let Printed:
  & Part
  & Record<
    | 'Sheet'
    | 'Part'
    | 'Text'
    | 'Prose'
    | 'Margin'
    | 'Fact'
    | 'Rule'
    | 'Proposal'
    | 'Line'
    | 'Peek'
    | 'Label',
    Part
  > = block('div', 'Printed', {
    Sheet: 'div',
    Part: 'section',
    Text: 'pre',
    Prose: Body,
    Margin: 'aside',
    Fact: 'span',
    Rule: Body.Rule,
    Proposal: 'div',
    Line: 'button',
    Peek: 'div',
    Label: 'span',
  })

let Prose = Printed.Prose
Printed.Line = toggle(Printed.Line)
Printed.Prose = (props) => h(Prose, { ...props, mod: 'flow' })

/** What it is, in a line. */
export let description =
  'A text as a model is given it, in parts on one sheet, each with a margin of what a page says about it.'

/** A terminal prints the text as it is, the margin muted and indented under
 * it, a rule and a line not given dim, and a part a proposal takes out
 * struck through. */
export let sheet = (c: Colors): Styles => ({
  Printed: { gap: true },
  Printed_Sheet: { gap: true },
  Printed_Part: { block: true },
  Printed_Text: { fg: c.text },
  Printed_Prose: { fg: c.text },
  Printed_Margin: { fg: c.muted, indent: 2 },
  Printed_Fact: { block: true, spaced: true },
  Printed_Rule: { fg: c.dim },
  'Printed_Part-gone': { strike: true, dim: true },
  Printed_Proposal: { fg: c.accent, indent: 2 },
  Printed_Line: { fg: c.text, block: true },
  Printed_Peek: { fg: c.muted, indent: 2 },
  Printed_Label: { fg: c.caution, italic: true },
})

let {
  Sheet,
  Part: P,
  Text,
  Prose: Formatted,
  Margin,
  Fact,
  Rule,
  Proposal,
  Line,
  Peek,
  Label,
} = Printed

let margin = (cost: string, from: string) =>
  h(
    Margin,
    {},
    h(Fact, {}, h('strong', {}, cost)),
    h(Fact, {}, from),
    h(Fact, { mod: 'why' }, 'Said when an agent pasted the book into a brief.'),
  )

/** A persona's own words, a document it says in full with an edit proposed,
 * one a proposal takes out, and its Reads, one of them open. */
export let specimens = (): Specimen[] => [
  [
    'Printed, its parts',
    h(
      Printed,
      {},
      h(
        Sheet,
        {},
        h(
          P,
          {},
          h(
            Formatted,
            {},
            h(Body.Heading, {}, 'Graph common persona'),
            h(Body.Paragraph, {}, 'One graph, many doors.'),
            h(
              Body.Unordered,
              {},
              h(
                Body.Item,
                {},
                h(Body.Link, { href: '/Q-81' }, 'Stack'),
                h(Body.Unordered, {}, h(Body.Item, {}, 'Plugin')),
              ),
            ),
          ),
          margin('12 tokens', 'its own words'),
        ),
        h(Rule, {}),
        h(
          P,
          { mod: 'pending' },
          h(
            Text,
            {},
            '# M-58 Prompting an agent\n\nName what to attend to.\nDo not paste the book.',
          ),
          h(
            Proposal,
            {},
            h(Label, {}, 'Proposed'),
            h(Diff, {
              before: 'Name what to attend to.\nDo not paste the book.',
              after: 'Name what to attend to, not the book.',
            }),
          ),
          margin('19 tokens', 'M-58, the owner’s words'),
        ),
        h(Rule, {}),
        h(
          P,
          { mod: 'gone' },
          h(Text, {}, '# M-4522 A rule nobody needs\n\nSay it twice.'),
          margin('11 tokens', 'proposed out'),
        ),
        h(Rule, {}),
        h(
          P,
          {},
          h(
            Text,
            {},
            '## Reads\n\nNamed here, not carried — ask the graph for one by id.',
          ),
          h(Line, { type: 'button' }, '- M-37867 yaks.app stays open source'),
          h(
            Line,
            { type: 'button', mod: 'open' },
            '- M-17879 Backups',
          ),
          h(
            Peek,
            {},
            h(Label, {}, 'Not given: an agent sees only the title'),
            'Back up the graph with bin/backup.',
          ),
          margin('2 Reads', 'by title only'),
        ),
      ),
    ),
  ],
]
