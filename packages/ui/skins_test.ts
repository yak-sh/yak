import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { skinChoice, wearSkin } from './skins.ts'

test('a page changes only its chosen kit link and keeps the cascade in place', () => {
  let choices = [
    { name: 'peach', href: 'peach.css' },
    { name: 'plum', href: 'plum.css' },
  ] as const
  let urls = Object.fromEntries(choices.map(({ name, href }) => [name, href]))
  let { document } = parseHTML(
    `<html><head>
    <link rel="stylesheet" href="${skinChoice(choices, 'retired').href}"
      data-skins='${JSON.stringify(urls)}'>
    <link rel="stylesheet" href="app.css"></head></html>`,
  )
  let sheets = () =>
    [...document.querySelectorAll('link')].map((link) =>
      link.getAttribute('href')
    )
  equal(sheets(), ['peach.css', 'app.css'])
  wearSkin('plum', document)
  wearSkin('constructor', document)
  equal(sheets(), ['plum.css', 'app.css'])
  wearSkin('peach', document)
  equal(sheets(), ['peach.css', 'app.css'])
})
