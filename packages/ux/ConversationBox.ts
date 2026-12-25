import { createElement as h, type JSX, type ReactNode } from 'react'
import type { Bundle } from '@yaks/graph'
import { Composer, ErrorNotice } from '@yaks/ui/parts'
import { type Drafts, useDraft, useDrafts } from './host.ts'
import { sends } from './composer.ts'
import { useTaking } from './attaching.ts'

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
  /** the words, sent; the draft stays until its owner spends it. Blank words
   * are sent only with something `attached` */
  onSend: (b: Bundle) => void
  /** Stop, pressed: `{entity: {eid: session}, Stop: {}}` */
  onStop: (b: Bundle) => void
  /** the conversation is at work, so Stop shows */
  busy?: boolean
  /** a send is under way, so Send waits */
  sending?: boolean
  /** it holds files to send, which go with or without words; unsaid, a box
   * that takes files (`onFiles`) may hold some, so its owner hears a blank
   * send */
  attached?: boolean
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
  /** its owner's, on the field itself: what a list of completions says of it
   * (`comboboxAttrs`), its `elRef`, and the keys it hears first, a key it
   * takes (`preventDefault`) going no further */
  field?: Record<string, unknown> & {
    onKeyDown?: (ev: KeyboardEvent) => void
  }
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
    field,
    children,
    onFiles,
    attached = Boolean(onFiles),
    ...rest
  }: BoxProps,
): JSX.Element => {
  let taking = useTaking(onFiles)
  let drafts = useDrafts(supplied)
  let text = useDraft(place, drafts)
  let send = () => {
    let text = drafts.text(place)
    if (!sending && (attached || text.trim())) onSend(words(text))
  }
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
        h(Composer.Bare, {
          ...field,
          lines: true,
          name,
          value: text,
          placeholder,
          'aria-label': placeholder,
          onInput: (ev: Event) =>
            drafts.type(place, (ev.currentTarget as HTMLTextAreaElement).value),
          onKeyDown: (ev: KeyboardEvent) => {
            field?.onKeyDown?.(ev)
            if (ev.defaultPrevented || !sends(ev)) return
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
