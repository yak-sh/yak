import { equal, test } from '@yaks/testing'
import { contentsHidden } from '@yaks/ui/container'
import {
  DIARY,
  holder,
  page,
  roster,
  SPACE,
  watched,
} from './people_fixture_test.ts'

// The buttons beside a row, or the items of its menu.
let buttons = (li: Element) =>
  [...li.querySelectorAll(':scope > .Rows_Actions .Button:not([hidden])')]
    .map((b) => b.textContent)
let menu = (li: Element) =>
  [...li.querySelectorAll('[role=menuitem]')].map((b) => b.textContent)

// Each card's title, and each of its rows: who, and the buttons beside them.
let cards = (root: HTMLElement) =>
  [...root.querySelectorAll('.Card')].filter((c) =>
    !c.closest('[role=dialog]') && !contentsHidden(c)
  )
    .map((c) => [
      c.querySelector('.Card_Title')?.textContent,
      ...[...c.querySelectorAll('li')].map((li) =>
        [
          li.querySelector('.Rows_Name')?.textContent,
          ...buttons(li),
        ].join(' | ')
      ),
    ])

test('the People page lists members and app guests with their available actions', () => {
  let { root } = page(watched({
    holders: roster(
      holder('bo', 'editor'),
      holder('cy', 'viewer', 'invite'),
      holder('ann', 'editor', 'grant', DIARY.eid),
      { ...holder('ann', 'retired', 'grant', DIARY.eid), place: 'former' },
    ),
  }))
  equal(cards(root).slice(1), [
    [
      'Members · every app',
      'ada | Change role | Remove',
      'bo | Change role | Remove',
      'cy | Send again | Withdraw',
    ],
    ['Diary · app-only access', 'ann | Roles | Remove'],
  ])
  // Each row's menu offers what its buttons do, each sending the same form or
  // opening the same dialog.
  let rows = [...root.querySelectorAll('li[data-context-menu]')]
  equal(rows.map(menu), rows.map(buttons))
  equal(
    [...rows.at(-1)!.querySelectorAll('.Rows_Status .Chip')].map((r) =>
      r.textContent
    ),
    ['Editor', 'retired (removed)'],
  )
  for (let item of root.querySelectorAll('[role=menuitem]')) {
    let to = item.getAttribute('form') ?? item.getAttribute('popovertarget')
    equal(!!root.querySelector(`#${to}`), true)
  }
  // Bo's role is changed in a dialog, his own chosen.
  let role = root.querySelector(`#member-role-${holder('bo', 'editor').place}`)!
  equal(
    [...role.querySelectorAll('[name=roles]')].map((
      r,
    ) => [r.getAttribute('value'), r.hasAttribute('checked')]),
    [['editor', true], ['viewer', false], ['owner', false]],
  )
  equal(
    role.querySelector('[data-people=memberRoles] [name=member-roles]')
      ?.getAttribute('value'),
    'bo@example.com',
  )
  let cy = [...root.querySelectorAll('li')][2]
  equal(cy.querySelector('.Rows_Status')?.textContent, 'viewer')
  let note = cy.querySelector('.Rows_Meta')!.textContent!
  equal(note.includes('not accepted yet'), true)
  equal(note.includes('cy@example.com'), true)
  equal(
    cy.querySelector('[data-people=inviteAgain] [name=again]')
      ?.getAttribute('value'),
    holder('cy', 'viewer', 'invite').place,
  )
  let off = [...root.querySelectorAll('[data-people=memberRemove]')].map((f) =>
    [...f.querySelectorAll('input')].map((i) => i.getAttribute('value'))
  )
  equal(off, [
    ['ada@example.com'],
    ['bo@example.com'],
    ['cy@example.com'],
    ['ann@example.com', DIARY.slug],
  ])
})

test('an invitation may name a friend, or an address, and one app', () => {
  let { root } = page(watched({ friends: ['fay'] }))
  equal(root.querySelector('[name=friend]'), null)
  equal(root.querySelector('legend')?.textContent, 'Role')
  equal(
    [...root.querySelectorAll('[name=role]')].map((
      r,
    ) => [r.getAttribute('value'), r.hasAttribute('checked')]),
    [['editor', true], ['viewer', false], ['owner', false]],
  )
  equal(root.querySelector('[role=combobox]')?.getAttribute('name'), 'invite')
  equal(
    [...root.querySelectorAll('[name=app] option')].map((o) => o.textContent),
    ['All of Gift shop', 'Diary'],
  )
})

test('an Operator let in is listed with a Remove, and only spaces not already in are offered', () => {
  let spaces = [
    { ...SPACE, title: 'Gift shop' },
    { eid: 'space-farm', slug: 'farm', title: 'Farm' },
    { eid: 'space-bake', slug: 'bake', title: '' },
  ]
  let { root } = page(watched({
    spaces,
    admitted: [{
      operator: 'space-farm',
      slug: 'farm',
      title: 'Farm',
      role: 'viewer',
    }],
  }))
  let operators = cards(root).find((c) => c[0] == 'Operators from other spaces')
  equal(operators, [
    'Operators from other spaces',
    'Farm’s Operator | Remove',
  ])
  equal(
    [...root.querySelectorAll('[name=operator] option')].map((o) => [
      o.getAttribute('value'),
      o.textContent,
    ]),
    [['space-bake', 'bake']],
  )
  let alone = page(watched({ spaces: [spaces[0]] })).root
  equal(
    cards(alone).some((c) => c[0] == 'Operators from other spaces'),
    false,
  )
  let offering = page(watched({ spaces: spaces.slice(0, 2) })).root
  equal(
    cards(offering).find((c) => c[0] == 'Operators from other spaces'),
    ['Operators from other spaces'],
  )
})
