/**
 * A field that holds what was chosen as pills before the words being typed
 * (@yaks/ui's `Pills-field`): a matching choice taken, or a typed value
 * `typed` accepts, becomes a pill, and a pill's cross, or Backspace in the
 * empty field, takes the last one back. Pills wrap with the words, so adding
 * one never moves the field.
 *
 * @module
 */
import { Combobox, Pills } from '@yaks/ui/parts'
import {
  createElement as h,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  useRef,
  useState,
} from 'react'

/** A pill, or a choice that becomes one; a choice with `more` puts that text in
 * the field to go on typing from. */
export type Token = {
  value: string
  label: string
  note?: string
  more?: string
}

type Props = {
  id: string
  name?: string
  initial?: string
  placeholder: string
  choices: readonly Token[]
  /** what to offer for what is typed, lowercased and then as typed */
  find?: (text: string, typed: string) => readonly Token[]
  tokens: readonly Token[]
  /** the pills as they now are, and the words left in the field; answering
   * with text leaves that in the field instead */
  onTokens: (tokens: Token[], text: string) => void | string
  /** hears each edit of the words, which its owner then holds as `text` */
  onText?: (text: string) => void
  text?: string
  /** what the field is called, where no label names it */
  label?: string
  /** offer choices before anything is typed */
  eager?: boolean
  typed: (text: string) => Token | undefined
}

/** A multi-select with keyboard navigation and optional type-in choices. */
export let TokenPicker = (
  {
    id,
    name,
    initial = '',
    placeholder,
    choices,
    find,
    tokens,
    onTokens,
    onText,
    text: held,
    label,
    eager,
    typed,
  }: Props,
): ReactElement => {
  let [own, setOwn] = useState(initial)
  let text = held ?? own
  let setText = (text: string) => {
    setOwn(text)
    onText?.(text)
  }
  // With nothing typed no choice is picked, so Enter takes none by surprise.
  let [at, setAt] = useState(-1)
  let field = useRef<HTMLInputElement>(null)
  let well = useRef<HTMLElement>(null)
  let q = text.trim().toLocaleLowerCase()
  let free = typed(text.trim())
  let picked = new Set(tokens.map((t) => t.value))
  let matches = q || eager
    ? (find?.(q, text) ??
      choices.filter((t) => t.label.toLocaleLowerCase().includes(q))).filter((
        t,
      ) => !picked.has(t.value)).slice(0, 8)
    : []
  if (
    free && !picked.has(free.value) &&
    !matches.some((t) => t.value == free.value)
  ) {
    matches.push(free)
  }
  let drop = (value: string) => {
    setOwn(onTokens(tokens.filter((t) => t.value != value), text) ?? text)
    field.current?.focus()
  }
  return h(
    Pills,
    {
      mod: 'field',
      elRef: well,
      // The well around the words is theirs to click into.
      onClick: (e: MouseEvent<HTMLElement>) => {
        if (e.target == e.currentTarget) field.current?.focus()
      },
    },
    tokens.map((token) =>
      h(
        Pills.Item,
        { key: token.value, as: 'span' },
        token.label,
        h(Pills.Remove, {
          label: `Remove ${token.label}`,
          onClick: () => drop(token.value),
        }),
      )
    ),
    h(Combobox, {
      id,
      name,
      mod: 'bare',
      elRef: field,
      under: well,
      value: text,
      placeholder: tokens.length ? '' : placeholder,
      'aria-label': label,
      options: matches,
      active: q ? Math.max(at, 0) : at,
      onActive: setAt,
      onText: (text) => {
        if (!text.trim()) setAt(-1)
        setText(text)
      },
      onChoose: (_value, index) => {
        let taken = matches[index]
        setAt(-1)
        if (taken.more != null) {
          setText(taken.more)
          return true
        }
        setOwn(onTokens([...tokens, taken], '') ?? '')
        if (eager) return true
      },
      onKey: (e: KeyboardEvent<HTMLInputElement>) => {
        let at = e.currentTarget
        if (
          e.key == 'Backspace' && tokens.length && !at.value &&
          !e.altKey && !e.ctrlKey && !e.metaKey
        ) {
          e.preventDefault()
          onTokens(tokens.slice(0, -1), '')
        }
      },
    }),
  )
}
