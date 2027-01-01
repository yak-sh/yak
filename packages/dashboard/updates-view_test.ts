import { clock, equal, test } from '@yaks/testing'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { searchGets } from '@yaks/ux/search-get'
import { type Browsing, start } from '@yaks/ui/navigate'
import {
  card,
  type Cards,
  cardsView,
  updatesControls,
  type UpdatesView,
} from './updates-view.ts'
import type { Update } from './update-rows.ts'
import { views } from './views.ts'

let cards: Cards = {
  kinds: views,
  paths: {
    updates: (space) => `/manage/${space}/updates`,
    chat: (space) => `/manage/${space}`,
    entity: (space, eid) => `/manage/${space}/tasks?item=${eid}`,
  },
}
let at = {
  ...cards,
  space: { eid: 'space-home', slug: 'home', operator: 'Elihu' },
  apex: 'yaks.app',
}
let apps = [{ eid: 'app-notes', slug: 'notes', title: 'Notes' }]
let notice = {
  eid: 'u1',
  at: '2026-11-01T00:00:00Z',
  needs: false,
  unread: false,
  dismissed: false,
  words: 'It happened.',
}

test('a reply Update puts the original ask above its body, not in its title', () => {
  let quote = 'Can the giving form take one-time and monthly gifts?'
  let subject = 'Giving form takes one-time and monthly gifts'
  let { document } = parseHTML(renderToStaticMarkup(card(at, {
    ...notice,
    subject,
    quote,
  }, apps)))
  equal(document.querySelector('.Card_Title')?.textContent, subject)
  let shown = document.querySelector('.Transcript_Quote')
  equal(shown?.querySelector('.Transcript_Sender')?.textContent, 'You')
  equal(shown?.querySelector('.Transcript_Excerpt')?.textContent, quote)
  equal(shown?.nextElementSibling?.textContent, notice.words)
})

test('Updates in adjacent views open their own menus and send their own forms', () => {
  let view = (props: Partial<UpdatesView>) =>
    renderToStaticMarkup(cardsView(
      cards,
      { person: 'me', spaces: [at.space], apex: at.apex, ...props },
      [
        { ...notice, space: at.space },
        {
          ...notice,
          space: at.space,
          eid: 'ask',
          needs: true,
          choices: [{ label: 'Yes', description: 'Proceed' }],
        },
      ],
      () => apps,
    ))
  let here = '/manage/home/updates?q=it'
  let { document } = parseHTML(
    `<html><body><div hidden>${view({})}</div>${
      view({ back: '/updates' })
    }<main>${view({ here, filter: { q: 'it' } })}</main></body></html>`,
  )
  let roots = document.querySelectorAll('[data-inbox-card]')
  equal(roots.length, 6)
  for (let root of roots) {
    let id = root.querySelector('[aria-haspopup="menu"]')!.getAttribute(
      'popovertarget',
    )!
    let menu = document.getElementById(id)!
    equal(root.contains(menu), true)
    let link = menu.querySelector('[data-link]')!.getAttribute('data-link')
    let key = root.getAttribute('data-key')
    equal(
      link,
      root.closest('main')
        ? `${here}#${root.id}`
        : `/manage/home/updates#u-${key}`,
    )
    equal(
      document.getElementById(link!.split('#')[1])?.getAttribute('data-key'),
      key,
    )
    for (let action of root.querySelectorAll('[form]')) {
      let form = document.getElementById(action.getAttribute('form')!)!
      equal(root.contains(form), true)
    }
  }
})

// One update's card as the page draws it: what its menu offers, what the
// card itself offers to press or follow outside its menu, what each of the
// card's presses sends, and the boxes it has for words.
let drawn = (more: Partial<Update>, on = at) => {
  let u = { ...notice, ...more }
  let { document } = parseHTML(
    `<html><body>${renderToStaticMarkup(card(on, u, apps))}</body></html>`,
  )
  let root = document.querySelector<HTMLElement>('[data-key]')!
  let menu = document.getElementById(root.dataset.contextMenu!)!
  let said = (els: Iterable<Element>) =>
    [...els].map((e) => e.textContent).filter(Boolean)
  return {
    menu: said(menu.querySelectorAll('[role=menuitem]')),
    card: said(
      [...root.querySelectorAll('.Update_Meta a, button[form]')]
        .filter((e) => !menu.contains(e)),
    ),
    boxes: [...root.querySelectorAll('textarea')].map((t) =>
      t.getAttribute('placeholder')
    ),
    sends: [...root.querySelectorAll<HTMLButtonElement>('button[form]')].map(
      (b) => {
        let form = document.getElementById(b.getAttribute('form')!)
        let field = form?.querySelector('[type=hidden]')?.getAttribute('name')
        let name = b.getAttribute('name')
        return name ? `${field} ${name}=${b.getAttribute('value')}` : field
      },
    ),
  }
}

