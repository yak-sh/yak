/** A field that turns matching choices or typed values into removable tokens. @module */
import { Button, Chip, Chips, Choices, Field } from '@yaks/ui/parts'
import {
  createElement as h,
  type FormEvent,
  type KeyboardEvent,
  type ReactElement,
  useRef,
  useState,
} from 'react'

export type Token = { value: string; label: string }

type Props = {
  id: string
  name?: string
  initial?: string
  placeholder: string
  choices: readonly Token[]
  tokens: readonly Token[]
  onTokens: (tokens: Token[]) => void
  typed: (text: string) => Token | undefined
}

/** A multi-select with keyboard navigation and optional type-in choices. */
export let TokenPicker = (
  { id, name, initial = '', placeholder, choices, tokens, onTokens, typed }:
    Props,
): ReactElement => {
  let field = useRef<HTMLInputElement>(null)
  let [text, setText] = useState(initial)
  let [open, setOpen] = useState(false)
  let [active, setActive] = useState(0)
  let q = text.trim().toLocaleLowerCase()
  let free = typed(text.trim())
  let picked = new Set(tokens.map((t) => t.value))
  let matches = open && q
    ? choices.filter((t) =>
      !picked.has(t.value) && t.label.toLocaleLowerCase().includes(q)
    ).slice(0, 8)
    : []
  if (
    open && free && !picked.has(free.value) &&
    !matches.some((t) => t.value == free.value)
  ) matches.push(free)
  let pick = (token: Token) => {
    onTokens([...tokens, token])
    setText('')
    setActive(0)
  }
  let press = (e: KeyboardEvent<HTMLInputElement>) => {
    if (matches.length && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault()
      setActive(
        (active + matches.length + (e.key == 'ArrowDown' ? 1 : -1)) %
          matches.length,
      )
    } else if (e.key == 'Enter' && matches[active]) {
      e.preventDefault()
      pick(matches[active])
    }
  }
  return h(
    'div',
    null,
    tokens.length
      ? h(
        Chips,
        { 'aria-label': 'Selected' },
        tokens.map((token) =>
          h(
            Chip,
            { key: token.value },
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
    h(Field, {
      id,
      name,
      elRef: field,
      value: text,
      placeholder,
      autoComplete: 'off',
      role: 'combobox',
      'aria-expanded': !!matches.length,
      'aria-controls': matches.length ? id + '-choices' : undefined,
      'aria-activedescendant': matches[active]
        ? id + '-choice-' + active
        : undefined,
      'aria-autocomplete': 'list',
      onFocus: () => setOpen(true),
      onBlur: () => setOpen(false),
      onInput: (e: FormEvent<HTMLInputElement>) => {
        setText(e.currentTarget.value)
        setActive(0)
        setOpen(true)
      },
      onKeyDown: press,
    }),
    matches.length
      ? h(
        Choices,
        {
          id: id + '-choices',
          role: 'listbox',
          onCancel: () => setOpen(false),
          overlay: { opener: field.current, blur: false },
        },
        matches.map((token, i) =>
          h(
            Choices.Item,
            {
              as: 'button',
              key: token.value,
              mod: i == active ? 'on' : undefined,
              type: 'button',
              role: 'option',
              tabIndex: -1,
              id: id + '-choice-' + i,
              'aria-selected': i == active,
              onPointerDown: (e: PointerEvent) => e.preventDefault(),
              onClick: () => pick(token),
            },
            token.label,
          )
        ),
      )
      : null,
  )
}
