import { searchLists } from '@yaks/ux/search'
import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { WriteRefused } from '@yaks/client'
import { graph } from '../dashboard/page-graph_fixture_test.ts'
import { bindPeople } from './people-browser.ts'
import { managePath } from '@yaks/platform/routes'
import {
  byLine,
  DIARY,
  holder,
  page,
  roster,
  SPACE,
  watched,
} from './people_fixture_test.ts'
import {
  admitted,
  appRoleRow,
  holderRows,
  holders,
  invitableRows,
} from './people-rows.ts'

let names = (root: Element) =>
  [...root.querySelectorAll('.Rows_Name')].map((n) => n.textContent)

// The page bound to a graph holding `rows`, its writes answered by `answer`.
let bound = (
  rows = watched(),
  answer = (b: Bundle[]) => Promise.resolve(b),
) => {
  let at = page(rows)
  let g = graph(answer)
  for (let [line, held] of byLine(rows)) g.set(line, held)
  bindPeople(at.root, g)
  return { ...at, g }
}

let flush = () => new Promise((r) => setTimeout(r, 0))

let press = (
  at: Pick<ReturnType<typeof bound>, 'window'>,
  form: HTMLFormElement,
) => {
  form.dispatchEvent(
    new at.window.Event('submit', { bubbles: true, cancelable: true }),
  )
  return flush()
}

let said = (form: Element) => {
  let s = form.querySelector<HTMLElement>('[data-said]')!
  return [s.textContent, s.hidden]
}

test('the People page draws its rows again as they move', () => {
  let at = bound(watched({ holders: roster(holder('cy', 'viewer', 'invite')) }))
  equal(names(at.root), ['ada', 'cy'])
  at.g.set(
    holders(SPACE.eid),
    holderRows('person-ada', SPACE.eid, roster(holder('cy', 'viewer'))),
  )
  equal(names(at.root), ['ada', 'cy'])
  equal(at.root.textContent!.includes('not accepted yet'), false)
  at.g.set(holders(SPACE.eid), holderRows('person-ada', SPACE.eid, roster()))
  equal(names(at.root), ['ada'])
})

test('until its rows are in, the People page stays as the server drew it', () => {
  let { root } = page()
  let before = root.innerHTML
  bindPeople(root, graph((b) => Promise.resolve(b)))
  equal(root.innerHTML, before)
})

test('an app without grants gains its custom choices while the invitation stays intact', async () => {
  let rows = watched()
  let at = bound(rows)
  let email = at.root.querySelector<HTMLInputElement>('[name=invite]')!
  email.value = 'di@example.com'
  let select = at.root.querySelector<HTMLSelectElement>('#invite-app')!
  for (let o of select.querySelectorAll('option')) {
    o.toggleAttribute('selected', o.getAttribute('value') == DIARY.slug)
  }
  select.dispatchEvent(new at.window.Event('change', { bubbles: true }))
  await flush()
  at.g.set(holders(SPACE.eid), [
    ...rows.holders,
    appRoleRow({ app: DIARY.eid, name: 'writer', title: 'Writer' }),
  ])
  let form = at.root.querySelector<HTMLFormElement>('[data-people=memberAdd]')!
  for (let role of form.querySelectorAll('[name=roles]')) {
    role.toggleAttribute('checked', role.getAttribute('value') == 'writer')
  }
  await press(at, form)
  equal(at.g.wrote[0][0].memberAdd, {
    space: SPACE.eid,
    app: DIARY.slug,
    email: 'di@example.com',
    roles: 'writer',
  })
})

