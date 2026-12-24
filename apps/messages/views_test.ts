import { test } from '@yaks/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { parseHTML } from 'linkedom'
import { gather, NUMBERS, timed } from './model.js'
import { frame, screen } from './views.js'

let rows = [
  { entity: { eid: 'church' }, congregation: { name: 'Locust Grove Church' } },
  { entity: { eid: 'prayer' }, group: {}, doc: { title: 'Prayer' } },
  {
    entity: { eid: 'ana' },
    individual: { first: 'Ana', last: 'Yoder', phone: '(269) 555-0142' },
  },
  {
    entity: { eid: 'bo' },
    individual: { first: 'Bo', last: 'Hertzler', phone: '269-555-0143' },
  },
  { entity: { eid: 'm1' }, membership: { group: 'prayer', person: 'ana' } },
  { entity: { eid: 'm2' }, membership: { group: 'prayer', person: 'bo' } },
  {
    entity: { eid: 'c1' },
    sms_consent: { person: 'ana', consent: 'yes', at: '2026-11-01T00:00:00Z' },
  },
  { entity: { eid: 'ana' }, phone: { number: '+12695550142' } },
  {
    entity: { eid: 'b1' },
    broadcast: { group: 'prayer' },
    doc: { body: 'Pray for Ruth.' },
    created: { at: '2026-11-02T10:00:00Z', by: { eid: 'jeff', name: 'Jeff' } },
  },
  {
    entity: { eid: 's1' },
    text: { to: '+12695550142' },
    doc: { body: 'Pray for Ruth.' },
    deliver: { to: 'ana' },
    copy: { broadcast: 'b1' },
    delivered: { at: '2026-11-02T10:01:00Z' },
  },
  {
    entity: { eid: 't1' },
    text: {
      from: '+12695550142',
      to: '+12695550100',
      at: '2026-11-02T11:00:00Z',
    },
    doc: { body: 'Amen <3' },
  },
]
let m = gather(rows)
let now = new Date('2026-11-04T12:00:00Z')
let office = { writes: true, person: 'jeff' },
  member = { writes: false, person: 'ana' }
// What a person sees at `path`: the page, and the review dialog over it.
let page = (
  church: typeof m,
  path: string,
  who: typeof office,
  ui: object,
) => {
  let { body, review } = screen(church, path, who, { now, ...ui })
  return parseHTML(`<main>${body}</main><dialog>${review ?? ''}</dialog>`)
    .document
}
let at = (path: string, who = office, ui = {}) => page(m, path, who, ui)
let text = (d: Document, sel: string) =>
  [...d.querySelectorAll(sel)].map((e) =>
    e.textContent!.replace(/\s+/g, ' ').trim()
  )

test('deep links select their section in the navigation', () => {
  for (
    let [path, section] of [
      ['inbox/+12695550142', 'inbox'],
      ['sent/b1', 'send'],
      ['lists/prayer', 'lists'],
    ]
  ) {
    let { tab } = screen(m, path, office, { now })
    let { document } = parseHTML(String(frame(m, tab, 1)))
    assertEquals(
      [...document.querySelectorAll('nav a[aria-current="page"]')].map((a) =>
        a.getAttribute('href')
      ),
      [section],
    )
  }
})

test('the inbox lists who wrote, waiting first, their words escaped', () => {
  let d = at('')
  assertEquals(text(d, '.row.new b'), ['Ana Yoder'])
  assertEquals(text(d, '.row .snip'), ['Amen <3'])
})

test('a conversation shows the broadcast they answered and a reply box for the office', () => {
  let d = at('inbox/+12695550142')
  assertEquals(text(d, '.bubble small'), [
    'Mon · To the Prayer list · Sent',
    'Mon',
  ])
  assertEquals(
    d.querySelector('form[data-form=reply]')?.getAttribute('data-id'),
    '+12695550142',
  )
  assertEquals(at('inbox/+12695550142', member).querySelector('form'), null)
})

