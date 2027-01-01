/**
 * How the kit's `DropField` behaves: a file chosen for it, dropped on it or
 * pasted in it is read here, in the page, and its text becomes the field's
 * value, as if it were pasted. Nothing is sent until the form is. The drop
 * and the choice are every drop zone's (@yaks/ui/drop-browser); this hears
 * the file they leave.
 *
 * A file that is too large or is not text is left out, the field says so,
 * and what it held stays. A value taken out from under the field, by the
 * form's reset or a save that clears it, takes the file's name with it.
 *
 * The component listens for itself once drawn in a browser. A page drawn on
 * a server loads `@yaks/ux/drop-field-browser`, or calls {@link dropFields}.
 *
 * @module
 */
import { createElement as h, type JSX, useEffect } from 'react'
import { caught } from '@yaks/client/caught'
import { DropField as Drawn, type DropFieldProps } from '@yaks/ui/DropField'
import { bytes, drops, type Page } from '@yaks/ui/drop-browser'
import { hold } from '@yaks/ui/navigate'

export type { DropFieldProps }

/** The most bytes of a file read as text where the field names no `size`:
 * many times any key's. */
export let SIZE = 64_000

/**
 * What a file's name says of other fields, by the name it was expected to
 * have: each `{field}` is letters, digits and underscores. A browser's mark
 * on a second download, ` (1)`, is no part of the name.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { named } from '@yaks/ux/drop-field'
 *
 * equal(named('AuthKey_{key_id}.p8', 'AuthKey_2X9R4HXF34.p8'), {
 *   key_id: '2X9R4HXF34',
 * })
 * equal(named('AuthKey_{key_id}.p8', 'AuthKey_2X9R4HXF34 (1).p8'), {
 *   key_id: '2X9R4HXF34',
 * })
 * equal(named('AuthKey_{key_id}.p8', 'apple.p8'), {})
 * equal(named('.json', 'service.json'), {})
 * ```
 */
export let named = (pattern: string, file: string): Record<string, string> => {
  let parts = pattern.split(/\{([^{}]+)\}/)
  let found = file.replace(/ ?\(\d+\)(?=\.[^.]*$|$)/, '').match(
    new RegExp(
      `^${
        parts.map((part, i) =>
          i % 2 ? '(\\w+)' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        ).join('')
      }$`,
    ),
  )
  return found
    ? Object.fromEntries(
      parts.filter((_, i) => i % 2).map((name, i) => [name, found[i + 1]]),
    )
    : {}
}

/**
 * A file's text, or why it has none to give.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { textOf } from '@yaks/ux/drop-field'
 *
 * equal(await textOf(new File(['a\nb\n'], 'k.pem')), { text: 'a\nb\n' })
 * equal(await textOf(new File([new Uint8Array([255, 216])], 'a.jpg')), {
 *   no: 'a.jpg isn’t text, so it was left out.',
 * })
 * equal(await textOf(new File(['too long'], 'a.txt'), 3), {
 *   no: 'a.txt is larger than 3 B, so it was left out.',
 * })
 * equal(await textOf(new File([' '], 'a.txt')), {
 *   no: 'a.txt is empty, so it was left out.',
 * })
 * ```
 */
export let textOf = async (
  file: File,
  most: number = SIZE,
): Promise<{ text: string } | { no: string }> => {
  let out = (why: string) => ({
    no: `${file.name} ${why}, so it was left out.`,
  })
  if (file.size > most) return out(`is larger than ${bytes(most)}`)
  let held: ArrayBuffer
  try {
    held = await file.arrayBuffer()
  } catch (error) {
    caught(error, 'reading a file for a field')
    return out('couldn’t be read')
  }
  try {
    let text = new TextDecoder('utf-8', { fatal: true }).decode(held)
    if (text.includes('\0')) return out('isn’t text')
    return text.trim() ? { text } : out('is empty')
  } catch {
    return out('isn’t text')
  }
}

let FILE = '.DropField .Drop_File'

/** Listen in `doc` for every field of this kind in it, now or later, once
 * however often asked. `page` is the window it makes its events with. */
export let dropFields = (
  doc: Document,
  page: Pick<Page, 'DataTransfer' | 'Event'> = doc
    .defaultView as unknown as Page,
): void => {
  // The file each field holds, with the value it gave; and the last one asked
  // for, so a slow read never lands over a newer file.
  let taken = new WeakMap<HTMLInputElement, { file: File; text: string }>()
  let asked = new WeakMap<HTMLInputElement, File>()
  let passing = false

  let part = (input: Element, name: string) =>
    input.closest('.DropField')!.querySelector(name)
  let valueIn = (input: Element) =>
    part(input, '.DropField_Value') as HTMLTextAreaElement
  let say = (input: Element, words: string) => {
    let said = part(input, '.Drop_Said')
    if (said) said.textContent = words
  }
  let write = (field: HTMLInputElement | HTMLTextAreaElement, text: string) => {
    field.value = text
    field.dispatchEvent(new page.Event('input', { bubbles: true }))
  }
  // The zone's own listener lists what the input holds.
  let list = (input: HTMLInputElement) => {
    passing = true
    input.dispatchEvent(new page.Event('change', { bubbles: true }))
    passing = false
  }
  let take = async (input: HTMLInputElement, file: File) => {
    asked.set(input, file)
    let read = await textOf(file, Number(input.dataset.size) || SIZE)
    if (asked.get(input) != file) return
    if ('no' in read) {
      say(input, read.no)
      let was = taken.get(input)
      if (!was) return void (input.value = '')
      let back = new page.DataTransfer()
      back.items.add(was.file)
      input.files = back.files as FileList
      return
    }
    say(input, '')
    let value = valueIn(input)
    write(value, read.text)
    taken.set(input, { file, text: value.value })
    let form = value.closest('form')
    for (
      let [name, text] of Object.entries(
        named(input.dataset.fills ?? '', file.name),
      )
    ) {
      let field = form?.querySelector<HTMLInputElement>(`[name="${name}"]`)
      if (field && !field.value) write(field, text)
    }
    list(input)
  }
  let settle = (form: Element) => {
    for (let input of form.querySelectorAll<HTMLInputElement>(FILE)) {
      let was = taken.get(input)
      if (!was || valueIn(input).value == was.text) continue
      taken.delete(input)
      asked.delete(input)
      input.value = ''
      say(input, '')
      list(input)
    }
  }

  hold(doc, 'DropField', () => {
    doc.addEventListener('change', (e) => {
      if (passing) return
      let input = e.target as HTMLInputElement
      if (input.localName == 'form') return settle(input)
      if (!input.matches?.(FILE)) return
      let file = input.files?.[0]
      if (file) {
        // Listed once it is read, not before.
        e.stopImmediatePropagation()
        return void take(input, file)
      }
      asked.delete(input)
      if (taken.delete(input)) write(valueIn(input), '')
    })
    // What a save or a draft put in a form's fields (./save-browser.ts).
    doc.addEventListener('save-restored', (e) => settle(e.target as Element))
    doc.addEventListener(
      'reset',
      (e) => void setTimeout(() => settle(e.target as Element)),
    )
  })
}

/** A field that takes a value pasted, chosen as a file or dropped on it, and
 * gives its form the text, or the file (`wants: 'file'`). */
export let DropField = (props: DropFieldProps): JSX.Element => {
  useEffect(() => {
    let page = globalThis as unknown as Page
    if (!page.document) return
    drops(page)
    dropFields(page.document)
  }, [])
  return h(Drawn, props)
}
