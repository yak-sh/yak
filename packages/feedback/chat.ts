/** The review before sending and the conversation that follows. @module */
import { createElement as h, Fragment, type ReactNode } from 'react'
import type { Bundle } from '@yaks/graph'
import { Button, Check, Dock, Form, More, Transcript } from '@yaks/ui/parts'
import type { Drafts } from '@yaks/ux'
import { Conversation, type Line } from '@yaks/ux/conversation'
import type { FeedbackThread } from './browser.ts'
import type { Page } from './page.ts'

type View = {
  drafts: Drafts
  place: string
  page?: Page
  current?: FeedbackThread
  audience: string
  loading: boolean
  sending: boolean
  failure: string
  status: string
  e: Bundle
  change: (e: Bundle) => void
  share: (key: keyof Page, yes: boolean) => void
  omitted: Set<keyof Page>
  send: (text: string) => void
  dismiss: () => void
  start: () => void
  back?: () => void
}

let include = (
  { share, omitted, sending }: View,
  key: keyof Page,
  label: string,
) =>
  h(
    Check,
    null,
    h(Check.Input, {
      name: key,
      type: 'checkbox',
      checked: !omitted.has(key),
      disabled: sending,
      onChange: (ev: Event) =>
        share(key, (ev.currentTarget as HTMLInputElement).checked),
    }),
    label,
  )

let preview = (v: View) => {
  let { page, audience } = v
  return h(
    Dock.Body,
    { style: { flex: 1, gridTemplateColumns: 'minmax(0, 1fr)' } },
    h(
      'div',
      null,
      `Your message goes to ${audience}. Replies and updates appear here.`,
    ),
    !page ? h(Form.Hint, { role: 'status' }, 'Preparing a preview…') : h(
      Fragment,
      null,
      page.screenshot
        ? h(
          Form.Field,
          null,
          include(v, 'screenshot', 'Include screenshot'),
          h('img', {
            src: page.screenshot,
            alt: 'Screenshot of this page',
            style: {
              width: '100%',
              maxHeight: 'min(30dvh, 14rem)',
              objectFit: 'contain',
            },
          }),
        )
        : h(
          Form.Hint,
          { role: 'status' },
          'Screenshot unavailable. You can still send feedback.',
        ),
      page.trail.length > 0 &&
        h(
          Form.Field,
          null,
          include(v, 'trail', 'Include recent activity'),
          h(
            More,
            null,
            h(More.Summary, null, 'Review activity'),
            h(More.Body, null, h(More.Value, null, page.trail.join('\n'))),
          ),
        ),
    ),
  )
}

let line = (
  id: string,
  words: string,
  at: string | null,
  support = false,
): Line => ({
  id,
  at: at ?? undefined,
  node: h(
    Transcript.Entry,
    { mod: support ? 'other' : 'theirs' },
    h(Transcript.Bubble, null, words),
    h(Transcript.Meta, null, support ? 'Support' : 'You'),
  ),
})

let history = (v: View, t: FeedbackThread) =>
  h(
    Transcript.History,
    { style: { padding: '.75rem' } },
    h(Conversation, {
      role: 'log',
      'aria-label': 'Support chat',
      fitViewport: false,
      e: v.e,
      onChange: v.change,
      lines: [
        line(v.e.entity.eid, t.words, t.at),
        ...t.messages.map((m) =>
          line(m.message, m.words, m.at, m.from == 'platform')
        ),
      ],
      now: t.completed ? 'Marked complete.' : undefined,
    }),
  )

/** Draw both views with the same draft-backed message box. */
export let chat = (v: View): ReactNode => {
  let { loading, current, sending, page, status } = v
  let chatting = loading || !!current
  return h(
    Fragment,
    null,
    h(
      Dock.Head,
      null,
      h(
        Dock.Title,
        null,
        h('strong', null, chatting ? 'Support chat' : 'Send feedback'),
      ),
      (chatting || v.back) && h(Button, {
        type: 'button',
        mod: 'quiet',
        disabled: sending,
        onClick: chatting ? v.start : v.back,
      }, chatting ? 'New feedback' : 'Back to chat'),
    ),
    loading
      ? h(Dock.Body, { role: 'status' }, status || 'Opening conversation…')
      : current
      ? history(v, current)
      : preview(v),
    !loading && h(
      Dock.Foot,
      null,
      h(Conversation.Box, {
        mod: 'inline',
        place: v.place,
        drafts: v.drafts,
        words: (body) => ({ entity: v.e.entity, content: { body } }),
        onSend: (b) => v.send((b.content as { body: string }).body),
        onStop: () => {},
        placeholder: current ? 'Write a reply…' : 'What’s on your mind?',
        sending: sending || (!current && !page),
        said: sending ? 'Sending…' : status,
        error: v.failure,
        onDismissError: v.dismiss,
      }),
    ),
  )
}
