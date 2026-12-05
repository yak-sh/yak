import { equal, test } from '@yaks/testing'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { card } from './updates-view.ts'
import type { Update } from './update-rows.ts'

let at = {
  space: { eid: 'space-home', slug: 'home', operator: 'Elihu' },
  apex: 'yaks.app',
}
let apps = [{ eid: 'app-notes', slug: 'notes', title: 'Notes' }]

// One update's card as the page draws it: what its menu offers, what the
// card itself offers to press or follow outside its menu, and what each of
// the menu's presses sends.
let drawn = (more: Partial<Update>) => {
  let u = {
    eid: 'u1',
    at: '2026-11-01T00:00:00Z',
    needs: false,
    unread: false,
    dismissed: false,
    words: 'It happened.',
    ...more,
  }
  let { document } = parseHTML(
    `<html><body>${renderToStaticMarkup(card(at, u, apps))}</body></html>`,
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
    sends: [...menu.querySelectorAll<HTMLButtonElement>('button[form]')].map(
      (b) => {
        let form = document.getElementById(b.getAttribute('form')!)
        let field = form?.querySelector('[type=hidden]')?.getAttribute('name')
        let name = b.getAttribute('name')
        return name ? `${field} ${name}=${b.getAttribute('value')}` : field
      },
    ),
  }
}

test("an update's menu offers what its card does, sent by the card's form", () => {
  equal(drawn({ about: 'app-notes', aboutKind: 'task' }), {
    menu: ['See the chat', 'Open Notes', 'View task', 'Copy link', 'Dismiss'],
    card: ['Dismiss', 'See the chat', 'Open Notes', 'View task'],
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
      menu: ['Blue', 'Red', 'See the chat', 'View decision', 'Copy link'],
      card: ['See the chat', 'View decision', 'Blue', 'Red'],
      sends: ['choose choice=Blue', 'choose choice=Red'],
    },
  )
  equal(drawn({ needs: true, friend: { person: 'p', suggested: false } }), {
    menu: ['Add friend', 'Not now', 'Copy link'],
    card: ['Add friend', 'Not now'],
    sends: ['friend answer=approved', 'friend answer=declined'],
  })
  equal(drawn({ friend: { person: 'p', suggested: false } }).menu, [
    'Copy link',
  ])
})
