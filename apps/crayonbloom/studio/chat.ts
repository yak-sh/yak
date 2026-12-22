import { h } from 'preact'
import { useState } from 'preact/hooks'
import type { Bundle } from '@yaks/graph'
import { Attachments, Card, Form, Transcript } from '@yaks/ui/parts'
import { markdown } from '@yaks/ui/prose'
import { Conversation, conversationAt, type Drafts } from '@yaks/ux'
import { Desk } from '../look/parts/Desk.ts'
import { Picture } from '../picture.ts'
import type { Place } from '../pages/chrome.ts'
import { filed, press } from './kit.ts'
import type { Book } from './rows.ts'
import type { Line } from '../model.ts'

export type Chat = {
  place: string
  drafts: Drafts
  add?: (files: File[]) => void
  send: (text: string) => void
  sending?: boolean
  error?: string
}

let entry = ({ id, role, body, photos }: Line) => {
  let mine = role === 'user'
  return {
    id,
    node: h(
      Transcript.Entry,
      { mod: mine && 'theirs' },
      h(
        Transcript.Origin,
        { mod: mine && 'mine' },
        mine ? 'You' : 'Astra · CrayonBloom AI',
      ),
      mine
        ? h(Transcript.Bubble, {}, body)
        : h(Transcript.Reply, {}, markdown(body)),
      photos.length > 0 && h(
        Attachments,
        { mod: 'end' },
        photos.map((src, i) =>
          h(Attachments.Picture, {
            href: src,
            target: '_blank',
            rel: 'noopener',
          }, h(Attachments.Image, { src, alt: 'Photo ' + (i + 1) }))
        ),
      ),
    ),
  }
}

let photos = (book: Book | null, chat: Chat) => {
  let saved = book?.photos
  return h(
    Desk.Upload,
    { inert: chat.sending },
    chat.add && h('div', { 'data-photos': true }),
    saved && h(
      Form.Hint,
      {},
      saved.count
        ? `${saved.count} photo${
          saved.count === 1 ? '' : 's'
        } saved for this book.`
        : 'We deleted the photos after approval. Add them again if you want to redraw.',
    ),
    h(
      Desk.Row,
      {},
      chat.add &&
        press('photos', saved?.count ? 'Replace photos' : 'Save photos only', {
          mod: 'quiet',
        }),
      saved &&
        press(
          'remove_photos',
          saved.count ? 'Remove photos' : 'Remove photo references',
          { mod: 'quiet' },
        ),
    ),
  )
}

let first = (available: boolean): Line => ({
  id: 'welcome',
  role: 'assistant',
  photos: [],
  body: available
    ? 'Add photos of who’s in the book. Your kid, a pet or a grandparent can be the star. What adventure should we draw?'
    : 'Who should star in your coloring book? Tell me about the character and an adventure you’d like to draw.',
})

export let Write = (
  { book, chat, place }: { book: Book | null; chat: Chat; place: Place },
) => {
  let [e, change] = useState<Bundle>({
    entity: { eid: conversationAt('studio', chat.place) },
  })
  let { lines, pending, error } = book?.chat ?? { lines: [] }
  let sheet = book?.sheet
  let now = chat.sending
    ? 'Sending…'
    : pending
    ? 'Astra is writing…'
    : book?.page_drawing
    ? 'Drawing your characters…'
    : undefined
  let busy = chat.sending || pending || !!book?.page_drawing
  return h(
    Card,
    { mod: 'chat', 'data-replay-block': '' },
    h(Card.Title, {}, 'Create your book with Astra'),
    h(
      Desk.Chat,
      {},
      h(
        Desk.Talk,
        {},
        h(
          Transcript.History,
          { as: Desk.History },
          h(Conversation, {
            e,
            onChange: change,
            role: 'log',
            'aria-label': 'Your book with Astra',
            lines: (lines.length ? lines : [first(!!chat.add)]).map(entry),
            now,
          }),
        ),
        (chat.add || book?.photos) && photos(book, chat),
        h(Conversation.Box, {
          mod: 'inline',
          'data-chat': '',
          name: 'message',
          place: chat.place,
          drafts: chat.drafts,
          placeholder: sheet ? 'What should we change?' : 'Message Astra…',
          words: (body) => ({
            entity: { eid: crypto.randomUUID() },
            content: { body },
          }),
          onSend: (row) => chat.send((row.content as { body: string }).body),
          onStop: () => {},
          sending: busy,
          error: chat.error || error,
          onFiles: chat.sending ? undefined : chat.add,
        }),
      ),
      book && sheet &&
        h(
          Desk.Sheet,
          { 'data-lightbox-group': 'character' },
          h(Picture, {
            src: filed(place, book)(sheet),
            alt: 'your character sheet',
          }),
          h(
            Form.Hint,
            {},
            'Tell Astra what to change. Once the characters and story look right, you can draw the pages.',
          ),
        ),
    ),
    book?.page_failed &&
      h(
        Desk.Row,
        {},
        h(Form.Hint, {}, book.page_failed.message),
        press('retry_sheet', 'Try the character sheet again'),
      ),
  )
}
