/** A field that turns matching choices or typed values into removable tokens. @module */
import { Button, Chip, Chips, Combobox, Stack } from '@yaks/ui/parts'
import { createElement as h, type ReactElement, useState } from 'react'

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
  return h(
    Stack,
    null,
    tokens.length
      ? h(
        Chips,
        { 'aria-label': 'Selected' },
        tokens.map((token) =>
          h(
            Chip,
            { key: token.value, mod: 'wrap' },
            token.label,
            h(Button, {
              type: 'button',
              mod: 'quiet',
              'aria-label': `Remove ${token.label}`,
              onClick: () =>
                onTokens(tokens.filter((t) => t.value != token.value)),
            }, '×'),
          )
        ),
      )
      : null,
    h(Combobox, {
      id,
      name,
      value: text,
      placeholder,
      options: matches,
      onText: setText,
      onChoose: (_value, index) => {
        onTokens([...tokens, matches[index]])
        setText('')
      },
    }),
  )
}
