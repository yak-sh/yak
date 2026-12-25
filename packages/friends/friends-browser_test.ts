import { equal, test } from '@yaks/testing'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { createElement as h } from 'react'
import { parseHTML } from 'linkedom'
import { graph } from '../dashboard/page-graph_fixture_test.ts'
import { bindFriends } from '@yaks/friends/friends-browser'
import { type FriendsView, friendsView } from '@yaks/friends/friends-view'
import { ACCOUNT, accountRow } from '@yaks/dashboard/account-rows'

let ADA = 'person-ada'
let view: FriendsView = { person: ADA }

let page = () => {
  let html = renderToString(
    h(
      'div',
      { 'data-view': 'friends', 'data-friends-view': JSON.stringify(view) },
      friendsView(view, { hidden: false }),
    ),
  )
  let { document } = parseHTML(`<html><body>${html}</body></html>`)
  return document.querySelector<HTMLElement>('[data-view]')!
}

let chosen = (root: Element) =>
  root.querySelector('#presence-friends option[selected]')?.textContent

test('the Friends page holds its setting as the account row moves, and opens friends', () => {
  let root = page()
  let g = graph((b) => Promise.resolve(b))
  bindFriends(root, g)
  equal(chosen(root), 'Yes')
  g.set(ACCOUNT, [
    accountRow(ADA, { name: 'Ada', email: 'a@x', hidden: true }),
  ])
  equal(chosen(root), 'No')
  equal(
    root.querySelector('[data-dock-open]')?.textContent,
    'Open friends',
  )
})
