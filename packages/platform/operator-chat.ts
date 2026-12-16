/** A visitor's conversation in an app. The server chooses the thread from
 * the current visitor, app and agent. Nothing here opens a member's chat.
 * @module
 */
import {
  createElement as h,
  type JSX,
  useEffect,
  useRef,
  useState,
} from 'react'
import { browserDrafts } from '@yaks/draft/browser'
import type { Bundle } from '@yaks/graph'
import { mint } from '@yaks/graph/identity'
import { Markdown, safeHref } from '@yaks/markdown'
import { Button, Card, ErrorNotice, Notice, Transcript } from '@yaks/ui/parts'
import {
  type Chat,
  Conversation,
  conversationAt,
  type ConversationOptions,
  useConversation,
} from '@yaks/ux/conversation'

export type OperatorChatProps = ConversationOptions & {
  placeholder?: string
  className?: string
}

let transcript = ({ id, from, text, at, link }: Chat['lines'][number]) => ({
  id,
  at,
  node: from == 'user' ? h(Transcript.Bubble, {}, text) : h(
    Transcript.Reply,
    {},
    link && safeHref(link)
      ? h(Button, { href: link }, text)
      : h(Markdown, { source: text }),
  ),
})

let Thread = (
  { placeholder, className, ...options }: OperatorChatProps,
) => {
  let { chat, problem, pending, send, refresh } = useConversation(options)
  let [view, change] = useState<Bundle>()
  let pane = useRef<HTMLElement>(null)
  let [drafts, write] = useState<ReturnType<typeof browserDrafts>>()

  useEffect(() => {
    // Keep typing private even when the app's store is open for anyone to read.
    let desk = browserDrafts(null, 'operator-chat')
    write(desk)
    return () => desk.close()
  }, [])

  let name = chat?.agent || options.agent || 'Operator'
  let words = problem?.message ?? chat?.error
  return h(
    Card,
    {
      className,
      'data-private': '',
      title: name,
      actions: problem?.retry && h(Card.Action, {
        type: 'button',
        onClick: refresh,
      }, 'Retry'),
    },
    chat && drafts
      ? [
        chat.lines.length > 0 && h(
          Transcript.History,
          {
            key: 'history',
            elRef: pane,
            role: 'log',
            'aria-label': 'Conversation',
            style: { maxBlockSize: 'min(50dvh, 30rem)' },
          },
          h(Conversation, {
            pane: () => pane.current,
            fitViewport: false,
            reserveActivity: false,
            e: view ?? { entity: { eid: conversationAt('app', chat.thread) } },
            onChange: change,
            lines: chat.lines.map(transcript),
          }),
        ),
        words && h(ErrorNotice, { key: 'error' }, words),
        h(Conversation.Box, {
          key: chat.thread,
          drafts,
          place: chat.thread,
          name: 'say',
          mod: 'inline',
          placeholder: placeholder || `Message ${name}…`,
          words: (body) => ({ entity: { eid: mint() }, content: { body } }),
          onSend: async ({ content }) => {
            let { body } = content as { body: string }
            if (await send(body) && drafts.text(chat.thread) == body) {
              await drafts.spend(chat.thread)
            }
          },
          onStop: () => {},
          sending: pending || chat.busy,
          said: problem
            ? undefined
            : chat.busy
            ? `${name} is working…`
            : pending
            ? 'Sending…'
            : undefined,
        }),
      ]
      : problem?.signIn
      ? h(Button, { href: problem.signIn }, 'Sign in to chat')
      : problem
      ? h(ErrorNotice, {}, words)
      : h(Notice, { role: 'status' }, 'Loading conversation…'),
  )
}

/** Embed with `<OperatorChat />`. Changing agent opens a separate conversation. */
export let OperatorChat = (props: OperatorChatProps): JSX.Element =>
  h(Thread, { ...props, key: props.agent ?? '' })
