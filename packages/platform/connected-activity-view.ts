import { createElement as h } from 'react'
import { Glyph, More } from '@yaks/ui/parts'
import { Disclosure } from '@yaks/ux/conversation'

/** The Operator's conversation panel keeps this fold with its other work. */
export let ConnectedAgents = () =>
  h(Disclosure, {
    className: 'ConnectedAgents',
    summary: 'Connected agents',
    children: h(
      'div',
      { 'data-connected-agents': '' },
      h('p', { className: 'ConnectedAgents_Status' }, 'Loading activity…'),
    ),
  })

let part = (tag: string, name: string, field: string) =>
  h(tag, { className: name, [`data-connected-${field}`]: '' })

export let ConnectedConversation = () =>
  h(
    More,
    { className: 'ConnectedConversation' },
    h(
      More.Summary,
      { className: 'ConnectedConversation_Summary' },
      part('strong', 'ConnectedConversation_Name', 'name'),
      part('time', 'ConnectedConversation_Age', 'age'),
      part('span', 'ConnectedConversation_Latest', 'latest'),
    ),
    h('ol', {
      className: 'ConnectedConversation_Steps',
      'data-connected-steps': '',
      role: 'list',
    }),
  )

/** What a call did, drawn as its step's icon word: the same glyph an
 * Operator step of the same tool wears. */
export let ConnectedAction = ({ icon }: { icon: string }) =>
  h(Glyph, { of: icon })

export let ConnectedCall = () =>
  h(
    'li',
    { className: 'ConnectedCall' },
    h(
      More,
      null,
      h(
        More.Summary,
        { className: 'ConnectedCall_Summary' },
        part('time', 'ConnectedCall_Time', 'time'),
        part('span', 'ConnectedCall_Icon', 'icon'),
        part('span', 'ConnectedCall_Action', 'action'),
        h('a', {
          className: 'ConnectedCall_Target',
          'data-connected-target': '',
          target: '_blank',
          rel: 'noopener',
        }),
        part('span', 'ConnectedCall_Result', 'result'),
      ),
      h(
        More.Body,
        { className: 'ConnectedCall_Body' },
        part('code', 'ConnectedCall_Tool', 'tool'),
        part('span', 'ConnectedCall_Details', 'details'),
      ),
    ),
    part('div', 'ConnectedCall_Viewer', 'viewer'),
  )