test('the numbers field describes its own validation status', () => {
  let words = 'Paste or type at least one phone number.'
  let ready = at('send', office, { group: NUMBERS })
  let missing = at('send', office, { group: NUMBERS, numbersStatus: words })
  assertEquals(
    ready.querySelector('#broadcast-numbers')?.getAttribute('aria-invalid'),
    'false',
  )
  let field = missing.querySelector('#broadcast-numbers')
  assertEquals(field?.getAttribute('aria-invalid'), 'true')
  assertStringIncludes(
    field?.getAttribute('aria-describedby') ?? '',
    'numbers-status',
  )
  assertEquals(text(missing, '#numbers-status[role=status]'), [words])
})

test('sending reviews who it reaches and who it skips before anything goes', () => {
  let d = at('send', office, {
    group: 'prayer',
    confirm: 'prayer',
    body: 'Pray for Ruth.',
  })
  assertEquals(text(d, '.choice small'), ['1 person'])
  assertEquals(text(d, '.confirm h3'), ['Send to 1 person on the Prayer list?'])
  assertStringIncludes(
    text(d, '.confirm p')[0],
    "1 person won't get it: 1 has not agreed to texts",
  )
  assertEquals(text(d, '.confirm blockquote'), [
    'Pray for Ruth.',
  ])
})

test('phone number review names known people and shows invalid and unconsented entries', () => {
  let numbers = '+1 (269) 555-0142, junk\n269.555.0143 269 555 0144'
  let d = at('send', office, {
    group: 'numbers',
    confirm: 'numbers',
    numbers,
    body: 'Hello',
  })
  assertEquals(text(d, '.confirm h3'), ['Send to 1 number?'])
  assertEquals(text(d, '.confirm .muted')[0], '3 numbers · 3 entries skipped')
  assertEquals(text(d, '.confirm li b'), [
    'Ana Yoder',
    'Bo Hertzler',
    '(269) 555-0144',
    'junk',
  ])
  assertStringIncludes(text(d, '.confirm li')[1], 'has not agreed')
  assertStringIncludes(text(d, '.confirm li')[3], 'invalid US phone number')
})

test('a sent message says who it reached', () => {
  let d = at('sent/b1')
  assertEquals(text(d, '.tally'), ['1 sent'])
  assertEquals(text(d, '.people li'), ['Ana Yoder'])
})

// The same church with `more` rows, drawn at `path`.
let drawn = (more: object[], path: string, ui = {}) =>
  page(gather([...rows, ...more]), path, office, ui)

test('sending says how long the text is, and refuses one the line cannot carry', () => {
  for (let group of ['prayer', NUMBERS]) {
    let draft = (length: number) =>
      at('send', office, {
        group,
        confirm: group,
        numbers: '(269) 555-0142',
        body: 'a'.repeat(length),
      })
    let hint = (d: Document) => {
      let id = d.getElementById('broadcast-text')!.getAttribute(
        'aria-describedby',
      )!
      return d.getElementById(id)!.textContent!
    }
    let disabled = (d: Document) =>
      d.querySelector('[data-act=send]')!.hasAttribute('disabled')

    let sms = draft(160),
      mms = draft(161),
      max = draft(2048),
      long = draft(2049)
    assertStringIncludes(hint(sms), '160 characters · one text')
    assertStringIncludes(hint(mms), '161 characters')
    assertStringIncludes(hint(mms), 'MMS')
    assertEquals([disabled(sms), disabled(mms), disabled(max)], [
      false,
      false,
      false,
    ])
    assertStringIncludes(hint(long), '2049 characters · too long')
    assertStringIncludes(text(long, '.confirm')[0], 'too long to send')
    assertEquals(disabled(long), true)
  }
})

test('sending past the day’s limit says how many can go and that the rest can go tomorrow', () => {
  let used = Array.from({ length: 100 }, (_, i) => ({
    entity: { eid: `u${i}` },
    text: {},
    doc: { body: 'x' },
    deliver: { to: 'bo' },
    delivered: { at: '2026-11-04T08:00:00Z' },
  }))
  let d = drawn(used, 'send', {
    group: 'prayer',
    confirm: 'prayer',
    body: 'Pray.',
  })
  assertStringIncludes(
    text(d, '.confirm .bad')[0],
    '100 texts went in the last day',
  )
  assertStringIncludes(text(d, '.confirm .bad')[0], 'only 0 of these 1 can go')
  let free = drawn([], 'send', {
    group: 'prayer',
    confirm: 'prayer',
    body: 'Pray.',
  })
  assertEquals(free.querySelector('.confirm .bad'), null)
})

