/** The records a step asks for, and a question's choices, as the kit draws
 * them: the first not found is open, found ones are checked and shut, the
 * words below show once every one is found, and each choice's note sits under
 * its words beside its radio. */
import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { renderToStaticMarkup as draw } from 'react-dom/server'
import { type Entry, Records, Setup, specimens } from './Setup.ts'

let found: Entry = {
  purpose: 'Point www.grove.org at yaks.app.',
  type: 'CNAME',
  name: 'www',
  value: 'origin.saas.yaks.app',
  found: true,
}
let mx: Entry = { type: 'MX', name: '@', value: 'mx.yaks.app', priority: 10 }
let spf: Entry = {
  type: 'TXT',
  name: '@',
  value: 'v=spf1 ~all',
  fix: 'Add yaks.app to the record already there.',
}
let words = 'We are finishing up. Nothing more to do.'

let page = (of: Entry[], finishing?: string) =>
  parseHTML(`<body>${draw(h(Records, { of, finishing }))}</body>`).document

test('the first record not found is open; found ones are checked and shut, the rest numbered', () => {
  let doc = page([found, mx, spf])
  equal(
    [...doc.querySelectorAll('details')].map((d) => d.hasAttribute('open')),
    [false, true, false],
  )
  equal(doc.querySelectorAll('.Setup_Check').length, 1)
  equal(
    [...doc.querySelectorAll('.Setup_Number')].map((n) => n.textContent),
    ['2', '3'],
  )
})

test('a found record still opens to what it said', () => {
  equal(
    [...page([found]).querySelectorAll('.Setup_Fields .Copy_Text')].map((c) =>
      c.textContent
    ),
    ['www', 'origin.saas.yaks.app'],
  )
})

test('a record opens to its type, name and value, the name and value each to copy', () => {
  let fields = page([mx]).querySelector('.Setup_Fields')!
  equal(
    [...fields.querySelectorAll('.Copy_Text')].map((c) => c.textContent),
    ['@', 'mx.yaks.app'],
  )
  equal(fields.querySelector('.Pairs_Value')!.textContent, 'MX · priority 10')
})

test('a record with no purpose names its type and name', () => {
  equal(page([mx]).querySelector('.Setup_Name')!.textContent, 'MX @')
})

test('a fix is a negative notice in its record', () => {
  equal(
    page([spf]).querySelector('.Notice-negative')!.textContent,
    'Add yaks.app to the record already there.',
  )
})

test('the words below show once every record is found, and not before', () => {
  equal(page([found, mx], words).querySelector('.Setup_Waiting'), null)
  equal(
    page([found, { ...mx, found: true }], words).querySelector(
      '.Setup_Waiting',
    )!.textContent,
    words,
  )
})

test('a question offers its choices as radios, each note under its words', () => {
  let [, node] = specimens().find(([name]) =>
    name == 'Setup, a question with choices'
  )!
  let doc = parseHTML(`<body>${draw(h('div', null, node))}</body>`).document
  equal(doc.querySelectorAll('input[type="radio"]').length, 2)
  equal(
    doc.querySelector('.Choices_Item .Setup_Choice .Choices_Note')!.textContent,
    'Recommended',
  )
})

test('a step’s mark is its service’s logo, an image', () => {
  let { document } = parseHTML(
    `<body>${draw(h(Setup.Mark, { src: 'https://x.test/logo.svg' }))}</body>`,
  )
  let img = document.querySelector('img.Logo_Mark.Setup_Mark')
  equal(img?.getAttribute('src'), 'https://x.test/logo.svg')
})
