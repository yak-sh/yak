/** The controls that stay available while the conversation's page moves. @module */
import { createElement as h, Fragment } from 'react'
import { Card } from '@yaks/ui/parts'

export let VoiceControls = ({ operator }: { operator: string }) =>
  h(
    'template',
    { 'data-call-controls': '' },
    h(Card, {
      className: 'VoiceCall',
      'aria-label': 'Voice call',
      title: operator,
      titleAs: 'strong',
      subtitle: h(
        Fragment,
        null,
        h('span', { role: 'status', 'data-call-status': '' }, 'Connecting…'),
        h('meter', {
          className: 'VoiceCall_Level',
          'aria-label': 'Microphone level',
          min: 0,
          max: 1,
          value: 0,
        }),
      ),
      actions: [
        h(Card.Action, {
          key: 'mute',
          type: 'button',
          'data-call-mute': '',
          'aria-pressed': 'false',
          disabled: true,
        }, 'Mute'),
        h(Card.Action, {
          key: 'end',
          type: 'button',
          'data-call-end': '',
        }, 'End'),
      ],
      empty: true,
    }),
  )
