import { Fragment, h, render } from 'preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { type Bundle } from '@yaks/graph'
import {
  Attachments,
  block,
  Button,
  Check,
  ErrorNotice,
  Field,
  Form,
  type Part,
  Transcript,
} from '@yaks/ui/parts'
import { markdown } from '@yaks/ui/prose'
import { Conversation, conversationAt, type Drafts, useDraft } from '@yaks/ux'
import type { Author } from './author.ts'
import { COUNT } from '@yaks/print/photos'
import { type PhotoPicker, photoPicker } from '@yaks/print/photo-client'
import { limit, MAKE } from './site/intake.ts'
import { example, samplePages } from './samples.ts'

let Chat:
  & Part
  & Record<
    'History' | 'Sheet' | 'Samples' | 'Page' | 'Words' | 'Idea' | 'Next',
    Part
  > = block('div', 'Chat', {
    History: 'div',
    Sheet: 'img',
    Samples: 'div',
    Page: 'article',
    Words: 'p',
    Idea: 'p',
    Next: 'div',
  })

let reply = (body: string, base: string) => {
  let pieces = samplePages(body)
  return h(
    Transcript.Reply,
    {},
    h(
      Chat.Samples,
      {},
      pieces.map((piece) =>
        'text' in piece ? markdown(piece.text) : h(
          Chat.Page,
          {},
          h('strong', {}, 'Page ' + piece.page),
          h(Chat.Words, {}, piece.words),
          h(Chat.Idea, {}, h('strong', {}, 'Picture idea. '), piece.picture),
        )
      ),
    ),
    pieces.some((piece) => 'page' in piece) &&
      h(
        Form.Hint,
        {},
        'We’ll illustrate the story pages after you order. ',
        h(
          'a',
          { href: base + example, target: '_blank', rel: 'noopener' },
          'See a finished page from Maya’s book.',
        ),
      ),
  )
}

