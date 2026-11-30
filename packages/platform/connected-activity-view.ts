import { createElement as h } from 'react'
import { Disclosure, Fold } from '@yaks/ux/conversation'

/** The Operator's conversation panel keeps this fold with its other work. */
export let ConnectedAgents = () =>
  h(Disclosure, {
    className: 'ConnectedAgents',
    summary: 'Connected agents',
    children: h(
      'div',
      { 'data-connected-agents': '' },
      h('p', null, 'Loading activity…'),
    ),
  })

/** The same disclosure used for the Operator's tool steps and outside chats. */
export let ConnectedConversation = () =>
  h(Fold, {
    mod: 'quiet',
    className: 'ConnectedConversation',
    summary: h('span', { 'data-connected-name': '' }),
    children: h('ol', { className: 'Rows', 'data-connected-steps': '' }),
  })
