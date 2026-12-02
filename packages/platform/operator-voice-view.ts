/** The controls that stay available while the conversation's page moves. @module */
import { createElement as h } from 'react'
import { Button, Card } from '@yaks/ui/parts'

export let VoiceControls = ({ operator }: { operator: string }) =>
  h(
    'template',
    { 'data-call-controls': '' },
    h(
      Card,
      { as: 'section', className: 'VoiceCall', 'aria-label': 'Voice call' },
      h(
        'div',
        { className: 'VoiceCall_Detail' },
        h('strong', null, operator),
        h('span', {
          className: 'VoiceCall_Status',
          role: 'status',
          'data-call-status': '',
        }, 'Connecting…'),
      ),
      h('meter', {
        className: 'VoiceCall_Level',
        'aria-label': 'Microphone level',
        min: 0,
        max: 1,
        value: 0,
      }),
      h(Button, {
        type: 'button',
        className: 'VoiceCall_Control',
        'data-call-mute': '',
        'aria-pressed': 'false',
        disabled: true,
      }, 'Mute'),
      h(Button, {
        type: 'button',
        className: 'VoiceCall_Control',
        mod: 'danger',
        'data-call-end': '',
      }, 'End'),
    ),
  )