test("an update's card has its answers and one box, and its menu only the rest", () => {
  equal(drawn({ about: 'app-notes', aboutKind: 'task' }), {
    menu: ['Snooze', 'Copy link'],
    card: ['Dismiss', 'See the chat', 'Open Notes', 'View task'],
    boxes: ['Ask Elihu…'],
    sends: ['dismiss'],
  })
  equal(
    drawn({
      needs: true,
      recommended: 'Blue',
      choices: [{ label: 'Red', description: 'r' }, {
        label: 'Blue',
        description: 'b',
      }],
    }),
    {
      menu: ['Snooze', 'Copy link'],
      card: ['See the chat', 'View decision', 'Blue', 'Red'],
      boxes: ['Answer, or ask Elihu…'],
      sends: ['choose choice=Blue', 'choose choice=Red'],
    },
  )
  equal(drawn({ needs: true, task: true }), {
    menu: ['Snooze', 'Copy link'],
    card: ['See the chat', 'View task'],
    boxes: ['Answer, or ask Elihu…'],
    sends: [],
  })
  equal(drawn({ snoozed: '2026-11-06T00:00:00Z' }).menu, [
    'Unsnooze',
    'Copy link',
  ])
  let alone = { ...at, space: { ...at.space, operator: undefined } }
  equal(drawn({ needs: true }, alone as unknown as typeof at).boxes, [
    'Your own answer…',
  ])
  equal(drawn({}, alone as unknown as typeof at).boxes, [])
})

test('a task card says its words, when it is due and what waits on it', () => {
  let { document } = parseHTML(renderToStaticMarkup(card(at, {
    ...notice,
    needs: true,
    subject: 'Order the flour',
    words: 'Two sacks of rye.',
    task: true,
    deadline: '2026-11-06T00:00:00Z',
    blocks: ['Bake Saturday', 'Open the stall'],
  }, apps)))
  equal(document.querySelector('.Card_Title')?.textContent, 'Order the flour')
  equal(
    document.querySelector('.Update_Words')?.textContent?.trim(),
    'Two sacks of rye.',
  )
  equal(document.querySelector('time')?.getAttribute('datetime') != null, true)
  equal(
    [...document.querySelectorAll('.Update_Meta')].map((p) => p.textContent)
      .includes('Blocks 2: Bake Saturday · Open the stall'),
    true,
  )
})

test('All updates searches history as words settle, keeping the field and selected space', async () => {
  let base = '/updates?in=home'
  let at = new URL(base, 'https://yaks.app')
  let draw = (q?: string) =>
    '<html><head><script data-navigate src="/nav.js"></script></head><body>' +
    renderToStaticMarkup(updatesControls(base, { q }).search) +
    `<main>${q ? 'An archived update' : 'Inbox'}</main></body></html>`
  let { document, window, Event } = parseHTML(draw())
  Object.defineProperty(document, 'URL', { get: () => at.href })
  let requests: string[] = []
  let addresses: string[] = []
  let time = clock()
  start({
    document,
    location: at,
    addEventListener: window.addEventListener.bind(window),
    requestIdleCallback: () => 0,
    DOMParser: window.DOMParser,
    fetch: (url: string) => {
      let asked = new URL(url)
      requests.push(asked.pathname + asked.search)
      if (asked.searchParams.get('q') == 'rain') type('rain date ')
      return Promise.resolve(
        new Response(draw(asked.searchParams.get('q') ?? undefined), {
          headers: { 'Content-Type': 'text/html' },
        }),
      )
    },
  } as unknown as Browsing, {
    read: () => ({ path: base, state: null }),
    write: ({ path }, replace) => {
      addresses.push(replace ? path : 'new entry')
      at.href = new URL(path, at).href
    },
    listen: () => () => {},
    back: () => {},
    forward: () => {},
  })
  searchGets(document, time.after)
  let field = document.querySelector<HTMLInputElement>('input[name=q]')!
  Object.defineProperty(document, 'activeElement', { value: field })
  let selection: number[] = []
  Object.assign(field, {
    setSelectionRange: (start: number, end: number) => selection = [start, end],
  })
  let type = (value: string) => {
    field.value = value
    field.dispatchEvent(new Event('input', { bubbles: true }))
  }
  type('r')
  type('rain')
  await time.advance(250)
  equal(document.querySelector('main')!.textContent, 'Inbox')
  await time.advance(250)
  equal(requests, [base + '&q=rain', base + '&q=rain+date'])
  equal([field.value, selection], ['rain date ', [10, 10]])
  equal(document.querySelector('main')!.textContent, 'An archived update')
  equal(field == document.querySelector('input[name=q]'), true)
  type('')
  await time.advance(250)
  equal(document.querySelector('main')!.textContent, 'Inbox')
  equal(addresses, [base + '&q=rain+date', base])
})
