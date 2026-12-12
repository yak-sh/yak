import { Fragment, h, render } from 'preact'
import { useLayoutEffect, useState } from 'preact/hooks'
import { type Bundle } from '@yaks/graph'
import {
  Attachments,
  block,
  Button,
  Check,
  Composer,
  ErrorNotice,
  Field,
  Form,
  type Part,
  Transcript,
} from '@yaks/ui/parts'
import { Conversation, conversationAt, type Drafts } from '@yaks/ux'
import type { Author } from './author.ts'
import { COUNT, limit, MAKE, PHOTO, photoConsent } from './site/intake.ts'
import { example, samplePages } from './samples.ts'

let Chat:
  & Part
  & Record<'History' | 'Samples' | 'Page' | 'Words' | 'Idea' | 'Next', Part> =
    block('div', 'Chat', {
      History: 'div',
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
        'text' in piece ? h('div', {}, piece.text) : h(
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
        'We’ll draw the illustrations after you order. ',
        h(
          'a',
          { href: base + example, target: '_blank', rel: 'noopener' },
          'See a finished page from Maya’s book.',
        ),
      ),
  )
}

let entry = (
  { id, role, body, photos }: Author['lines'][number],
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

let Picked = ({ file, remove }: { file: File; remove: () => void }) => {
  let [src, set] = useState<string>()
  useLayoutEffect(() => {
    let url = URL.createObjectURL(file)
    set(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  return h(
    Attachments.Picture,
    {},
    h(Attachments.Image, { src, alt: file.name }),
    h(Attachments.Remove, { label: 'Remove ' + file.name, onClick: remove }),
  )
}

type Page = {
  base: string
  drafts: Drafts
  open: Author
  ask: (form?: FormData) => Promise<Author>
  remember: (id: string) => void
  go: (href: string) => void
}

export let Write = ({ base, drafts, open, ask, remember, go }: Page) => {
  let [book, set] = useState(open)
  let [error, tell] = useState(open.error ?? '')
  let [files, hold] = useState<File[]>([])
  let [consent, confirm] = useState(false)
  let [posting, post] = useState(false)
  let [e, change] = useState<Bundle>({
    entity: { eid: conversationAt(MAKE, book.book) },
  })
  let place = 'story:' + (book.book || 'new')
  let busy = posting || book.pending
  useLayoutEffect(() => {
    if (!book.pending) return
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

  let add = (picked: File[]) => {
    let all = [...files, ...picked]
    let used = book.lines.reduce((n, line) => n + line.photos.length, 0)
    if (used + all.length > COUNT) {
      return tell(`You can send up to ${COUNT} photos per book.`)
    }
    if (
      picked.some((f) =>
        f.size > PHOTO || !['image/jpeg', 'image/png'].includes(f.type)
      )
    ) return tell(`Choose JPEG or PNG files up to ${PHOTO / 1e6} MB each.`)
    tell('')
    confirm(false)
    hold(all)
  }

  let submit = async (body: FormData, text?: string) => {
    if (busy) return
    if (book.book) body.set('book', book.book)
    tell('')
    post(true)
    try {
      let updated = await ask(body)
      if (updated.checkout) return go(updated.checkout)
      if (text !== undefined) {
        // A visitor can start typing the next message while this one goes.
        let pending = drafts.text(place)
        let next = 'story:' + updated.book
        if (pending === text || next !== place) {
          if (pending !== text) drafts.type(next, pending)
          drafts.spend(place)
        }
        hold([])
      }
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
    if (!text.trim() && !files.length) {
      return tell('Write a message or add a photo.')
    }
    let body = new FormData()
    if (files.length && !consent) {
      return tell('Confirm you have permission to send these photos.')
    }
    if (files.length) body.set('consent', 'yes')
    body.set('message', text)
    for (let file of files) body.append('photos', file)
    void submit(body, text)
  }
  let checkout = (ev: Event) => {
    ev.preventDefault()
    if (drafts.text(place).trim() || files.length) {
      return tell('Send or clear your last message before you order.')
    }
    let body = new FormData()
    body.set('action', 'checkout')
    body.set(
      'email',
      (ev.currentTarget as HTMLFormElement).querySelector('input')!.value,
    )
    void submit(body)
  }

  return h(
    Chat,
    {},
    h(
      Chat.History,
      {},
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
              body:
                'Let’s make a picture book together. Who’s it for? Tell me one or two things you’d love to see in the story, or start with a photo. We can try out ideas and change the draft as we go.',
              photos: [],
            }, base),
          ],
        now: book.pending
          ? 'Astra is writing…'
          : posting
          ? 'Sending…'
          : undefined,
      }),
    ),
    h(
      Fragment,
      {},
      error && h(ErrorNotice, { onDismiss: () => tell('') }, error),
      h(Conversation.Box, {
        mod: 'inline',
        place,
        drafts,
        name: 'message',
        placeholder: 'Message Astra…',
        words: (body) => ({
          entity: { eid: crypto.randomUUID() },
          content: { body },
        }),
        onSend: send,
        onStop: () => {},
        sending: busy,
        onFiles: posting ? undefined : add,
        top: !!files.length && h(
          Check,
          {},
          h(Check.Input, {
            type: 'checkbox',
            name: 'consent',
            value: 'yes',
            checked: consent,
            required: true,
            disabled: posting,
            onChange: (ev: Event) =>
              confirm((ev.currentTarget as HTMLInputElement).checked),
          }),
          photoConsent,
        ),
        before: h(
          Composer.Attach,
          { title: 'Add photos' },
          h(Composer.Name, {}, 'Add photos'),
          h(Composer.File, {
            name: 'photos',
            type: 'file',
            multiple: true,
            accept: 'image/jpeg,image/png',
            disabled: posting,
            onChange: (ev: Event) => {
              let input = ev.currentTarget as HTMLInputElement
              add([...input.files ?? []])
              input.value = ''
            },
          }),
        ),
        held: files.length
          ? h(
            Attachments,
            { mod: 'held', 'aria-label': 'Photos to send' },
            files.map((file, i) =>
              h(Picked, {
                file,
                remove: () => {
                  if (!posting) hold(files.filter((_, j) => i !== j))
                },
              })
            ),
          )
          : null,
      }),
      h(
        Form.Hint,
        {},
        `Add up to ${COUNT} photos (JPEG or PNG, ${PHOTO / 1e6} MB each).`,
      ),
      book.ready && !book.pending &&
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
  { base, drafts, url, remember, go, fetch }:
    & Pick<Page, 'base' | 'drafts' | 'go'>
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
  render(h(Write, { base, drafts, open, ask, remember: keep, go }), root)
}
