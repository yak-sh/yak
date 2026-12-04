// Chosen pills sit inside the field, before what is typed: a pill's cross
// takes it back, and so does Backspace in the empty field, the last first.
import { createElement as h, useState } from 'react'
import { render } from '@yaks/react/draw'
import { act } from '@yaks/react/testing'
import { parseHTML } from 'linkedom'
import { equal, lend, test } from '@yaks/testing'
import { type Token, TokenPicker } from './TokenPicker.ts'

let people: Token[] = ['Ana', 'Bo', 'Cy'].map((label) => ({
  value: label.toLowerCase(),
  label,
}))

let Picker = () => {
  let [tokens, onTokens] = useState<Token[]>(people)
  return h(TokenPicker, {
    id: 'to',
    placeholder: 'Find a person',
    choices: people,
    tokens,
    onTokens,
    typed: () => undefined,
  })
}

test("a field's pills sit before its words, and a cross or Backspace takes one back", async () => {
  let { document, Event } = parseHTML(
    '<html><body><main></main></body></html>',
  )
  let back = lend('document', document)
  let root = document.querySelector('main')!
  let pills = () =>
    [...root.querySelectorAll('.Pills-field > .Pills_Item')].map((p) =>
      p.firstChild?.textContent
    )
  let field = () => root.querySelector<HTMLInputElement>('#to')!
  try {
    await act(() => render(h(Picker, {}), root))
    equal(pills(), ['Ana', 'Bo', 'Cy'])
    equal(field().parentElement?.classList.contains('Pills-field'), true)
    await act(() =>
      [...root.querySelectorAll<HTMLElement>('.Pills_Remove')]
        .find((b) => b.textContent == 'Remove Bo')!.click()
    )
    equal(pills(), ['Ana', 'Cy'])
    let key = (key: string) => {
      field().dispatchEvent(
        Object.assign(
          new Event('keydown', { bubbles: true, cancelable: true }),
          { key },
        ),
      )
    }
    await act(() => key('Backspace'))
    equal(pills(), ['Ana'])
    await act(() => key('a'))
    equal(pills(), ['Ana'])
    await act(() => render(null, root))
  } finally {
    back()
  }
})
