import { cleanup, equal, lend, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import type { Client } from '@yaks/client'
import type { Bundle } from '@yaks/graph'
import { bindActions } from './actions-browser.ts'

// A card holding a choice and a box of words to its Operator, bound to a page
// graph whose writes `answer` answers; `went` is where the page went.
let card = (answer: (sent: Bundle[]) => Promise<Bundle[]>) => {
  let { document, window } = parseHTML(`<html><body>
    <div data-inbox-actions data-inbox-home="ada">
      <article data-inbox-card="card-1">
        <form data-inbox-action="choose" data-inbox-space="space-ada">
          <input type="hidden" name="choose" value="update-1">
          <button name="choice" value="Yes">Yes</button>
        </form>
        <form data-inbox-action="reply" data-inbox-space="space-ada">
          <input type="hidden" name="reply" value="update-1">
          <textarea name="say"></textarea>
          <button type="submit">Send</button>
        </form>
        <output data-inbox-status hidden></output>
      </article>
    </div></body></html>`)
  let went: string[] = []
  // linkedom's window is the process's: the page's location is lent for the
  // test, not left for every file after it.
  cleanup(lend('location', { assign: (href: string) => went.push(href) }))
  let sent: Bundle[][] = []
  let page = {
    mutate: (bundles: Bundle[]) => (sent.push(bundles), answer(bundles)),
    ent: () => undefined,
  } as unknown as Client
  let root = document.querySelector<HTMLElement>('[data-inbox-actions]')!
  bindActions(root, page, new AbortController().signal)
  let reply = root.querySelector<HTMLFormElement>('[data-inbox-action=reply]')!
  let box = reply.querySelector('textarea')!
  let status = root.querySelector('output')!
  let submit = (words: string) => {
    box.value = words
    let e = new window.Event('submit', { bubbles: true, cancelable: true })
    reply.dispatchEvent(e)
    return e.defaultPrevented
  }
  let shown = () => ({
    box: box.value,
    status: status.hidden ? '' : status.textContent,
    forms: [...root.querySelectorAll('form')].filter((f) => !f.hidden).length,
  })
  return { submit, shown, sent, went }
}

let flush = () => new Promise((r) => setTimeout(r, 0))

test('words to the Operator are sent by script: shown sending at once, the card left open, and its chat opened once taken', async () => {
  let taken = Promise.withResolvers<Bundle[]>()
  let c = card(() => taken.promise)
  equal(c.submit('Why this one?'), true)
  equal(c.shown(), { box: '', status: 'Sending…', forms: 2 })
  let [[{ entity, inboxAction }]] = c.sent
  equal(inboxAction, {
    kind: 'reply',
    space: 'space-ada',
    target: 'update-1',
    answer: 'Why this one?',
  })
  taken.resolve([{
    entity: entity as { eid: string },
    inboxReceipt: { label: 'Sent', href: '/ada/operator/r1' },
  }])
  await flush()
  equal(c.shown(), { box: '', status: 'Sent', forms: 2 })
  equal(c.went, ['/ada/operator/r1'])
})

test('words a send refuses come back to the box, with the reason', async () => {
  let c = card(() =>
    Promise.reject(
      Object.assign(new Error('Say something about it.'), {
        outcome: 'refused',
      }),
    )
  )
  c.submit('  ')
  await flush()
  equal(c.shown(), { box: '  ', status: 'Say something about it.', forms: 2 })
  equal(c.went, [])
})

test('words whose send is unconfirmed stay sent, and say so', async () => {
  let c = card(() => Promise.reject(new Error('offline')))
  c.submit('Hello')
  await flush()
  equal(c.shown(), {
    box: '',
    status: 'Waiting to confirm. We’ll try again.',
    forms: 2,
  })
})
