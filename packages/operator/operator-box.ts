import type { ReactNode } from 'react'
// The Operator chat page's message box: @yaks/ux's `Conversation.Box`, with
// what is the page's own handed to it. Drawn on the server into the page,
// where it posts as a form when no script runs, and again in the browser
// over what the server drew, as part of `_talk.js` (operator-rows.ts).
//
// The box holds the person's words as their draft and says when they are
// sent or Stop is pressed; the page says where each goes (yaks.app's operator-page.ts
// `chatScript`). The page's own along it: who the words go to on a helper's
// page, the yak beside it (mascot.ts `Idle`), its file slot, the microphone
// (operator-voice-browser.ts). operator-box-browser.ts mounts it (`mountAsk`).
//
// The file slot is the files held to send, inside the field's edge along
// its bottom: picked by Add files (the paperclip before the field), or pasted
// or dropped anywhere on the box (the box's `onFiles`), each joining those
// held, within the most the box takes (`within`), and each drawn as a sent
// one is (@yaks/session/conversation `Filed`) with a button that takes it
// back. An empty file is never held: `within` leaves it out by name. The page
// holds them in the form's file input, so they go with the words however the
// form is sent.
import { createElement as h } from 'react'
import { appQuestion } from './app-canvas-view.ts'
import type { ReplyReference } from './entry-actions.ts'
import type { AppView } from './operator-reply-view.ts'
import type { Bundle } from '@yaks/graph'
import type { Drafts } from '@yaks/ux'
import { Conversation } from '@yaks/ux/conversation'
import { Attachments, Composer, Drop, Form, Icon, Pills } from '@yaks/ui/parts'
import { Idle } from '@yaks/platform/mascot'
import { icons } from '@yaks/platform/icons'
import { Filed } from '@yaks/session/conversation'

/** What the page's box is, as the server says it, the same on the page. */
export type Asking = {
  /** the page's door, which the words are posted to */
  at: string
  /** this page's address, which the words say they were written on */
  here: string
  operator: string
  /** the app open beside the chat */
  app?: AppView
  /** what the words are about, where the box sits over it (an app's
   * panel): its placeholder names the Operator and it */
  about?: string
  thread?: string
  /** on a helper's page, the person's conversation, where the words go */
  to?: string
  /** a new chat or panel whose box shares the paper it sits on */
  inline?: boolean
  /** whether the page offers a voice call from the box, which then draws
   * its button from the first paint (operator-voice-browser.ts
   * `mountVoice` takes it away where the browser can stream no audio) */
  voice?: boolean
  /** where the yak's pictures are */
  base: string
  /** the id the next words are sent under */
  request: string
  /** the most files a message takes */
  count: number
  /** the kinds the Operator reads, as `accept` names them */
  reads: string[]
}

/** What the page holds of its box as it changes. */
export type Held = {
  /** the conversation the words go to, which Stop stops */
  session?: string
  busy?: boolean
  sending?: boolean
  said?: string
  error?: string
  replyTo?: ReplyReference
  /** the files held to send */
  files?: Filed[]
  /** what was left out of them: an empty file by name, and those past the
   * most the box takes */
  left?: string
  /** the id the next words are sent under, once the last were taken */
  request?: string
}

export type AskProps = Held & {
  asking: Asking
  place: string
  drafts: Drafts
  onSend?: (b: Bundle, replyTo?: ReplyReference) => void
  onQuote?: (replyTo?: ReplyReference) => void
  onStop?: (b: Bundle) => void
  onDismissError?: () => void
  /** files picked, pasted or dropped, to join those held */
  onFiles?: (files: File[]) => void
  /** the held file at its place, taken back */
  onRemove?: (at: number) => void
}

/** What a file the Operator cannot read says, held to send. */
export let UNREAD =
  "The Operator can't read the attachment’s file type. The attachment stays with your message."

/** Whether `kinds` (as `accept` names them) take `file`. */
export let reads = (
  kinds: string[],
  file: { name: string; type: string },
): boolean => {
  let name = file.name.toLowerCase(), type = file.type.toLowerCase()
  return kinds.map((k) => k.trim().toLowerCase()).some((k) =>
    k.startsWith('.')
      ? name.endsWith(k)
      : k.endsWith('/*')
      ? type.startsWith(k.slice(0, -1))
      : type == k
  )
}

/** What is said of empty files left out of a message, by name. */
export let emptied = (names: string[]): string => {
  let named = new Intl.ListFormat('en', { type: 'conjunction' }).format(names)
  return names.length == 1
    ? `${named} is empty, so it was left out.`
    : `${named} are empty, so they were left out.`
}

/** The files a box holds, and what it says of those it leaves out. An empty
 * file holds nothing to send, so it is left out by name and does not count
 * toward the most; past the most, the rest are left out. */
