/** The controls that stay available while the conversation's page moves. @module */
import { createElement as h, Fragment } from 'react'
import { Card } from '@yaks/ui/parts'

export let VoiceControls = ({ operator }: { operator: string }) =>
  h(
    'template',
    { 'data-call-controls': '' },
    h(
      Card,
      {
        className: 'VoiceCall',
        'aria-label': 'Voice call',
        title: operator,
        titleAs: 'strong',
        subtitle: h(
          Fragment,
          null,
          h(
            'span',
            {
              role: 'status',
              className: 'VoiceCall_Status',
              'data-call-status': '',
            },
            'Connecting…',
          ),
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
          // Shown once the browser's own connection to the model is made,
          // which carries what the caller shares.
          h(Card.Action, {
            key: 'camera',
            type: 'button',
            'data-call-camera': '',
            'aria-pressed': 'false',
            hidden: true,
          }, 'Camera'),
          h(Card.Action, {
            key: 'screen',
            type: 'button',
            'data-call-screen': '',
            'aria-pressed': 'false',
            hidden: true,
          }, 'Share screen'),
          h(Card.Action, {
            key: 'end',
            type: 'button',
            'data-call-end': '',
          }, 'End'),
        ],
        empty: true,
      },
      // What the caller must do, kept until they act: the status above is
      // a single short line that every change of state rewrites.
      h('p', {
        className: 'VoiceCall_Note',
        role: 'alert',
        'data-call-note': '',
        hidden: true,
      }),
      h('video', {
        className: 'VoiceCall_View',
        'data-call-view': '',
        'aria-label': 'What the Operator sees',
        autoPlay: true,
        muted: true,
        playsInline: true,
        hidden: true,
      }),
    ),
  )
