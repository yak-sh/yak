import { equal, test } from '@yaks/testing'
import { contentsHidden } from '@yaks/ui/container'
import { DIARY, holder, page, roster, watched } from './people_fixture_test.ts'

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
      'ada',
      'bo',
      'cy | Send again',
    ],
    ['Access to some apps', 'ann'],
  ])
  // The rest is in each row's menu, and what takes something away asks first.
  let rows = [...root.querySelectorAll('li[data-context-menu]')]
  equal(rows.map(menu), [
    ['Change role', 'Remove'],
    ['Change role', 'Remove'],
    ['Withdraw'],
    ['Change role', 'Remove'],
  ])
  equal(
    rows.at(-1)!.querySelector('.Rows_Meta')?.textContent,
    'Editor and retired (removed) of Diary',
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

test('someone given several apps is one row, and one role or removal may cover them all', () => {
  let apps = ['Diary', 'Garden', 'Notes'].map((title) => ({
    eid: `app-${title}`,
    slug: title.toLowerCase(),
    title,
  }))
  let { root } = page(watched({
    apps,
    holders: roster(
      ...apps.map((a) => holder('ann', 'viewer', 'grant', a.eid)),
      holder('bo', 'viewer', 'grant', apps[0].eid),
      holder('bo', 'editor', 'grant', apps[1].eid),
    ),
  }))
  equal(cards(root).at(-1), ['Access to some apps', 'ann', 'bo'])
  let [, ann, bo] = [...root.querySelectorAll('li[data-context-menu]')]
  equal(ann.querySelector('.Rows_Meta')?.textContent, 'Viewer of 3 apps')
  equal(
    bo.querySelector('.Rows_Meta')?.textContent,
    'Viewer of Diary, Editor of Garden',
  )
  let offered = (act: string) =>
    [...ann.querySelectorAll(`[data-people=${act}] [name=app] option`)].map((
      o,
    ) => [o.getAttribute('value'), o.textContent])
  let choices = [
    ['diary,garden,notes', 'All 3 apps'],
    ['diary', 'Diary'],
    ['garden', 'Garden'],
    ['notes', 'Notes'],
  ]
  equal(offered('memberRoles'), choices)
  equal(offered('memberRemove'), choices)
})

test('an Operator let in is a sentence with Remove in its menu, and none is offered', () => {
  let { root } = page(watched({
    admitted: [{
      operator: 'space-farm',
      name: 'Hawthorn',
      slug: 'farm',
      title: 'Farm',
      role: 'editor',
    }],
  }))
  equal(cards(root).at(-1), [
    'Operators from other spaces',
    'Hawthorn, Farm’s Operator, can make changes here',
  ])
  equal(menu([...root.querySelectorAll('li')].at(-1)!), ['Remove'])
  equal(
    cards(page().root).some((c) => c[0] == 'Operators from other spaces'),
    false,
  )
})