test('a send that stopped short offers to send again to the people it missed', () => {
  let missed = {
    entity: { eid: 's2' },
    text: { to: '+12695550143' },
    doc: { body: 'Pray for Ruth.' },
    deliver: { to: 'bo' },
    copy: { broadcast: 'b1' },
    bounced: { at: '2026-11-02T10:01:00Z', reason: 'Send it again tomorrow.' },
  }
  let d = drawn([missed, {
    entity: { eid: 'c2' },
    sms_consent: { person: 'bo' },
  }], 'sent/b1')
  assertEquals(text(d, '.tally'), ['1 sent · 1 not sent'])
  assertEquals(text(d, '[data-act=again]'), ['Send again to 1 person'])
  assertEquals(
    drawn([missed], 'sent/b1').querySelector('[data-act=again]'),
    null,
  )
  assertEquals(drawn([], 'sent/b1').querySelector('[data-act=again]'), null)
})

test('a list shows each person and why one will not get texts', () => {
  let d = at('lists/prayer', office, { words: 'yod' })
  assertEquals(text(d, '.list-members li .profile-link'), [
    'Bo Hertzler',
    'Ana Yoder',
  ])
  assertStringIncludes(
    text(d, '.list-members li')[0],
    'has not agreed to texts',
  )
  assertEquals(text(d, '.add .people li .profile-link'), [])
})

test('a group send from a number with no 10DLC campaign warns that carriers block it, and still sends', () => {
  let ui = { group: 'prayer', confirm: 'prayer', body: 'Pray.' }
  let warned = (line: object | null) =>
    text(drawn([], 'send', { ...ui, line }), '.confirm .bad')
      .some((t) => t.includes('carriers block group texts'))
  assertEquals(warned({ number: '+12694890000', campaign: null }), true)
  assertEquals(warned({ number: '+12694890000', campaign: 'CX7Y2ZQ' }), false)
  assertEquals(warned({ number: '+18335550100', campaign: null }), false)
  assertEquals(warned({ number: null, campaign: null }), false)
  assertEquals(warned(null), false)
  let d = drawn([], 'send', {
    ...ui,
    line: { number: '+12694890000', campaign: null },
  })
  assertEquals(
    d.querySelector('[data-act=send]')?.hasAttribute('disabled'),
    false,
  )
})

let held = (deliver = {}, more = {}) => ({
  entity: { eid: 'hold' },
  doc: { body: 'We kept your place.' },
  text: { to: '+12695550142' },
  deliver: { to: 'ana', ...deliver },
  created: { at: now.toISOString(), by: { name: 'Jeff' } },
  ...more,
})

test('only an unclaimed text offers Unsend in the thread and broadcast receipt', () => {
  let copy = { copy: { broadcast: 'b1' } }
  let queue = held({ waiting: 'provider debugging details' }, copy)
  for (let path of ['inbox/+12695550142', 'sent/b1']) {
    let d = drawn([queue], path)
    assertEquals(
      d.querySelector('[data-act=unsend]')?.getAttribute('data-id'),
      'hold',
    )
    assertStringIncludes(text(d, 'main')[0], 'try again')
    assertEquals(
      text(d, 'main')[0].includes('debugging'),
      false,
    )
    let busy = drawn([held({ tried: now.toISOString() }, copy)], path)
    assertEquals(busy.querySelector('[data-act=unsend]'), null)
    let read = screen(gather([...rows, queue]), path, member, { now })
    assertEquals(String(read.body).includes('data-act="unsend"'), false)
  }
})

test('withdrawing one copy keeps a draft out of bulk retries', () => {
  let d = drawn([held({}, {
    text: { to: '+12695550143' },
    deliver: { to: 'bo', withdrawn: now.toISOString() },
    copy: { broadcast: 'b1' },
  })], 'sent/b1')
  assertEquals(text(d, '.tally'), ['1 sent · 1 draft'])
  assertEquals(text(d, '[data-act=use]'), ['Use draft'])
  assertEquals(d.querySelector('[data-act=again], [data-act=unsend]'), null)
})

