import { createElement as h } from 'react'
import { parseHTML } from 'linkedom'
import { markup } from '@yaks/html'
import { browserDrafts } from '@yaks/draft/browser'
import { mint } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { askEntity, receiveEntity } from './ask-entity-browser.ts'
import { Ask } from './operator-box.ts'
import { mountAsk } from './operator-box-browser.ts'
import { Talk } from './operator-conversation.ts'
import { chatPath } from '@yaks/platform/routes'

let place = 'operator:new'
let asking = {
  at: '/talk',
  here: '/ada/operator',
  operator: 'Elihu',
  request: mint(),
  base: '',
  count: 2,
  reads: [],
}
let eid = mint()
let title = 'When the invitation is accepted'
let item = { eid, title }
let reference = { id: eid, text: title, entity: true as const }

let page = () => {
  let { document: doc } = parseHTML(
    '<html><body><section data-talk-view><div class="Talk_Ask" data-ask></div></section></body></html>',
  )
  Object.defineProperty(doc, 'URL', { value: 'https://yaks.app/ada/tasks' })
  let root = doc.querySelector('[data-ask]')!
  let drafts = browserDrafts(null, 'questions', { stash: false })
  let mount = () => {
    root.innerHTML = markup(h(Ask, { asking, place }))
    return mountAsk({ root, asking, drafts, place })
  }
  let attached = () =>
    JSON.parse(
      root.querySelector<HTMLInputElement>('[name=replyTo]')?.value ?? 'null',
    )
  return { doc, root, drafts, mount, attached }
}

test('Ask attaches an item to an existing draft, persists across remount and can be removed', async () => {
  let { doc, root, drafts, mount, attached } = page()
  let box = mount()
  try {
    drafts.type(place, 'what is this?')
    box.quote({ id: eid, text: 'A message' })
    await askEntity(doc, item, 'ada')
    equal(attached(), reference)
    box.close()
    box = mount()
    equal(attached(), reference)
    equal(root.querySelector('.Composer_Reference')?.textContent, title)
    root.querySelector<HTMLElement>('.Composer_Reply .Pills_Remove')!.click()
    equal(attached(), null)
    equal(drafts.text(place), 'what is this?')
  } finally {
    box.close()
    drafts.close()
  }
})

test('Ask opens the selected space and delivers the reference when its conversation mounts', async () => {
  let { doc, drafts, mount, attached } = page()
  let destination = ''
  await askEntity(doc, { ...item, space: 'club' }, 'ada', (_doc, to) => {
    destination = to.pathname
    return Promise.resolve('opened')
  })
  equal(destination, chatPath('club'))
  let box = mount()
  try {
    equal(attached(), reference)
    box.quote({ id: eid, text: 'A message' })
    equal(attached(), { id: eid, text: 'A message' })
  } finally {
    box.close()
    drafts.close()
  }
})

test('Ask carries the item to a conversation whose page loads whole, once and only there', async () => {
  let { doc } = page()
  let kept = new Map<string, string>()
  let loaded: string[] = []
  let at = (pathname: string) => ({
    sessionStorage: {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
      removeItem: (k: string) => void kept.delete(k),
    },
    location: {
      pathname,
      assign: (to: string | URL) => void loaded.push(new URL(to).pathname),
    },
  })
  await askEntity(
    doc,
    { ...item, space: 'club' },
    'ada',
    () => Promise.resolve('deferred'),
    at('/ada/tasks'),
  )
  equal(loaded, [chatPath('club')])
  let received = (path: string) => {
    let got: unknown[] = []
    receiveEntity(page().root, (ref) => got.push(ref), at(path))
    return got
  }
  equal(received(chatPath('ada')), [])
  equal(received(chatPath('club')), [reference])
  equal(received(chatPath('club')), [])
})

test('Ask reveals a hidden conversation instead of putting the item on a dashboard suggestion', async () => {
  let { doc, root, drafts, mount, attached } = page()
  let box = mount()
  let chat = root.parentElement!
  chat.hidden = true
  chat.insertAdjacentHTML(
    'afterend',
    '<section data-talk-view><a data-ask="Make a list">Start</a></section>',
  )
  try {
    await askEntity(doc, item, 'ada', () => {
      chat.hidden = false
      return Promise.resolve('opened')
    })
    equal(chat.hidden, false)
    equal(attached(), reference)
  } finally {
    box.close()
    drafts.close()
  }
})

test('a sent question names the item without linking to a missing message', () => {
  let task = mint()
  let html = markup(h(Talk, {
    task,
    called: 'Elihu',
    e: { entity: { eid: task } },
    onChange: () => {},
    now: '',
    pending: false,
    lines: [{
      id: mint(),
      node: 'what is this?',
      chat: { replyTo: reference },
    }],
  }))
  let { document } = parseHTML(html)
  let quote = document.querySelector('.Transcript_Quote')!
  equal(quote.querySelector('.Transcript_Sender')?.textContent, 'About')
  equal(quote.querySelector('.Transcript_Excerpt')?.textContent, title)
  equal(quote.hasAttribute('href'), false)
})
