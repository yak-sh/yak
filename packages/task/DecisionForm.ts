/**
 * A decision's question, choices and answer, shared by browser and terminal.
 * The question, labels and descriptions are Markdown. The last choice is
 * always "Other": an answer of one's own, recorded as theirs, which takes
 * several lines: Shift-Enter types a new one, and Enter or the button
 * sends it, as in a chat box. A choice that shows entities (its `shows`
 * edges, read with `showing` and grouped by `shown`) draws each over its
 * button through the host's `show`, which draws them by their components.
 */
import {
  createElement as h,
  Fragment,
  type JSX,
  type ReactNode,
  useCallback,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import type { Bundle, Comp } from '@yaks/graph'
import type { Drafts } from '@yaks/draft'
import { Markdown, MarkdownInline } from '@yaks/markdown'
import { Button, Field, Gallery, Notes, Say, Section } from '@yaks/ui'
import { answer, type Decision, type Shown } from './decision.ts'

/** Where a custom answer waits, across every interface. */
export let answerPlace = (eid: string): string => `${eid}.decision.answer`

/** Domain controls; the host owns writes, drafts and reference names. */
export let DecisionForm = (
  { e, drafts, apply, name, shown, show, blocking, caret, pending }: {
    e: Bundle
    drafts: Drafts
    apply: (bundles: Bundle[]) => unknown
    name: (eid: string) => ReactNode
    shown?: Shown
    show?: (eid: string) => ReactNode
    blocking?: boolean
    caret?: number
    pending?: boolean
  },
): JSX.Element | null => {
  let d = e.decision as Decision | undefined
  let eid = e.entity.eid
  let place = answerPlace(eid)
  let read = useCallback(() => d ? drafts.text(place) : '', [
    !!d,
    drafts,
    place,
  ])
  let follow = useCallback((wake: () => void) =>
    drafts.follow(() => {
      read()
      wake()
    }), [drafts, read])
  let text = useSyncExternalStore(follow, read, read)
  let flight = useRef<string | undefined>(undefined)
  let [sending, setSending] = useState<string>()
  if (!d) return null
  let decided = e.decided as Comp | undefined
  let open = !decided && !e.cancelled
  let busy = pending || sending == eid
  let take = async (write: () => unknown) => {
    if (!open || pending || flight.current == eid) return
    flight.current = eid
    setSending(eid)
    try {
      await write()
    } finally {
      if (flight.current == eid) {
        flight.current = undefined
        setSending(undefined)
      }
    }
  }
  let send = () => {
    let current = drafts.text(place)
    if (current.trim()) {
      void take(() => drafts.spend(place, answer(eid, current)))
    }
  }
  // A choice that shows something lays the choices out side by side, each
  // over its button; a terminal or a phone stacks them.
  let showing = !!show && d.choices.some((c) => shown?.get(c.label)?.length)
  let pick = (c: Decision['choices'][number], i: number) =>
    h(
      Fragment,
      {},
      open
        ? h(
          Button,
          {
            type: 'button',
            disabled: busy,
            onClick: () => void take(() => apply(answer(eid, c.label))),
          },
          `${i + 1}. `,
          h(MarkdownInline, { source: c.label }),
        )
        : h('span', {}, `${i + 1}. `, h(MarkdownInline, { source: c.label })),
      c.label == d.recommended && h(Section.Note, {}, 'recommended'),
    )
  return h(
    Section,
    { 'data-decision': eid },
    h(
      Section.Title,
      {},
      'Decision',
      h(
        Section.Note,
        {},
        open
          ? (blocking == null ? '…' : blocking ? 'blocking' : 'eventual')
          : e.cancelled
          ? 'cancelled'
          : 'answered',
      ),
    ),
    h(Markdown, { source: d.question }),
    showing
      ? h(
        Gallery,
        { mod: 'even' },
        d.choices.map((c, i) =>
          h(
            Gallery.Figure,
            { key: c.label },
            shown!.get(c.label)?.length
              ? h(
                Gallery.Stage,
                {},
                shown!.get(c.label)!.map((eid) =>
                  h(Fragment, { key: eid }, show!(eid))
                ),
              )
              : null,
            pick(c, i),
            h(Markdown, { source: c.description }),
          )
        ),
      )
      : h(
        Notes,
        {},
        d.choices.map((c, i) =>
          h(
            Notes.Item,
            { key: c.label },
            pick(c, i),
            h(Markdown, { source: c.description }),
          )
        ),
      ),
    decided &&
      h(
        'p',
        {},
        'Answered: ',
        String(decided.choice ?? ''),
        decided.by ? [' · by ', name(String(decided.by))] : '',
        decided.at ? ` · ${decided.at}` : '',
      ),
    !open && text && h(
      Section,
      {},
      h(Section.Title, {}, 'Your saved draft'),
      h(Field, {
        lines: true,
        value: text,
        readOnly: true,
        placeholder: 'Your saved draft',
        'aria-label': 'Your saved draft',
      }),
    ),
    // The last choice, always there: "Other", the person's own words.
    open && h('p', {}, `${d.choices.length + 1}. Other`),
    open && h(
      Say,
      {
        onSubmit: (event: Event) => {
          event.preventDefault()
          send()
        },
      },
      h(Field, {
        lines: true,
        rows: 2,
        value: text,
        caret,
        placeholder: 'Your own answer…',
        'aria-label': 'Your own answer',
        onInput: (event: Event) =>
          drafts.type(
            place,
            (event.currentTarget as HTMLTextAreaElement).value,
          ),
        onKeyDown: (event: KeyboardEvent) => {
          if (event.key != 'Enter' || event.shiftKey || event.isComposing) {
            return
          }
          event.preventDefault()
          send()
        },
      }),
      h(Button, {
        type: 'submit',
        disabled: busy || !text.trim(),
      }, 'Answer'),
    ),
  )
}
