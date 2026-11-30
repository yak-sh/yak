import { type Bundle, type Comp, mint } from '@yaks/graph'
import { test, until } from '@yaks/testing'
import { mount } from '@yaks/tui/testing'
import { assert, assertEquals } from '@std/assert'
import { createElement as h } from 'react'
import { App } from './app.ts'
import { frontend } from './frontend.ts'
import type { UIAgent } from './panels.ts'
import { dress } from './sheet.ts'

let offer = (name: string, provider: string): Bundle => ({
  entity: { eid: mint() },
  model: { name },
  provider: { name: provider },
})
let first = offer('a/model', 'openrouter')
let second = offer('gpt-6-astra', 'openai')
let choices = [first, second]

let picker = async () => {
  let ui = frontend()
  let id = mint()
  let starts: { text: string; model?: string }[] = []
  let selected: [string, string][] = []
  let empty = () => Promise.resolve([])
  let agent: UIAgent = {
    models: () => Promise.resolve({ choices }),
    selectModel: (session, model) => {
      selected.push([session, model])
      return Promise.resolve()
    },
    start: (text, opts) => {
      starts.push({ text, model: opts?.model })
      return Promise.resolve(id)
    },
    sessions: empty,
    tasks: empty,
    children: empty,
    transcript: empty,
    send: () => Promise.reject(new Error('Unexpected message')),
    taskEntry: () => Promise.reject(new Error('Unexpected task')),
    line: () => '',
    entry: () => null,
  }
  let terminal = await mount(
    () => h(App, { agent, frontend: ui, subscribe: () => () => {} }),
    110,
    30,
    dress,
  )
  return {
    ui,
    id,
    starts,
    selected,
    text: terminal.text,
    send: terminal.send,
    draft: () => ui.draft.value[0].draft as Comp,
    keys: () => ui.keyboard.value[0].keyboard as Comp,
    view: () => ui.view.value[0].frontend as Comp,
    shown: () => until(() => terminal.text().includes('Enter choose')),
    close: async () => {
      terminal.free()
      await ui.close()
    },
  }
}

test('m chooses a model for a new draft; existing choice is passive, Esc preserves draft', async () => {
  let page = await picker()
  try {
    await page.send('my draft')
    await page.send('\x1bm') // alt-m does not steal text
    await page.send('\x1b')
    await page.send('m')
    await page.shown()
    await page.send('\r')
    await until(() => !page.keys().models)
    assertEquals(page.view().newModel, first.entity.eid)
    assertEquals(page.starts, [])
    await page.send('i\r')
    await until(() => page.view().selected === page.id)
    assertEquals(page.starts, [{ text: 'my draft', model: first.entity.eid }])
    await page.send('untouched')
    await page.send('\x1b')
    await page.send('m')
    await page.shown()
    await page.send('j')
    await page.send('\x1b')
    assertEquals(page.draft().text, 'untouched')
    assertEquals(page.selected, [])
    await page.send('m')
    await page.shown()
    await page.send('j\r')
    await until(() => !page.keys().models)
    assertEquals(page.selected, [[page.id, second.entity.eid]])
    assertEquals(page.starts.length, 1)
  } finally {
    await page.close()
  }
})

test('model row mouse selection preserves INSERT and does not submit a draft', async () => {
  let page = await picker()
  try {
    await page.send('keep me')
    page.ui.keys({ models: true })
    await until(() => page.text().includes('○ gpt-6-astra'))
    let lines = page.text().split('\n')
    let y = lines.findIndex((line) => line.includes('○ gpt-6-astra'))
    assert(y >= 0)
    let x = lines[y].indexOf('gpt-6-astra')
    await page.send(`\x1b[<0;${x + 1};${y + 1}M\x1b[<0;${x + 1};${y + 1}m`)
    await until(() => !page.keys().models)
    assertEquals(page.view().newModel, second.entity.eid)
    assertEquals(page.draft().text, 'keep me')
    assertEquals(page.keys().mode, 'INSERT')
    assertEquals(page.starts, [])
  } finally {
    await page.close()
  }
})
