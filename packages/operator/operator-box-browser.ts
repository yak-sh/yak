// The Operator chat page's message box in the browser, mounted over what the
// server drew (operator-box.ts `Ask`), as part of `_talk.js`
// (operator-rows.ts). Only page code imports it, as operator-talk-browser.ts
// says why.
import { createElement as h } from 'react'
import { hydrate, render } from '@yaks/react/draw'
import type { BrowserDrafts } from '@yaks/draft/browser'
import type { ReplyReference } from './entry-actions.ts'
import { receiveEntity } from './ask-entity-browser.ts'
import { replyAt, replyPlace } from './operator-drafts.ts'
import type { CanvasChoice } from './app-canvas-view.ts'
import { type Filed } from '@yaks/session/conversation'
import { PICTURES } from '@yaks/session/conversation-data'
import {
  Ask,
  type AskProps,
  type Held,
  reads,
  UNREAD,
  within,
} from './operator-box.ts'

/** What the page does to its box. */
export type Asked = ReturnType<typeof mountAsk>

/**
 * The box mounted over what the server drew in `root`, its words the
 * person's drafts at `place`. What the page holds of it changes by `set`;
 * `hold` says which files it holds to send (none, once they are sent);
 * `focus` puts the caret in it, at the end of what it holds when asked.
 */
export let mountAsk = (
  { root, ...given }:
    & Omit<AskProps, keyof Held | 'onFiles' | 'onRemove' | 'onQuote' | 'drafts'>
    & {
      drafts: BrowserDrafts
      root: Element
    },
): {
  quote: (reply: ReplyReference) => void
  spend: (request: string) => Promise<boolean>
  flush: () => Promise<boolean[]>
  close: () => void
  set: (change: Held) => void
  about: (choice: CanvasChoice) => void
  hold: (files: File[]) => void
  said: () => string
  focus: (end?: boolean) => void
} => {
  let now: Held = {}
  let { drafts, place } = given
  let prefix = replyPlace(place)
  let field = () => root.querySelector<HTMLTextAreaElement>('[name=say]')
  // Keep the editor mounted between deleting an excerpt and typing its replacement.
  let empty: ReplyReference | undefined
  let quote = (next?: ReplyReference) => {
    empty = next?.text === '' ? next : undefined
    if (
      now.replyTo && replyPlace(place, now.replyTo) != replyPlace(place, next)
    ) {
      drafts.type(replyPlace(place, now.replyTo), '')
    }
    if (next) drafts.type(replyPlace(place, next), next.text)
    if (now.replyTo?.text === '' || empty) syncReply()
  }
  let input = root.querySelector<HTMLInputElement>('input[type=file]')
  // The files held, in the form's input so they go with its words, and a
  // picture's source of its own, let go once it is held no more.
  let holding: File[] = []
  let sources = new Map<File, string>()
  let drawn = (f: File): Filed => {
    if (PICTURES.includes(f.type) && !sources.has(f)) {
      sources.set(f, URL.createObjectURL(f))
    }
    return {
      name: f.name,
      mime: f.type,
      size: f.size,
      ...sources.has(f) ? { src: sources.get(f) } : {},
      ...reads(given.asking.reads, f) ? {} : { note: UNREAD },
    }
  }
  let hold = (files: File[]) => {
    let { kept, left } = within(files, given.asking)
    holding = kept
    for (let [f, src] of sources) {
      if (kept.includes(f)) continue
      URL.revokeObjectURL(src)
      sources.delete(f)
    }
    if (input) {
      let put = new DataTransfer()
      for (let f of kept) put.items.add(f)
      input.files = put.files
    }
    now = { ...now, files: kept.map(drawn), left }
    draw()
  }
  let draw = (paint = render) =>
    paint(
      h(Ask, {
        ...given,
        ...now,
        onDismissError: () => {
          now = { ...now, error: '' }
          draw()
        },
        onQuote: (next) => {
          let removed = !next && now.replyTo?.text
          quote(next)
          if (removed) field()?.focus()
        },
        onFiles: (files) => hold([...holding, ...files]),
        onRemove: (at) => {
          hold(holding.filter((_, i) => i != at))
          input?.focus()
        },
      }),
      root,
    )
  let picked = [...input?.files ?? []]
  draw(hydrate)
  if (picked.length) hold(picked)
  let syncReply = () => {
    let key = drafts.places().find((key) => key.startsWith(prefix))
    let replyTo = key
      ? replyAt(key.slice(prefix.length), drafts.text(key))
      : empty
    if (
      now.replyTo?.entity == replyTo?.entity &&
      now.replyTo?.id == replyTo?.id && now.replyTo?.text == replyTo?.text
    ) {
      return
    }
    now = { ...now, replyTo }
    draw()
  }
  let stop = drafts.follow(syncReply)
  let replies = () => now.replyTo ? [replyPlace(place, now.replyTo)] : []
  let attach = (reply: ReplyReference) => {
    quote(reply)
    field()?.focus()
  }
  let release = receiveEntity(root, attach)
  return {
    quote: attach,
    spend: (request: string) =>
      drafts.spend(place, [{ entity: { eid: request } }], { with: replies() }),
    flush: () =>
      Promise.all([place, ...replies()].map((key) => drafts.flush(key))),
    close: () => {
      release()
      stop()
      render(null, root)
      for (let src of sources.values()) URL.revokeObjectURL(src)
      sources.clear()
    },
    set: (change: Held) => {
      now = { ...now, ...change }
      draw()
    },
    about: (choice: CanvasChoice) => {
      given.asking = { ...given.asking, ...choice }
      draw()
    },
    hold,
    /** what it says under itself */
    said: () => now.said ?? '',
    focus: (end = false) => {
      draw()
      let f = field()
      f?.focus()
      if (end && f) f.setSelectionRange(f.value.length, f.value.length)
    },
  }
}