test('a failed Operator query keeps the drawn rows and the forms working', async () => {
  let { root, window } = page(watched({
    admitted: [{
      operator: 'space-bake',
      slug: 'bake',
      title: 'Bake',
      role: 'editor',
    }],
  }))
  let g = graph((bundles) => Promise.resolve(bundles))
  let stop = bindPeople(root, {
    watch(line) {
      let w = g.watch(line)
      return line == admitted(SPACE.eid)
        ? { ...w, ready: false, refused: 'Operator access did not load.' }
        : { ...w, ready: false }
    },
    mutate: g.mutate,
  })
  equal(
    root.querySelector('[data-people-status]')?.textContent,
    'People could not refresh. Reload the page to try again.',
  )
  equal(root.querySelectorAll('[data-people=operatorOut]').length, 1)
  let form = root.querySelector<HTMLFormElement>('[data-people=operatorOut]')!
  await press({ window }, form)
  equal(g.wrote[0][0].operatorOut, {
    space: SPACE.eid,
    operator: 'space-bake',
  })
  stop()
})

test('an invitation is written through the page graph, and its form says what came of it', async () => {
  let at = bound(watched(), (b) =>
    Promise.resolve(
      b.map((x) => ({
        ...x,
        memberAdd: { ...x.memberAdd as object, said: 'Invitation sent.' },
      })),
    ))
  let form = at.root.querySelector<HTMLFormElement>('[data-people=memberAdd]')!
  let email = form.querySelector<HTMLInputElement>('[name=invite]')!
  email.value = ' bo@example.com '
  for (let o of form.querySelectorAll('[name=app] option')) {
    o.toggleAttribute('selected', o.getAttribute('value') == DIARY.slug)
  }
  await press(at, form)
  equal(at.g.wrote.map((b) => b[0].memberAdd), [{
    space: SPACE.eid,
    email: 'bo@example.com',
    app: DIARY.slug,
    role: 'editor',
  }])
  equal(said(form), ['Invitation sent.', false])
  equal(form.querySelector<HTMLInputElement>('[name=invite]')!.value, '')
  // A redraw as the invitation comes in keeps what the form said.
  at.g.set(
    holders(SPACE.eid),
    holderRows(
      'person-ada',
      SPACE.eid,
      roster(holder('bo', 'editor', 'invite', DIARY.eid)),
    ),
  )
  equal(names(at.root), ['ada', 'bo'])
  equal(said(form), ['Invitation sent.', false])
})

test('a refused invitation says why, and keeps what was typed', async () => {
  let at = bound(watched(), () =>
    Promise.reject(
      new WriteRefused([], {
        error: 'arguments',
        message: 'That address cannot be invited.',
      }),
    ))
  let form = at.root.querySelector<HTMLFormElement>('[data-people=memberAdd]')!
  let email = form.querySelector<HTMLInputElement>('[name=invite]')!
  email.value = 'nobody@example.com'
  await press(at, form)
  equal(email.value, 'nobody@example.com')
  equal(
    form.querySelector('[role=alert]')?.textContent,
    'That address cannot be invited.',
  )
})

test('an invitation refused until the person gives their email asks for it with a field', async () => {
  let at = bound(watched(), () =>
    Promise.reject(
      new WriteRefused([], {
        error: 'access',
        message: 'member_add needs their email first. Call it again.',
        ask: 'email',
      }),
    ))
  let form = at.root.querySelector<HTMLFormElement>('[data-people=memberAdd]')!
  let email = form.querySelector<HTMLInputElement>('[name=invite]')!
  email.value = 'friend@example.com'
  await press(at, form)
  equal(email.value, 'friend@example.com')
  equal(form.querySelector('[role=alert]')?.textContent ?? '', '')
  let keep = at.root.querySelector<HTMLFormElement>('form[action="/login"]')!
  equal(
    [
      keep.querySelector('.Card_Title')?.textContent,
      keep.querySelector<HTMLInputElement>('[name=address]')?.type,
      keep.querySelector<HTMLInputElement>('[name=return]')?.value,
      keep.querySelector('[type=submit]')?.textContent,
    ],
    [
      'Keep this space',
      'email',
      managePath('people', SPACE.slug),
      'Send me a code',
    ],
  )
})

