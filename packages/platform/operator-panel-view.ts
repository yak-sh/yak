/** The frame around an Operator conversation beside a page: an app's
 * thread, or the person's whole conversation beside a tab they lend. @module */
import { createElement as h, type ReactNode } from 'react'
import {
  Button,
  ErrorNotice,
  IconButton,
  Notice,
  State,
  Surface,
} from '@yaks/ui/parts'
import { EntityPopup } from '@yaks/ux/entity-popup'
import { LightboxShell } from '@yaks/ux/lightbox'
import { closeIcon } from '@yaks/ui/modal-head'

export let panelStyles: string = `
body.OperatorPanel { display: block; margin: 0; padding: 0; height: 100dvh; }
.OperatorPanel_Main { height: 100%; min-height: 0; max-width: none; padding: 0; text-align: start; }
.OperatorPanel_Chat { position: relative; height: 100%; display: flex; flex-direction: column; overflow: hidden; timeline-scope: --under; }
.OperatorPanel_Chat { --panel-gutter: 1rem; }
/* The panel has no head: what closes it floats over the conversation's
   top corner. The conversation's foot keeps clear of the yak that sits on
   the box. */
.OperatorPanel_Close { position: absolute; z-index: 1; top: .5rem; right: .5rem; }
.OperatorPanel_History {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  scroll-timeline: --under block;
  padding: .75rem var(--panel-gutter) 2.75rem;
}
.OperatorPanel_Empty { margin: 0; }
.OperatorPanel_Write { flex: none; padding-bottom: env(safe-area-inset-bottom); }
.OperatorPanel_Problem { padding: 1rem; }
.OperatorPanel_History > .OperatorPanel_Problem { padding: 0; }
.OperatorPanel_Problem[hidden] { display: none; }
.OperatorPanel_Actions { display: flex; flex-wrap: wrap; align-items: center; gap: .75rem; }
/* Beside a tab in the yaks.app extension: the space it talks in, and how its
   connection stands, ruled off while the conversation is scrolled under it
   (Surface.Bar). Chrome's side panel closes it. */
.OperatorPanel_Head { flex: none; z-index: 1; display: flex; align-items: center; gap: .5rem; min-height: 2.75rem; padding: .25rem var(--panel-gutter); }
.OperatorPanel_Head > :first-child { min-width: 0; }
.OperatorPanel_Link { margin-inline-start: auto; white-space: nowrap; }
.OperatorPanel_Link.State-positive > :not(.Dot) { display: none; }
`

/** What the panel says in place of the chat, and the one press it offers:
 * Sign in, or Retry beside the chat on yaks.app. */
export let panelProblem = (
  why: 'signin' | 'signedout' | 'connect',
  chat?: string,
) =>
  h(
    'div',
    {
      className: 'OperatorPanel_Problem',
      'data-panel-problem': '',
      hidden: !!chat,
    },
    why == 'signedout'
      ? h(Notice, null, 'Sign in to yaks.app to talk with your Operator here.')
      : h(
        ErrorNotice,
        null,
        why == 'signin'
          ? 'The chat session ended. Sign in to continue.'
          : 'Chat could not connect. Try again.',
      ),
    h(
      'div',
      { className: 'OperatorPanel_Actions' },
      h(
        Button,
        {
          type: 'button',
          'data-panel-retry': '',
          mod: why == 'signedout' && 'go',
        },
        why == 'connect' ? 'Retry' : 'Sign in',
      ),
      why == 'connect' && h('a', {
        'data-panel-fallback': '',
        href: chat,
        hidden: !chat,
        target: '_blank',
        rel: 'noopener noreferrer',
      }, 'Open Operator chat on yaks.app'),
    ),
  )

export type PanelView = {
  /** what it says while the conversation holds no message */
  empty: string
  chat: string
  /** the conversation as the server drew it, HTML the page hydrates over */
  conversation: string
  composer: ReactNode
  /** whether it draws its own close; Chrome's side panel has one already */
  closable?: boolean
  /** the space picker, beside a tab in the yaks.app extension, over which
   * the panel says how its connection stands */
  space?: ReactNode
}

/** How the panel's connection stands, in a word beside a dot: only the dot
 * while it is connected. */
export let panelLink = (connected: boolean) => ({
  mod: connected ? 'positive' : 'caution',
  title: connected ? 'Connected' : 'Reconnecting…',
})

/** The same conversation and message box, and what closes it. The app it
 * sits over goes with every message as its context, so the panel names it
 * only in its box's placeholder. */
export let panelView = (
  { empty, chat, conversation, composer, closable = true, space }: PanelView,
) =>
  h(
    'section',
    { className: 'OperatorPanel_Chat', 'aria-label': 'Operator chat' },
    h(EntityPopup, null),
    h(LightboxShell, null),
    space &&
      h(
        Surface.Bar,
        { as: 'div', className: 'OperatorPanel_Head' },
        space,
        h(
          State,
          {
            ...panelLink(true),
            className: 'OperatorPanel_Link',
            role: 'status',
            'data-panel-link': '',
          },
          panelLink(true).title,
        ),
      ),
    closable && h(IconButton, {
      of: closeIcon,
      label: 'Close',
      className: 'OperatorPanel_Close',
      'data-panel-close': '',
    }),
    h(
      'div',
      { className: 'OperatorPanel_History', id: 'panel-history' },
      panelProblem('connect', chat),
      // The box holds the drawing itself, as the page hydrates it.
      h('div', {
        'data-conversation': '',
        hidden: true,
        dangerouslySetInnerHTML: { __html: conversation },
      }),
      h(
        'p',
        { className: 'OperatorPanel_Empty', 'data-panel-empty': '' },
        empty,
      ),
    ),
    h('div', { className: 'OperatorPanel_Write', 'data-ask': '' }, composer),
  )
