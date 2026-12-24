import { createElement as h, type ReactNode } from 'react'
import { Glyph, More, Rows } from '@yaks/ui/parts'
import { Disclosure } from '@yaks/ux/conversation'

/** The Operator's conversation panel keeps this fold with its other work. */
export let ConnectedAgents = (): ReactNode =>
  h(Disclosure, {
    className: 'ConnectedAgents',
    summary: 'Connected agents',
    children: h(
      Rows,
      { 'data-connected-agents': '' },
      h(Rows.Note, null, 'Loading activity…'),
    ),
  })

let field = (name: string, className?: string) => ({
  className,
  [`data-connected-${name}`]: '',
})

export let ConnectedConversation = (): ReactNode =>
  h(
    Rows.Item,
    null,
    h(
      More,
      { mod: 'row', className: 'ConnectedConversation' },
      h(
        More.Summary,
        null,
        h(
          Rows.Main,
          { as: 'span' },
          h(Rows.Name, field('name', 'ConnectedConversation_Name')),
          h(Rows.Meta, field('latest')),
        ),
        h(
          Rows.Status,
          { as: 'span' },
          h('time', field('age', 'ConnectedConversation_Age')),
        ),
      ),
      h(Rows, {
        as: 'ol',
        mod: 'nested',
        'data-connected-steps': '',
        role: 'list',
      }),
    ),
  )

/** What a call did, drawn as its step's icon word: the same glyph an
 * Operator step of the same tool wears. */
export let ConnectedAction = ({ icon }: { icon: string }): ReactNode =>
  h(Glyph, { of: icon })

export let ConnectedCall = (): ReactNode =>
  h(
    Rows.Item,
    { as: 'li', className: 'ConnectedCall' },
    h(
      More,
      { mod: 'row' },
      h(
        More.Summary,
        null,
        h(Rows.Mark, { as: 'span', 'data-connected-icon': '' }),
        h(
          Rows.Main,
          { as: 'span' },
          h(Rows.Name, field('action')),
          h(
            Rows.Meta,
            null,
            h('time', field('time', 'ConnectedCall_Time')),
            ' ',
            h('a', {
              'data-connected-target': '',
              target: '_blank',
              rel: 'noopener',
            }),
          ),
        ),
        h(
          Rows.Status,
          { as: 'span', ...field('status', 'ConnectedCall_Result') },
          h(Rows.Meta, { mod: 'line', 'data-connected-result': '' }),
        ),
      ),
      h(
        More.Body,
        { className: 'ConnectedCall_Body' },
        h('code', field('tool', 'ConnectedCall_Tool')),
        h('span', field('details')),
      ),
    ),
    h('div', field('viewer', 'ConnectedCall_Viewer')),
  )