// The recipients chosen, each a pill whose cross says whom it takes back.
let chosen = (at: Element) =>
  [...at.querySelectorAll('.Pills_Item button')].map((b) => b.textContent)

test('a named recipient and an email are invited together with the chosen role', async () => {
  let at = bound(watched({ friends: ['fay'] }))
  let form = at.root.querySelector<HTMLFormElement>('[data-people=memberAdd]')!
  let input = form.querySelector<HTMLInputElement>('[name=invite]')!
  let type = async (text: string) => {
    input.value = text
    input.dispatchEvent(new at.window.Event('input', { bubbles: true }))
    await flush()
  }
  await type('fa')
  let option = form.querySelector<HTMLElement>('.Choices_Item')!
  equal(option.textContent, 'fay')
  option.dispatchEvent(new at.window.Event('click', { bubbles: true }))
  await flush()
  equal(chosen(form), ['Remove fay'])
  await type('bo@example.com')
  await press(at, form)
  equal(at.g.wrote.map(([b]) => b.memberAdd), [
    { space: SPACE.eid, friend: 'person-fay', role: 'editor' },
    { space: SPACE.eid, email: 'bo@example.com', role: 'editor' },
  ])
  equal(chosen(form), [])
})

test('recipient suggestions rank name, handle and email', async () => {
  let at = bound({
    ...watched(),
    friends: invitableRows('person-ada', [
      { person: 'admin', name: 'Admin', handle: 'admin' },
      { person: 'email', name: 'Alix', email: 'm@example.com' },
      { person: 'handle', name: 'Blair', handle: 'maker' },
      { person: 'graham', name: 'Graham', handle: 'graham' },
      { person: 'name', name: 'Riley Morgan', handle: 'riley' },
    ], SPACE.eid),
  })
  let field = at.root.querySelector<HTMLInputElement>('[role=combobox]')!
  let options = () =>
    [...at.root.querySelectorAll('[role=option]')]
      .map((
        option,
      ) => [
        option.querySelector('.Choices_Text')?.textContent,
        option.querySelector('.Choices_Note')?.textContent,
      ])
  field.value = 'm'
  field.dispatchEvent(new at.window.Event('input', { bubbles: true }))
  await flush()
  equal(options(), [
    ['Riley Morgan', '@riley'],
    ['Blair', '@maker'],
    ['Alix', 'm@example.com'],
    ['m', 'Invite by link'],
  ])
  at.root.querySelector('[role=option]')!.dispatchEvent(
    new at.window.Event('click', { bubbles: true }),
  )
  await flush()
  equal(options(), [])
  equal(chosen(at.root), ['Remove Riley Morgan'])
  equal(field.value, '')
  equal(at.g.wrote, [])
})

test('each row button writes its act, naming the row', async () => {
  let at = bound(watched({
    holders: roster(
      holder('cy', 'viewer', 'invite'),
      holder('ann', 'editor', 'grant', DIARY.eid),
    ),
    spaces: [
      { ...SPACE, title: 'Gift shop' },
      { eid: 'space-farm', slug: 'farm', title: 'Farm' },
    ],
    admitted: [{
      operator: 'space-bake',
      slug: 'bake',
      title: 'Bake',
      role: 'editor',
    }],
  }))
  for (
    let act of [
      'inviteAgain',
      'memberRemove',
      'operatorAdmit',
      'operatorOut',
    ]
  ) {
    for (
      let form of at.root.querySelectorAll<HTMLFormElement>(
        `[data-people=${act}]`,
      )
    ) await press(at, form)
  }
  equal(
    at.g.wrote.map(([b]) => Object.entries(b).find(([k]) => k != 'entity')),
    [
      ['inviteAgain', {
        space: SPACE.eid,
        invite: holder('cy', 'viewer', 'invite').place,
      }],
      ['memberRemove', { space: SPACE.eid, email: 'ada@example.com' }],
      ['memberRemove', { space: SPACE.eid, email: 'cy@example.com' }],
      ['memberRemove', {
        space: SPACE.eid,
        email: 'ann@example.com',
        app: DIARY.slug,
      }],
      ['operatorAdmit', {
        space: SPACE.eid,
        operator: 'space-farm',
        role: 'editor',
      }],
      ['operatorOut', { space: SPACE.eid, operator: 'space-bake' }],
    ],
  )
})

