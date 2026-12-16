import { parseHTML } from 'linkedom'
import { equal, test } from '@yaks/testing'
import { composing } from './composer.ts'

// A page with a composer, a textarea that isn't one, and a composer whose
// own handler takes Enter; `press` answers which forms were sent.
let page = () => {
  let { window, document } = parseHTML(`<html><body>
    <form id="say"><textarea id="words" enterkeyhint="send"></textarea></form>
    <form id="note"><textarea id="plain"></textarea></form>
    <form id="own"><textarea id="mine" enterkeyhint="send"></textarea></form>
    <form id="support"><textarea id="reply" enterkeyhint="send"></textarea>
      <button type="button">Attach</button>
      <button type="submit" name="act" value="reply">Reply</button>
      <button type="submit" name="act" value="resolve">Reply and resolve</button>
    </form>
    <form><textarea id="pending" enterkeyhint="send"></textarea>
      <button type="submit" disabled>Sending</button>
    </form>
  </body></html>`)
  let sent: string[] = []
  for (let form of document.querySelectorAll('form')) {
    ;(form as HTMLFormElement).requestSubmit = (button) =>
      sent.push(button?.getAttribute('value') ?? form.id)
  }
  document.getElementById('mine')!.addEventListener(
    'keydown',
    (e: Event) => e.preventDefault(),
  )
  composing(document)
  composing(document)
  return (id: string, key = 'Enter', more = {}) => {
    let e = new window.Event('keydown', { bubbles: true, cancelable: true })
    Object.assign(e, { key, shiftKey: false, isComposing: false, ...more })
    document.getElementById(id)!.dispatchEvent(e)
    return [sent.splice(0), e.defaultPrevented]
  }
}

test('Enter in a composer sends its form once; Shift+Enter types a line', () => {
  let press = page()
  equal(press('words'), [['say'], true])
  equal(press('words', 'Enter', { shiftKey: true }), [[], false])
  equal(press('words', 'Enter', { isComposing: true }), [[], false])
  equal(press('words', 'a'), [[], false])
})

test('Enter elsewhere, or taken by the field itself, is left alone', () => {
  let press = page()
  equal(press('plain'), [[], false])
  equal(press('mine'), [[], true])
})

test('Enter submits the primary action only while it is available', () => {
  let press = page()
  equal(press('reply'), [['reply'], true])
  equal(press('pending'), [[], true])
})
