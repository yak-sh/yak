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

export type Token = { value: string; label: string; note?: string }

type Props = {
  id: string
  name?: string
  initial?: string
  placeholder: string
  choices: readonly Token[]
  find?: (text: string) => readonly Token[]
  tokens: readonly Token[]
  onTokens: (tokens: Token[]) => void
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
    typed,
  }: Props,
): ReactElement => {
  let [text, setText] = useState(initial)
  let field = useRef<HTMLInputElement>(null)
  let well = useRef<HTMLElement>(null)
  let q = text.trim().toLocaleLowerCase()
  let free = typed(text.trim())
  let picked = new Set(tokens.map((t) => t.value))
  let matches = q
    ? (find?.(q) ??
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
    onTokens(tokens.filter((t) => t.value != value))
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
      options: matches,
      onText: setText,
      onChoose: (_value, index) => {
        onTokens([...tokens, matches[index]])
        setText('')
      },
      onKey: (e: KeyboardEvent<HTMLInputElement>) => {
        let at = e.currentTarget
        if (
          e.key == 'Backspace' && tokens.length && !at.value &&
          !e.altKey && !e.ctrlKey && !e.metaKey
        ) {
          e.preventDefault()
          onTokens(tokens.slice(0, -1))
        }
      },
    }),
  )
}