let entry = (
  { id, role, body, photos, sheet }: Author['lines'][number],
  base: string,
) => {
  let mine = role === 'user'
  return {
    id,
    node: h(
      Transcript.Entry,
      { mod: mine && 'theirs' },
      h(
        Transcript.Origin,
        { mod: mine && 'mine' },
        mine ? 'You' : 'Astra · PrintBound AI',
      ),
      body && (mine ? h(Transcript.Bubble, {}, body) : reply(body, base)),
      sheet &&
        h(
          'a',
          { href: sheet, target: '_blank', rel: 'noopener' },
          h(Chat.Sheet, {
            src: sheet,
            alt: 'Open your character sheet at full size',
          }),
        ),
      !!photos.length &&
        h(
          Attachments,
          { mod: mine && 'end' },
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

type Page = {
  base: string
  drafts: Drafts
  picker?: typeof photoPicker
  open: Author
  ask: (form?: FormData) => Promise<Author>
  remember: (id: string) => void
  go: (href: string) => void
}

export let Write = (
  { base, drafts, open, ask, remember, go, picker = photoPicker }: Page,
) => {
  let [book, set] = useState(open)
  let [error, tell] = useState(open.error ?? '')
  let photos = useRef<PhotoPicker>()
  let container = useRef<HTMLDivElement>(null)
  let [posting, post] = useState(false)
  let [e, change] = useState<Bundle>({
    entity: { eid: conversationAt(MAKE, book.book) },
  })
  let place = 'story:' + (book.book || 'new')
  let latest = book.lines.findLast((line) => line.sheet)?.sheet
  let originals = book.lines.some((line) => line.photos.length)
  let sheet = originals ? latest : undefined
  let revision = place + ':revision'
  let redraw = useDraft(revision, drafts)
  let busy = posting || book.pending
  let remaining = COUNT -
    book.lines.reduce((n, line) => n + line.photos.length, 0)
  let available = book.photosReady && !book.locked && remaining > 0
  useLayoutEffect(() => {
    if (!available || !container.current || !book.photoScope) return
    let mount = picker(
      container.current,
      base,
      place,
      book.photoScope,
      undefined,
      remaining,
    )
    photos.current = mount
    return () => {
      photos.current = undefined
      mount.close()
    }
  }, [available, place, remaining, book.photoScope])
  useLayoutEffect(() => {
    if (!book.pending && !book.drawing) return
    let timeout = setTimeout(() => {
      ask().then(
        (answer) => {
          set(answer)
          if (answer.error) tell(answer.error)
        },
        () =>
          tell(
            'We couldn’t check for Astra’s reply. Reload this page to try again.',
          ),
      )
    }, 2000)
    return () => clearTimeout(timeout)
  }, [book])

  let submit = async (
    turn: { message: string } | { email: string } | { retry: true },
  ) => {
    if (busy) return
    let body = new FormData()
    if (book.book) body.set('book', book.book)
    tell('')
    post(true)
    try {
      let picker = photos.current
      let references = 'retry' in turn ? undefined : await picker?.value()
      if ('retry' in turn) {
        body.set('action', 'revise')
      } else if ('email' in turn) {
        if (drafts.text(place).trim() || references) {
          return tell('Send or clear your last message before you order.')
        }
        body.set('action', 'checkout')
        body.set('email', turn.email)
      } else {
        if (!turn.message.trim() && !references) {
          return tell(
            available ? 'Write a message or add a photo.' : 'Write a message.',
          )
        }
        body.set('message', turn.message)
        if (redraw && sheet) body.set('action', 'revise')
        if (references) body.set('references', JSON.stringify(references))
      }
      let updated = await ask(body)
      if ('email' in turn && updated.checkout) return go(updated.checkout)
      if ('message' in turn) {
        let text = turn.message
        if (redraw) drafts.spend(revision)
        // A visitor can start typing the next message while this one goes.
        let pending = drafts.text(place)
        let next = 'story:' + updated.book
        if (pending === text || next !== place) {
          if (pending !== text) drafts.type(next, pending)
          drafts.spend(place)
        }
        if (references) await picker?.reset()
      }
      if (updated.error) tell(updated.error)
      remember(updated.book)
      set(updated)
    } catch (reason) {
      tell((reason as Error).message)
    } finally {
      post(false)
    }
  }
  let send = (message: Bundle) => {
    let { body: text } = message.content as { body: string }
    void submit({ message: text })
  }
  let checkout = (ev: Event) => {
    ev.preventDefault()
    let email =
      (ev.currentTarget as HTMLFormElement).querySelector('input')!.value
    void submit({ email })
  }

  return h(
    Chat,
    {},
    h(
      Transcript.History,
      { as: Chat.History },
      h(Conversation, {
        e,
        onChange: change,
        role: 'log',
        'aria-label': 'Your story',
        lines: book.lines.length
          ? book.lines.map((line) => entry(line, base))
          : [
            entry({
              id: 'hello',
              role: 'assistant',
              body: available
                ? 'Show me who’s in your book. Send a photo of your child, a grandparent or a pet. I’ll draw a character sheet we can change together as we write the story.'
                : 'Let’s make a picture book together. Who’s it for? Tell me one or two things you’d love to see in the story. We can try out ideas and change the draft as we go.',
              photos: [],
            }, base),
          ],
        now: book.pending
          ? 'Astra is writing…'
          : book.drawing
          ? 'Astra is drawing your character sheet…'
          : posting
          ? 'Sending…'
          : undefined,
      }),
    ),
    h(
      Fragment,
      {},
      error && h(ErrorNotice, { onDismiss: () => tell('') }, error),
      book.locked && book.checkout &&
        h('a', { href: book.checkout }, 'Return to your order'),
      available &&
        h('div', { ref: container, 'data-photos': '', inert: posting }),
      !book.locked && latest && !originals &&
        h(
          Form.Hint,
          {},
          'Your photos expired. Send them again to draw your characters, or continue with a new illustration from your story alone.',
        ),
      !book.locked && originals && book.sheetFailed && !book.pending &&
        h(
          Button,
          {
            type: 'button',
            onClick: () => submit({ retry: true }),
            disabled: posting,
          },
          'Try drawing the character sheet again',
        ),
      !book.locked && sheet &&
        h(
          Chat.Next,
          {},
          h(
            Check,
            {},
            h(Check.Input, {
              name: 'revise',
              type: 'checkbox',
              checked: !!redraw,
              disabled: posting,
              onChange: (ev: Event) =>
                drafts.type(
                  revision,
                  (ev.currentTarget as HTMLInputElement).checked ? 'yes' : '',
                ),
            }),
            'Redraw the character sheet with my changes',
          ),
          h(
            'a',
            { href: sheet, target: '_blank', rel: 'noopener' },
            'View latest sheet',
          ),
        ),
      !book.locked && h(Conversation.Box, {
        mod: 'inline',
        place,
        drafts,
        name: 'message',
        placeholder: redraw && sheet
          ? 'What should I change?'
          : available && !book.lines.length
          ? 'Who’s in the photos?'
          : 'Message Astra…',
        words: (body) => ({
          entity: { eid: crypto.randomUUID() },
          content: { body },
        }),
        onSend: send,
        onStop: () => {},
        sending: busy,
        onFiles: !posting && available
          ? (files) => photos.current?.add(files)
          : undefined,
      }),
      !book.locked && !book.photosReady &&
        h(
          Form.Hint,
          {},
          'Photo uploads are unavailable right now. You can still make a book from words alone.',
        ),
      !book.locked && book.ready && !book.pending && !book.sheetFailed &&
        h(
          Form,
          { onSubmit: checkout },
          h(
            Form.Field,
            {},
            h(
              Form.Label,
              { for: 'preview-email' },
              'Where should we send your illustrated preview?',
            ),
            h(Field, {
              id: 'preview-email',
              type: 'email',
              name: 'email',
              required: true,
              autocomplete: 'email',
              maxlength: limit.email,
              placeholder: 'you@example.com',
            }),
          ),
          h(
            Form.Actions,
            {},
            h(
              Button,
              { type: 'submit', mod: 'go', disabled: posting },
              'Continue to shipping',
            ),
          ),
        ),
    ),
    h(ErrorNotice, { 'data-draft-error': '' }),
    book.book &&
      h(
        Chat.Next,
        {},
        h(
          Form.Hint,
          {},
          'Bookmark this page to return to your book in this browser.',
        ),
        h('a', { href: base + MAKE + '?book=new' }, 'Start another book'),
      ),
  )
}

export let Failed = ({ base }: { base: string }) =>
  h(
    Fragment,
    {},
    h(
      ErrorNotice,
      {},
      'We couldn’t open your conversation. Reload this page to try again.',
    ),
    h('a', { href: base + MAKE }, 'Return to your latest book'),
  )

export let start = async (
  root: Element,
  { base, drafts, url, remember, go, fetch, picker }:
    & Pick<Page, 'base' | 'drafts' | 'go' | 'picker'>
    & {
      url: URL
      remember: (url: URL) => void
      fetch: (url: URL, init?: RequestInit) => Promise<Response>
    },
) => {
  let ask = async (body?: FormData): Promise<Author> => {
    let target = new URL('author', base)
    let current = url.searchParams.get('book')
    if (!body && current) target.searchParams.set('book', current)
    let response = await fetch(
      target,
      body ? { method: 'POST', body } : undefined,
    )
      .catch(() => null)
    let data = await response?.json().catch(() => null)
    if (!response?.ok || !data) {
      throw new Error(data?.error || 'We couldn’t connect. Try again.')
    }
    return data
  }
  let keep = (book: string) => {
    if (!book || book === url.searchParams.get('book')) return
    url.searchParams.set('book', book)
    remember(url)
  }
  let open = await ask()
  keep(open.book)
  root.replaceChildren()
  render(
    h(Write, { base, drafts, open, ask, remember: keep, go, picker }),
    root,
  )
}
