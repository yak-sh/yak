/**
 * The drop zone's behavior (./Drop.ts): a file input a person presses to
 * choose from, or drags files onto, and the list of what is chosen. `drops`
 * listens on the page once, so a zone drawn later works the same as one in
 * the page; `sent` shows how much of a chosen file a form has sent. A page
 * drawn on the server loads it (./drop-page.ts); a file field drawn in the
 * browser starts it itself (./Drop.ts `FileDrop`).
 *
 * The input is the form's own: pressing the zone, or Enter or Space on it,
 * opens the chooser (a phone's picker on a phone), a drop sets its files,
 * and each change says `change`, so a page's own listener hears a drop the
 * same as a choice. Nothing here is needed for the form to send. The input
 * says what it takes: `data-size` the most bytes of one file and
 * `data-count` the most files, past which a file is left out and the zone
 * says so (`Drop_Said`).
 *
 * A file pasted in a zone, or while the pointer is over one and nothing is
 * being typed in, is given to it the same way. Files copied with words, as
 * from a document, leave a box that takes words its words.
 *
 * A file let go anywhere else on a page is kept from opening in place of
 * it, which would take what was typed there along. A part that takes files
 * of its own (a chat app's message box, @yaks/ux `Conversation.Box`) takes
 * its drop first, and this leaves that drop be.
 *
 * @module
 */

/** What of a window the zone needs. */
export type Page = {
  document: Document
  addEventListener: (type: string, fn: (e: never) => void) => void
  DataTransfer: { new (): { items: { add(f: File): unknown }; files: unknown } }
  Event: typeof Event
  URL: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'>
}

/** A count of bytes as a person reads it: 3 B, 48 KB, 1.2 MB. */
export let bytes = (n: number): string =>
  n < 1000
    ? `${n} B`
    : n < 1e6
    ? `${Math.round(n / 1e3)} KB`
    : `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`

let zoneOf = (e: Event) =>
  (e.target as Element | null)?.closest?.('.Drop_Zone') ?? null
let fileOf = (zone: Element | null) =>
  zone?.querySelector<HTMLInputElement>('.Drop_File') ?? null
let partOf = (input: Element) => input.closest('.Drop')

/** How much of the `i`th file chosen in `input` is sent, `share` from 0 to
 * 1; none takes the bar away. */
export let sent = (
  input: HTMLInputElement,
  share: number | null,
  i = 0,
): void => {
  let item = partOf(input)?.querySelectorAll('.Drop_Item')[i]
  if (!item) return
  let bar = item.querySelector<HTMLProgressElement>('.Drop_Progress')
  if (share == null) return void bar?.remove()
  if (!bar) {
    bar = item.ownerDocument.createElement('progress')
    bar.className = 'Drop_Progress'
    bar.max = 1
    bar.setAttribute('aria-label', `Sending ${input.files?.[i]?.name ?? ''}`)
    item.insertBefore(
      bar,
      item.querySelector('.Drop_Size')?.nextSibling ?? null,
    )
  }
  bar.value = share
}

let heard = new WeakSet<Document>()

