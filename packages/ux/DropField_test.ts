// A field given its value as a file, acted on as a person would: a file
// chosen or dropped, one that can't be read as text, a removal, a save.
import { equal, test, until } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { renderToStaticMarkup as draw } from 'react-dom/server'
import { drops, type Page } from '@yaks/ui/drop-browser'
import { DropField, dropFields } from './DropField.ts'

class Held {
  files: File[] = []
  items = { add: (f: File) => this.files.push(f) }
}

let page = (keyId = '') => {
  let { document, window } = parseHTML(
    `<!doctype html><html><body><form><input name="key_id" value="${keyId}">${
      draw(h(DropField, {
        name: 'key',
        secret: true,
        fills: 'AuthKey_{key_id}.p8',
      }))
    }</form></body></html>`,
  )
  let drop = (_: unknown) => {}
  let at = {
    document,
    addEventListener: (type: string, fn: (e: never) => void) => {
      if (type == 'drop') drop = fn as typeof drop
      else document.addEventListener(type, fn as (e: Event) => void)
    },
    DataTransfer: Held,
    Event: window.Event,
    URL,
  } as unknown as Page
  dropFields(document, at)
  drops(at)
  let input = document.querySelector<HTMLInputElement>('.Drop_File')!
  let files: File[] = []
  Object.defineProperties(input, {
    files: { get: () => files, set: (v) => files = v },
    value: { get: () => '', set: () => files = [] },
  })
  let box = document.querySelector<HTMLTextAreaElement>('textarea')!
  let words = (of: string) => document.querySelector(of)?.textContent ?? ''
  return {
    box,
    drop: (...files: File[]) =>
      drop({
        target: box,
        preventDefault() {},
        dataTransfer: { types: ['Files'], files },
      }),
    stands: () => [box.value, words('.Drop_Name'), words('.Drop_Said')],
    keyId: () =>
      document.querySelector<HTMLInputElement>('[name=key_id]')!.value,
    remove: () =>
      document.querySelector<HTMLButtonElement>('.Drop_Item button')!.click(),
    restored: () =>
      document.querySelector('form')!.dispatchEvent(
        new window.Event('save-restored', { bubbles: true }),
      ),
  }
}

let PEM = '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n'
let key = new File([PEM], 'AuthKey_2X9R4HXF34.p8')
let picture = new File([new Uint8Array([255, 216, 0])], 'a.jpg')

test('a dropped key file gives its text, its lines kept, and fills an empty Key ID', async () => {
  let p = page()
  p.drop(key)
  await until(() => p.stands()[1], { label: 'read' })
  equal(p.stands(), [PEM, 'AuthKey_2X9R4HXF34.p8', ''])
  equal(p.keyId(), '2X9R4HXF34')
  p.remove()
  equal(p.stands(), ['', '', ''])
})

test('a Key ID already typed stays', async () => {
  let p = page('MINE')
  p.drop(key)
  await until(() => p.stands()[1], { label: 'read' })
  equal(p.keyId(), 'MINE')
})

test('a file that is not text is left out, and what the field held stays', async () => {
  let p = page()
  let no = 'a.jpg isn’t text, so it was left out.'
  p.box.value = 'pasted'
  p.drop(picture)
  await until(() => p.stands()[2], { label: 'refused' })
  equal(p.stands(), ['pasted', '', no])
  p.drop(key)
  await until(() => p.stands()[1], { label: 'read' })
  p.drop(picture)
  await until(() => p.stands()[2], { label: 'refused' })
  equal(p.stands(), [PEM, 'AuthKey_2X9R4HXF34.p8', no])
})

test('a save that clears the value takes the file’s name with it', async () => {
  let p = page()
  p.drop(key)
  await until(() => p.stands()[1], { label: 'read' })
  p.box.value = ''
  p.restored()
  equal(p.stands(), ['', '', ''])
})
