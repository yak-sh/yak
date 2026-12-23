import { parseHTML } from 'linkedom'
import { equal, test } from '@yaks/testing'
import { sending, SENT } from './sending.ts'

// A page of forms; `send` submits one by its button and draws the next frame,
// answering which elements wait.
let page = (main = '') => {
  let { window, document } = parseHTML(`<html><body>
    <form id="post" method="post"><button id="go">Go</button></form>
    <form id="tab" target="_blank"><button id="away">Away</button></form>
    <form id="close" method="dialog"><button id="shut">Close</button></form>
    <form id="own"><button id="mine">Mine</button></form>
    <main>${main}</main>
  </body></html>`)
  let frames: (() => void)[] = []
  // Its own object over linkedom's window, which writes what it is given
  // through to globalThis, where every later test file would find it.
  let win = Object.create(window, {
    location: { value: new URL('https://yaks.app/i/a') },
    requestAnimationFrame: { value: (run: () => void) => frames.push(run) },
  })
  document.getElementById('own')!.addEventListener(
    'submit',
    (e: Event) => e.preventDefault(),
  )
  // What the browser sent natively, as its form's fields.
  let sent: string[][] = []
  for (let form of document.querySelectorAll('form')) {
    form.submit = () =>
      sent.push(
        [...form.querySelectorAll('input')].map((i: HTMLInputElement) =>
          `${i.name}=${i.value}`
        ),
      )
  }
  sending(win as unknown as typeof globalThis)
  let busy = () =>
    [...document.querySelectorAll('[aria-busy]')].map((e: Element) => e.id)
  let send = (button: string) => {
    let by = document.getElementById(button)!
    let e = new window.Event('submit', { bubbles: true, cancelable: true })
    Object.defineProperty(e, 'submitter', { value: by })
    by.closest('form')!.dispatchEvent(e)
    for (let run of frames.splice(0)) run()
    return busy()
  }
  let back = (persisted: boolean) => {
    let e = new window.Event('pageshow')
    Object.defineProperty(e, 'persisted', { value: persisted })
    window.dispatchEvent(e)
    return busy()
  }
  // What the person sees in `<main>`: each element shown, by id or tag.
  let shown = () =>
    [...document.querySelector('main')!.children]
      .filter((e: Element) =>
        !e.hasAttribute('hidden') && e.localName != 'template'
      )
      .map((e: Element) => e.id || e.localName)
  return { send, back, shown, sent }
}

test('a form the browser sends shows its button waiting in the next frame', () => {
  let p = page()
  equal(
    ['away', 'shut', 'mine', 'go'].map(p.send),
    [[], [], [], ['go']],
  )
  equal([p.back(false), p.back(true)], [['go'], []])
})

let card = `<template ${SENT}="/elsewhere /login"><h1>Sending</h1></template>
  <p id="lead">Sign in</p>
  <form id="login" method="post" action="/login"><input name="address" value="a@b.c"><button id="code" name="via" value="email">Code</button></form>
  <form id="other" method="post" action="/logout"><button id="out">Out</button></form>
  <form id="far" method="post" action="https://elsewhere.app/login"><button id="farther">Away</button></form>`

test('a send to where the page holds a frame draws it at once and sends behind it', () => {
  let p = page(card)
  equal(p.send('code'), [])
  equal(p.shown(), ['h1'])
  equal(p.sent, [['address=a@b.c', 'via=email']])
  p.back(true)
  equal(p.shown(), ['lead', 'login', 'other', 'far'])
  equal(p.sent.length, 1)
})

test('a send the page holds no frame for is the browser’s, waiting', () => {
  let p = page(card)
  equal([p.send('out'), p.send('farther')], [['out'], ['out', 'farther']])
  equal(p.shown(), ['lead', 'login', 'other', 'far'])
  equal(p.sent, [])
})