/** Listen on `page` for every drop zone in it, once however often asked. */
export let drops = (page: Page): void => {
  let doc = page.document
  if (!doc || heard.has(doc)) return
  heard.add(doc)
  let ours = (e: DragEvent) =>
    Boolean(e.dataTransfer?.types.includes('Files')) && !e.defaultPrevented

  // Sets the input's files and says so, as a choice would: within its
  // ceilings, and saying what was left out.
  let put = (input: HTMLInputElement, files: File[]) => {
    let most = Number(input.dataset.size) || Infinity
    let count = input.multiple ? Number(input.dataset.count) || Infinity : 1
    let kept = files.filter((f) => f.size <= most)
    let left = [
      ...files.filter((f) => f.size > most).map((f) =>
        `${f.name} is larger than ${bytes(most)}, so it was left out.`
      ),
      ...kept.length > count
        ? [
          count == 1
            ? 'One file goes here, so the rest were left out.'
            : `Up to ${count} files go at a time, so the rest were left out.`,
        ]
        : [],
    ]
    let said = partOf(input)?.querySelector('.Drop_Said')
    if (said) said.textContent = left.join(' ')
    // Nothing that fits: what was chosen before stays.
    if (files.length && !kept.length) return
    let held = new page.DataTransfer()
    for (let f of kept.slice(0, count)) held.items.add(f)
    input.files = held.files as FileList
    input.dispatchEvent(new page.Event('change', { bubbles: true }))
  }

  let span = (className: string, text: string) => {
    let s = doc.createElement('span')
    s.className = className
    s.textContent = text
    return s
  }

  let row = (input: HTMLInputElement, file: File, i: number) => {
    let li = doc.createElement('li')
    li.className = 'Drop_Item'
    if (file.type.startsWith('image/')) {
      let img = doc.createElement('img')
      img.className = 'Drop_Picture'
      img.alt = ''
      img.src = page.URL.createObjectURL(file)
      img.onload = () => page.URL.revokeObjectURL(img.src)
      li.appendChild(img)
    }
    li.appendChild(span('Drop_Name', file.name))
    li.appendChild(span('Drop_Size', bytes(file.size)))
    let remove = doc.createElement('button')
    remove.type = 'button'
    remove.className = 'Button'
    remove.textContent = 'Remove'
    remove.setAttribute('aria-label', `Remove ${file.name}`)
    remove.onclick = () => {
      put(input, [...input.files ?? []].filter((_, j) => j != i))
      input.focus()
    }
    li.appendChild(remove)
    return li
  }

  // A zone lists what is chosen under it.
  let show = (input: HTMLInputElement) =>
    partOf(input)?.querySelector('.Drop_Chosen')?.replaceChildren(
      ...[...input.files ?? []].map((f, i) => row(input, f, i)),
    )

  page.addEventListener('change', (e: Event) => {
    let input = e.target as HTMLInputElement
    if (!input.matches?.('.Drop_File')) return
    show(input)
    if (input.hasAttribute('data-sends') && input.files?.length) {
      input.form?.requestSubmit()
    }
  })
  // A form's reset empties its inputs without a change.
  page.addEventListener('reset', (e: Event) => {
    setTimeout(() =>
      (e.target as Element).querySelectorAll<HTMLInputElement>('.Drop_File')
        .forEach(show)
    )
  })

  let over = (e: DragEvent) => {
    if (!ours(e)) return
    e.preventDefault()
    let zone = zoneOf(e), input = fileOf(zone)
    if (!zone || !input || input.disabled) {
      e.dataTransfer!.dropEffect = 'none'
      return
    }
    e.dataTransfer!.dropEffect = 'copy'
    zone.classList.add('Drop_Zone-over')
  }
  page.addEventListener('dragenter', over)
  page.addEventListener('dragover', over)
  page.addEventListener('dragleave', (e: DragEvent) => {
    let zone = zoneOf(e)
    if (zone && !zone.contains(e.relatedTarget as Node | null)) {
      zone.classList.remove('Drop_Zone-over')
    }
  })
  page.addEventListener('drop', (e: DragEvent) => {
    if (!ours(e)) return
    e.preventDefault()
    let zone = zoneOf(e), input = fileOf(zone)
    zone?.classList.remove('Drop_Zone-over')
    if (input && !input.disabled && e.dataTransfer!.files.length) {
      put(input, [...e.dataTransfer!.files])
    }
  })
  page.addEventListener('paste', (e: ClipboardEvent) => {
    let files = [...e.clipboardData?.files ?? []]
    if (e.defaultPrevented || !files.length) return
    let at = e.target as Element | null
    let typing = at?.matches?.(
      'input:not([type=file]), textarea, [contenteditable]',
    )
    let zone = zoneOf(e) ??
      (typing ? null : doc.querySelector('.Drop_Zone:hover'))
    let input = fileOf(zone)
    if (!input || input.disabled) return
    // A copied file brings its name as words.
    let words = e.clipboardData!.getData('text/plain').trim()
    if (typing && words && !files.some((f) => f.name == words)) return
    e.preventDefault()
    put(input, files)
  })
}
