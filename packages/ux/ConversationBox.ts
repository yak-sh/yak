import {
  createElement as h,
  type JSX,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import type { Bundle } from '@yaks/graph'
import { Composer, ErrorNotice } from '@yaks/ui/parts'
import { type Drafts, useDraft, useDrafts } from './host.ts'
import { sends } from './composer.ts'

/** What a box's owner gives it. Any other prop goes on its form, which
 * posts as it is where no script runs. */
export type BoxProps = {
  /** where its words are typed, as a draft */
  place: string
  /** the drafts they are kept in; the host's without them */
  drafts?: Drafts
  /** the conversation they go to, which a stop is said on */
  session?: string
  /** the bundle the words become */
  words: (text: string) => Bundle
  /** the words, sent; the draft stays until its owner spends it */
  onSend: (b: Bundle) => void
  /** Stop, pressed: `{entity: {eid: session}, Stop: {}}` */
  onStop: (b: Bundle) => void
  /** the conversation is at work, so Stop shows */
  busy?: boolean
  /** a send is under way, so Send waits */
  sending?: boolean
  /** what it says under itself */
  said?: ReactNode
  /** a failure beside the composer controls */
  error?: string
  onDismissError?: () => void
  /** the field's name, the words in a form posted without script */
  name?: string
  placeholder?: string
  /** its owner's, over the field: who the words go to */
  top?: ReactNode
  /** its owner's, before the field: the press that adds files */
  before?: ReactNode
  /** its owner's, inside the field's edge along its bottom: files held */
  held?: ReactNode
  /** its owner's, beside Send */
  beside?: ReactNode
  /** its owner's, in the form before the box */
  children?: ReactNode
  /** files pasted or dropped on it, which its owner holds; without it, it
   * takes none */
  onFiles?: (files: File[]) => void
  [attribute: string]: unknown
}

/** The event Stop emits. */
export let stopped = (session = ''): Bundle => ({
  entity: { eid: session },
  Stop: {},
})

// Whether an event carries files a person holds over the box.
let carries = (ev: DragEvent) => !!ev.dataTransfer?.types.includes('Files')

// What the box hears of files, given `onFiles`: a paste of them (pasted
// words stay words) and a drop, anywhere on it, lit while they are held
// over it. A drop it takes is its own, so a page's listener for one let go
// beside it (`defaultPrevented`) leaves it be.
let useTaking = (onFiles?: (files: File[]) => void) => {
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

/** The composer submits the form from either Enter or Send. */
export let Box = (
  {
    place,
    drafts: supplied,
    session,
    words,
    onSend,
    onStop,
    busy,
    sending,
    said,
    error,
    onDismissError,
    name,
    placeholder = 'Write a message…',
    top,
    before,
    held,
    beside,
    children,
    onFiles,
    ...rest
  }: BoxProps,
): JSX.Element => {
  let taking = useTaking(onFiles)
  let drafts = useDrafts(supplied)
  let text = useDraft(place, drafts)
  let send = () => void (!sending && onSend(words(drafts.text(place))))
  return h(
    Composer.Form,
    {
      ...rest,
      'aria-busy': sending ? 'true' : undefined,
      onSubmit: (ev: Event) => {
        ev.preventDefault()
        send()
      },
    },
    children,
    h(
      ErrorNotice.Slot,
      { mod: 'above' },
      h(ErrorNotice, {
        onDismiss: onDismissError,
      }, error),
    ),
    h(
      Composer,
      { 'data-busy': busy ? '' : undefined, ...taking },
      top,
      before,
      h(
        Composer.Well,
        {},
        h(Composer.Field, {
          mod: 'bare',
          lines: true,
          name,
          value: text,
          placeholder,
          'aria-label': placeholder,
          onInput: (ev: Event) =>
            drafts.type(place, (ev.currentTarget as HTMLTextAreaElement).value),
          onKeyDown: (ev: KeyboardEvent) => {
            if (!sends(ev)) return
            ev.preventDefault()
            let form = (ev.currentTarget as HTMLTextAreaElement).form
            if (form?.requestSubmit) form.requestSubmit()
            else send()
          },
        }),
        held,
      ),
      h(
        Composer.Tools,
        {},
        h(
          Composer.Stop,
          { type: 'button', onClick: () => onStop(stopped(session)) },
          'Stop',
        ),
        beside,
        h(Composer.Send, { type: 'submit', disabled: sending }, 'Send'),
      ),
    ),
    h(Composer.Status, { role: 'status' }, said),
  )
}
