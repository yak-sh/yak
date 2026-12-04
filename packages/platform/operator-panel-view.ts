/** The frame around an app's Operator conversation. @module */
import { createElement as h, type ReactNode } from 'react'
import { Button, Chip, ErrorNotice, Icon, Modal, Notice } from '@yaks/ui/parts'
import { EntityPopup } from '@yaks/ux/entity-popup'
import { closeIcon } from '@yaks/ui/modal-head'

export let panelStyles: string = `
body.OperatorPanel { display: block; margin: 0; padding: 0; height: 100dvh; }
.OperatorPanel_Main { height: 100%; min-height: 0; max-width: none; padding: 0; text-align: start; }
.OperatorPanel_Chat { height: 100%; display: flex; flex-direction: column; overflow: hidden; }
.OperatorPanel_Chat { --panel-gutter: 1rem; }
.OperatorPanel_Header {
  flex: none;
  border-bottom: 1px solid var(--line);
  padding: .5rem .5rem .5rem var(--panel-gutter);
}
.OperatorPanel_App { flex-basis: 100%; }
.OperatorPanel_History {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  padding: .75rem var(--panel-gutter);
}
.OperatorPanel_Empty { margin: 0; }
.OperatorPanel_Write { flex: none; padding-bottom: env(safe-area-inset-bottom); }
.OperatorPanel_Write > :not([data-ask]) { margin-inline: var(--panel-gutter); }
.OperatorPanel_Context {
  display: flex;
  align-items: center;
  max-width: 100%;
  gap: .25rem;
  padding-bottom: 1.25rem;
}
.OperatorPanel_Context[hidden] { display: none; }
.OperatorPanel_PageTitle { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
.OperatorPanel_ContextFold { min-width: 0; }
.OperatorPanel_ContextInfo { max-height: 10rem; overflow: auto; }
.OperatorPanel_ContextData { font: inherit; white-space: pre-wrap; }
.OperatorPanel_Preview { max-width: 100%; margin-block-end: .25rem; border-radius: .5rem; }
.OperatorPanel_Preview[hidden] { display: none; }
.OperatorPanel_Problem { padding: 1rem; }
.OperatorPanel_History > .OperatorPanel_Problem { padding: 0; }
.OperatorPanel_Problem[hidden] { display: none; }
.OperatorPanel_Actions { display: flex; flex-wrap: wrap; align-items: center; gap: .75rem; }
/* The panel has no entry menu, so its lines keep no room for one. */
.OperatorPanel .Transcript_Meta-actions { display: none; }
.OperatorPanel .Transcript_Entry-actions { padding-inline-end: 0; }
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
  operator: string
  title: string
  chat: string
  content: ReactNode
  composer: ReactNode
}

/** The same conversation and message box, with room for the page chip. */
export let panelView = (
  { operator, title, chat, content, composer }: PanelView,
) =>
  h(
    'section',
    { className: 'OperatorPanel_Chat', 'aria-label': 'Operator chat' },
    h(EntityPopup, null),
    h(Modal.Head, {
      as: 'header',
      className: 'OperatorPanel_Header',
      title: operator,
      subtitle: h('a', {
        href: chat,
        className: 'OperatorPanel_App',
        target: '_blank',
        rel: 'noopener noreferrer',
        title: 'Open in Operator chat',
      }, title),
      close: { 'data-panel-close': '' },
    }),
    h(
      'div',
      { className: 'OperatorPanel_History', id: 'panel-history' },
      panelProblem(false, chat),
      h('div', { 'data-conversation': '', hidden: true }, content),
      h(
        'p',
        { className: 'OperatorPanel_Empty', 'data-panel-empty': '' },
        `No messages about ${title} yet.`,
      ),
    ),
    h(
      'div',
      { className: 'OperatorPanel_Write' },
      h(
        'div',
        {
          className: 'OperatorPanel_Context',
          'data-panel-context': '',
          hidden: true,
        },
        h(
          'details',
          {
            className: 'OperatorPanel_ContextFold',
            'data-panel-context-fold': '',
          },
          h(Chip, {
            as: 'summary',
            className: 'OperatorPanel_PageTitle',
            'data-panel-title': '',
            title: 'View page context',
          }),
          h(
            'div',
            { className: 'OperatorPanel_ContextInfo' },
            h('pre', {
              className: 'OperatorPanel_ContextData',
              'data-panel-detail': '',
            }),
            h('img', {
              className: 'OperatorPanel_Preview',
              'data-panel-preview': '',
              alt: 'Snapshot of the page',
              hidden: true,
            }),
          ),
        ),
        h(Button, {
          type: 'button',
          mod: 'quiet',
          'data-panel-remove': '',
          'aria-label': 'Remove page context',
          title: 'Remove page context',
        }, h(Icon, { of: closeIcon })),
      ),
      h(Notice, {
        'data-panel-status': '',
        role: 'status',
      }),
      h('div', { 'data-ask': '' }, composer),
    ),
  )