export let within = <F extends { name: string; size: number }>(
  files: F[],
  { count }: { count: number },
): { kept: F[]; left: string } => {
  let empty = files.filter((f) => f.size == 0).map((f) => f.name)
  let filled = files.filter((f) => f.size > 0)
  let said: string[] = []
  if (empty.length) said.push(emptied(empty))
  if (filled.length > count) {
    said.push(`Up to ${count} files go at a time, so the rest were left out.`)
  }
  return { kept: filled.slice(0, count), left: said.join(' ') }
}

// What a draft is on the server, which draws the box before the page knows
// what the person has typed.
let unwritten: Drafts = {
  text: () => '',
  type: () => {},
  spend: () => {},
  follow: () => () => {},
}

/** The box, as the server and the page both draw it. */
export let Ask = (
  {
    asking,
    place,
    drafts = unwritten,
    session,
    busy,
    sending,
    said = '',
    error,
    onDismissError,
    replyTo,
    onQuote,
    files = [],
    left = '',
    request = asking.request,
    onSend = () => {},
    onStop = () => {},
    onFiles,
    onRemove = () => {},
  }: Partial<AskProps> & { asking: Asking; place: string },
): ReactNode => {
  let { at, here, operator, app, to, inline, base, thread, about, voice } =
    asking
  // On a helper's page the words still go to the person's conversation,
  // never the helper, and the box says so along its top.
  let attached = replyTo?.text ? replyTo : undefined
  let asked = to
    ? `Message ${operator} in your conversation`
    : about
    ? `Message ${operator} about ${about}…`
    : app
    ? appQuestion(app)
    : `Message ${operator}`
  return h(
    Conversation.Box,
    {
      place,
      drafts,
      session,
      busy,
      sending,
      attached: files.length > 0,
      said,
      error,
      onDismissError,
      words: (body) => ({ entity: { eid: request }, content: { body } }),
      onSend: (b) => onSend(b, attached),
      onStop,
      onFiles,
      name: 'say',
      placeholder: asked,
      mod: inline && 'inline',
      className: 'Talk_Box',
      id: 'ask',
      method: 'post',
      action: at,
      enctype: 'multipart/form-data',
      top: [
        to
          ? h(
            Composer.To,
            null,
            'To ',
            h('a', { href: to }, `your conversation with ${operator}`),
            ', not this helper',
          )
          : null,
        h(Composer.Figure, { as: Idle, base }),
        h(Drop.Said, { role: 'status' }, left),
        replyTo
          ? h(
            Composer.Reply,
            {},
            replyTo.entity
              ? h(
                Composer.Reference,
                { 'data-tip': replyTo.text },
                replyTo.text,
              )
              : h(Composer.Quote, {
                lines: true,
                placeholder: 'Quoted text',
                value: replyTo.text,
                'aria-label': 'Edit quote',
                'data-tip': 'Edit quote',
                onBlur: (ev: Event) => {
                  if (!(ev.currentTarget as HTMLTextAreaElement).value) {
                    onQuote?.()
                  }
                },
                onInput: (ev: Event) =>
                  onQuote?.({
                    id: replyTo.id,
                    text: (ev.currentTarget as HTMLTextAreaElement).value,
                  }),
              }),
            h(Pills.Remove, {
              label: replyTo.entity ? 'Remove reference' : 'Remove quote',
              onClick: () => onQuote?.(),
            }),
          )
          : null,
      ],
      held: h(
        Attachments,
        { mod: 'held', 'aria-label': 'Files to send', 'aria-live': 'polite' },
        files.map((f, i) =>
          h(Filed, { ...f, remove: { onClick: () => onRemove(i) } })
        ),
      ),
      before: h(
        Composer.Attach,
        {
          'data-tip': 'Add files: choose, paste, or drop images or documents',
        },
        h(Composer.Name, null, 'Add files'),
        h(Composer.File, {
          type: 'file',
          name: 'file',
          multiple: true,
          onChange: (ev: Event) =>
            onFiles?.([
              ...(ev.currentTarget as HTMLInputElement).files ?? [],
            ]),
        }),
      ),
      // A call, where the page offers one: never on a helper's page, whose
      // words go to another conversation.
      beside: voice && !to
        ? h(
          Composer.Voice,
          {
            type: 'button',
            'data-voice': '',
            'data-tip': 'Start a voice call',
          },
          h(Icon, { of: icons.mic }),
          h(Composer.Name, null, 'Voice'),
        )
        : null,
    },
    h(Form.Hidden, { name: 'request', value: request }),
    attached
      ? h(Form.Hidden, { name: 'replyTo', value: JSON.stringify(attached) })
      : null,
    h(Form.Hidden, { name: 'page', value: here }),
    thread ? h(Form.Hidden, { name: 'thread', value: thread }) : null,
    app ? h(Form.Hidden, { name: 'app', value: app.slug }) : null,
  )
}