test('an unresolved delivery never offers another send when checking stops', () => {
  let at = now.toISOString()
  let d = drawn([held({ tried: at, unsure: at }, {
    bounced: { at, reason: 'No confirmation.' },
    copy: { broadcast: 'b1' },
  })], 'sent/b1')
  assertEquals(text(d, '.tally'), ['1 unconfirmed'])
  assertEquals(d.querySelector('[data-act=again], [data-act=unsend]'), null)
})

test('a stopped retry can become a draft without claiming another attempt is coming', () => {
  let d = drawn(
    [held({ stopped: now.toISOString(), waiting: 'outage' })],
    'inbox/+12695550142',
  )
  let last = text(d, '.bubble.out').at(-1)!
  assertStringIncludes(last, 'retries have stopped')
  assertEquals(last.includes('try again'), false)
  assertStringIncludes(last, 'Unsend')
})

test('missing registration information leaves the message and send control available', () => {
  let d = at('send', office, {
    confirm: 'prayer',
    body: 'Please call.',
    lineUnavailable: true,
  })
  assertStringIncludes(text(d, '.confirm .bad')[0], 'registration')
  assertEquals(text(d, '.confirm blockquote'), ['Please call.'])
  assertEquals(
    d.querySelector('[data-act=send]')?.hasAttribute('disabled'),
    false,
  )
})

test('the review counts texts sent outside the app, and says when it could not', () => {
  let ui = { confirm: 'prayer', body: 'Pray.' }
  let sent = Array.from(
    { length: 100 },
    (_, i) => ({ id: `o${i}`, at: '2026-11-04T08:00:00Z' }),
  )
  let status = (d: Document) => !!d.querySelector('.confirm #sent-status')
  let full = at('send', office, { ...ui, sent })
  assertStringIncludes(text(full, '.confirm .bad')[0], 'only 0 of these')
  assertEquals(status(full), false)
  for (let sentStatus of ['checking', 'unavailable']) {
    let d = at('send', office, { ...ui, sentStatus })
    assertEquals(status(d), true)
    assertEquals(
      d.querySelector('[data-act=send]')?.hasAttribute('disabled'),
      false,
    )
  }
})

test('a send for later says when it goes, and its receipt offers to cancel it', () => {
  let when = '2026-11-05T12:00:00Z'
  let review = at('send', office, {
    group: 'prayer',
    confirm: 'prayer',
    body: 'Pray.',
    at: when,
  })
  assertStringIncludes(text(review, '#send-time')[0], timed(when))
  assertEquals(text(review, '[data-act=send]'), ['Schedule'])
  let later = {
    entity: { eid: 'later' },
    text: { to: '+12695550142' },
    doc: { body: 'Pray.' },
    deliver: { to: 'ana', at: when },
    copy: { broadcast: 'b2' },
  }
  let b2 = {
    entity: { eid: 'b2' },
    broadcast: { group: 'prayer' },
    doc: { body: 'Pray.' },
  }
  let church = gather([...rows, b2, later], now)
  let d = page(church, 'sent/b2', office, {})
  assertStringIncludes(text(d, '.tally')[0], '1 scheduled')
  assertEquals(d.querySelectorAll('[data-act=unschedule]').length, 1)
  assertEquals(
    page(church, 'sent/b2', member, {}).querySelector('[data-act=unschedule]'),
    null,
  )
})

test('the review counts the day a scheduled send goes on, scheduled texts included', () => {
  let when = '2026-11-05T12:00:00Z'
  let booked = Array.from({ length: 100 }, (_, i) => ({
    entity: { eid: `u${i}` },
    text: {},
    doc: { body: 'x' },
    deliver: { to: 'bo', at: when },
  }))
  let church = gather([...rows, ...booked], now)
  let review = (ui: object) =>
    page(church, 'send', office, {
      group: 'prayer',
      confirm: 'prayer',
      body: 'Pray.',
      ...ui,
    })
  assertStringIncludes(
    text(review({ at: when }), '.confirm .bad')[0],
    'only 0 of these 1 can go',
  )
  assertEquals(review({}).querySelector('.confirm .bad'), null)
})