test('people search keeps filtering incoming rows without disturbing an invitation', async () => {
  let { root, document, window, g } = bound()
  searchLists(document)
  let draft = root.querySelector<HTMLInputElement>('#invite-email')!
  draft.value = 'pat@example.com'
  let field = document.querySelector<HTMLInputElement>(
    'header input[type=search]',
  )!
  let search = (q: string) => {
    field.value = q
    field.dispatchEvent(new window.Event('input', { bubbles: true }))
  }
  let shown = () =>
    [...root.querySelectorAll('[data-search-text]:not([hidden]) .Rows_Name')]
      .map((row) => row.firstChild?.textContent)
  search('CY@example.com viewer')
  equal(shown(), [])
  g.set(
    holders(SPACE.eid),
    holderRows(
      'person-ada',
      SPACE.eid,
      roster(holder('cy', 'viewer'), holder('pat', 'editor')),
    ),
  )
  await flush()
  equal(shown(), ['cy'])
  search('')
  equal(shown(), ['ada', 'cy', 'pat'])
  equal(
    root.querySelector<HTMLInputElement>('#invite-email')?.value,
    'pat@example.com',
  )
})

test('a name or a number typed makes an invite link to copy, share or text', async () => {
  let link = 'https://yaks.app/invite/abcdefghjkmnpqrs'
  let at = bound(watched(), (b) =>
    Promise.resolve(
      b.map((x) => ({
        ...x,
        memberAdd: {
          ...x.memberAdd as object,
          said: 'Invite link made.',
          link,
        },
      })),
    ))
  let form = at.root.querySelector<HTMLFormElement>('[data-people=memberAdd]')!
  let invite = async (who: string) => {
    form.querySelector<HTMLInputElement>('[name=invite]')!.value = who
    await press(at, form)
    await flush()
    return at.root.querySelector(`[aria-label="Invite link for ${who}"]`)!
  }
  let sam = await invite('Sam Reed')
  equal(sam.querySelector('.Copy_Text')?.textContent, link)
  equal(sam.querySelector('.Invite_Code')?.getAttribute('href'), link)
  equal(sam.querySelector('a[href^="sms:"]'), null)
  let number = await invite('(269) 555-0142')
  equal(
    number.querySelector('a[href^="sms:"]')?.getAttribute('href'),
    `sms:2695550142?&body=${
      encodeURIComponent(`Join me on Gift shop. ${link}`)
    }`,
  )
  equal(at.g.wrote.map(([b]) => b.memberAdd), [
    { space: SPACE.eid, name: 'Sam Reed', role: 'editor' },
    { space: SPACE.eid, phone: '2695550142', role: 'editor' },
  ])
})

test('an unused invite link is listed under its name, and Withdraw names it', async () => {
  let link = 'https://yaks.app/invite/abcdefghjkmnpqrs'
  let at = bound(watched({
    holders: roster({
      ...holder('Sam', 'viewer', 'link'),
      email: null,
      link,
    }),
  }))
  equal(names(at.root), ['ada', 'Sam'])
  equal(at.root.textContent!.includes('Invite link, not used yet'), true)
  equal(at.root.querySelector('.Copy_Text')?.textContent, link)
  await press(at, at.root.querySelector('[data-people=linkRemove]')!)
  equal(at.g.wrote[0][0].linkRemove, {
    space: SPACE.eid,
    invite: holder('Sam', 'viewer', 'link').place,
  })
})
