/** The frame around an Operator conversation beside a page: an app's
 * thread, or the person's whole conversation beside a tab they lend. @module */
import { createElement as h, type ReactNode } from 'react'
import { Button, ErrorNotice, IconButton } from '@yaks/ui/parts'
import { EntityPopup } from '@yaks/ux/entity-popup'
import { LightboxShell } from '@yaks/ux/lightbox'
import { closeIcon } from '@yaks/ui/modal-head'

export let panelStyles: string = `
body.OperatorPanel { display: block; margin: 0; padding: 0; height: 100dvh; }
.OperatorPanel_Main { height: 100%; min-height: 0; max-width: none; padding: 0; text-align: start; }
.OperatorPanel_Chat { position: relative; height: 100%; display: flex; flex-direction: column; overflow: hidden; }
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
  padding: .75rem var(--panel-gutter) 2.75rem;
}
.OperatorPanel_Empty { margin: 0; }
.OperatorPanel_Write { flex: none; padding-bottom: env(safe-area-inset-bottom); }
.OperatorPanel_Problem { padding: 1rem; }
.OperatorPanel_History > .OperatorPanel_Problem { padding: 0; }
.OperatorPanel_Problem[hidden] { display: none; }
.OperatorPanel_Actions { display: flex; flex-wrap: wrap; align-items: center; gap: .75rem; }
`

export let panelProblem = (signIn: boolean, chat?: string) =>
  h(
    'div',
    {
      className: 'OperatorPanel_Problem',
      'data-panel-problem': '',
      hidden: !!chat,
    },
    h(
      ErrorNotice,
      null,
      signIn
        ? 'The chat session ended. Sign in to continue.'
        : 'Chat could not connect. Try again.',
    ),
    h(
      'div',
      { className: 'OperatorPanel_Actions' },
      h(
        Button,
        { type: 'button', 'data-panel-retry': '' },
        signIn ? 'Sign in' : 'Retry',
      ),
      !signIn && h('a', {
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
}

/** The same conversation and message box, and what closes it. The app it
 * sits over goes with every message as its context, so the panel names it
 * only in its box's placeholder. */
export let panelView = (
  { empty, chat, conversation, composer, closable = true }: PanelView,
) =>
  h(
    'section',
    { className: 'OperatorPanel_Chat', 'aria-label': 'Operator chat' },
    h(EntityPopup, null),
    h(LightboxShell, null),
    closable && h(IconButton, {
      of: closeIcon,
      label: 'Close',
      className: 'OperatorPanel_Close',
      'data-panel-close': '',
    }),
    h(
      'div',
      { className: 'OperatorPanel_History', id: 'panel-history' },
      panelProblem(false, chat),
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
