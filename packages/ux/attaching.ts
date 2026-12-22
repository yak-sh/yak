// Files a person gives a box: dropped, pasted or picked. `useTaking` hears
// them for a box that holds its files itself; `useAttaching` sends each to a
// host's store and hands back the Markdown that links it.
import { type RefObject, useLayoutEffect, useRef, useState } from 'react'
import { caught } from '@yaks/client/caught'

// Whether an event carries files a person holds over the box.
let carries = (ev: DragEvent) => !!ev.dataTransfer?.types.includes('Files')

/** What `useTaking` puts on the part that takes files. */
export type Taking = {
  over?: boolean
  elRef?: RefObject<HTMLElement | null>
  onDragEnter?: (ev: DragEvent) => void
  onDragOver?: (ev: DragEvent) => void
  onDragLeave?: (ev: DragEvent) => void
  onDrop?: (ev: DragEvent) => void
}

/** What a box hears of files, given `onFiles`: a paste of them (pasted words
 * stay words) and a drop, anywhere on it, lit while they are held over it.
 * A drop it takes is its own, so a page's listener for one let go beside it
 * (`defaultPrevented`) leaves it be. The answer goes on the kit's gathering
 * part (`Composer`, `Drop-gather`). */
export let useTaking = (onFiles?: (files: File[]) => void): Taking => {
  let [over, setOver] = useState(false)
  let box = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    let node = box.current
    if (!node || !onFiles) return
    let paste = (ev: ClipboardEvent) => {
      let files = [...ev.clipboardData?.files ?? []]
      if (!files.length) return
      ev.preventDefault()
      onFiles(files)
    }
    node.addEventListener('paste', paste)
    return () => node.removeEventListener('paste', paste)
  }, [onFiles])
  if (!onFiles) return {}
  let hover = (ev: DragEvent) => {
    if (!carries(ev)) return
    ev.preventDefault()
    ev.dataTransfer!.dropEffect = 'copy'
    setOver(true)
  }
  return {
    over,
    elRef: box,
    onDragEnter: hover,
    onDragOver: hover,
    onDragLeave: (ev: DragEvent) => {
      let to = ev.relatedTarget as Node | null
      if (!(ev.currentTarget as Element).contains(to)) setOver(false)
    },
    onDrop: (ev: DragEvent) => {
      if (!carries(ev)) return
      ev.preventDefault()
      setOver(false)
      let files = [...ev.dataTransfer!.files]
      if (files.length) onFiles(files)
    },
  }
}

/** Keeps a file and answers the address it is read at. */
export type Upload = (file: File) => Promise<string>

/** A kept file as Markdown: a picture shown, anything else linked by name.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { linked } from '@yaks/ux/attaching'
 *
 * equal(linked({ name: 'a [1].pdf', type: 'application/pdf' }, '/blob/ab'),
 *   '[a  1 .pdf](/blob/ab)')
 * equal(linked({ name: 'cat.png', type: 'image/png' }, '/blob/cd'),
 *   '![cat.png](/blob/cd)')
 * ```
 */
export let linked = (
  file: { name: string; type: string },
  url: string,
): string => {
  let name = file.name.replace(/[[\]\\\r\n]/g, ' ') || 'file'
  return `${file.type.startsWith('image/') ? '!' : ''}[${name}](${url})`
}

/** `text` with `link` on a line of its own after it. */
export let attached = (text: string, link: string): string =>
  text.trim() ? `${text.trimEnd()}\n${link}\n` : `${link}\n`

/** Files taken and kept one at a time, each link given to `add` as it lands.
 * `place` names where they were given, so a link that lands after the screen
 * moved on still goes there. `take` is absent where the host keeps no files. */
export let useAttaching = (
  upload: Upload | undefined,
  place: string,
  add: (link: string) => void,
): {
  take?: (files: File[]) => void
  /** files still on their way */
  sending: number
  /** why the last file was not kept */
  error: string
  dismiss: () => void
} => {
  let [sending, setSending] = useState(0)
  let [error, setError] = useState('')
  // What each place's latest draw would do, for a file that lands after it.
  let adds = useRef(new Map<string, (link: string) => void>())
  adds.current.set(place, add)
  let here = useRef(place)
  here.current = place
  let keep = useRef(upload)
  keep.current = upload
  let queue = useRef(Promise.resolve())
  let take = useRef<((files: File[]) => void) | null>(null)
  take.current ??= (files) => {
    setError('')
    setSending((n) => n + files.length)
    let at = here.current
    for (let file of files) {
      queue.current = queue.current.then(async () => {
        try {
          adds.current.get(at)!(linked(file, await keep.current!(file)))
        } catch (e) {
          caught(e, 'uploading a file')
          let why = e instanceof Error ? e.message : String(e)
          setError(`${file.name} was not attached: ${why}`)
        } finally {
          setSending((n) => n - 1)
        }
      })
    }
  }
  return {
    take: upload ? take.current : undefined,
    sending,
    error,
    dismiss: () => setError(''),
  }
}
