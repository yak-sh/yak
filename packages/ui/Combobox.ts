/** A field and its anchored list of suggestions. @module */
import {
  createElement as h,
  type FormEvent,
  Fragment,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { Choices } from './Choices.ts'
import { Field, type FieldProps } from './Field.ts'
import { Float, type FloatProps } from './float.ts'
import { escapeOverlay } from './overlays.ts'

export type Suggestion = {
  value: string
  label: string
  /** Consecutive groups have a rule between them. */
  group?: string
  note?: string
  subtitle?: ReactNode
  content?: ReactNode
}

type ListFloatProps = Omit<FloatProps, 'anchor'> & {
  anchor: { current: HTMLElement | null }
}

type ListProps = {
  id: string
  anchor: ListFloatProps['anchor']
  options: readonly Suggestion[]
  active: number
  onChoose: (value: string, index: number) => void
  onDismiss?: () => void
  onHover?: (index: number) => void
  side?: FloatProps['side']
  /** the choices are code, set in the code face */
  code?: boolean
  /** Render the list directly in its host, which owns dismissal. */
  inline?: boolean
  Float?: (props: ListFloatProps) => ReturnType<typeof Float>
}

let optionId = (list: string, index: number) => list + '-' + index

/** Wires a separately hosted field to its suggestion list. */
export let comboboxAttrs = (
  id: string,
  options: readonly Suggestion[],
  active: number,
): {
  role: 'combobox'
  'aria-autocomplete': 'list'
  'aria-expanded': boolean
  'aria-controls'?: string
  'aria-activedescendant'?: string
} => ({
  role: 'combobox',
  'aria-autocomplete': 'list',
  'aria-expanded': options.length > 0,
  'aria-controls': options.length ? id : undefined,
  'aria-activedescendant': options[active] ? optionId(id, active) : undefined,
})

/** Results for a host-managed field, inline or floating below it. */
let List = (
  {
    id,
    anchor,
    options,
    active,
    onChoose,
    onDismiss,
    side = 'below',
    code,
    inline,
    Float: Floating = Float,
    onHover,
  }: ListProps,
): ReactElement<ListFloatProps> | ReactElement | null => {
  let list = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView?.({
      block: 'nearest',
    })
  }, [active, options[active]?.value])
  if (!options.length) return null
  let choices = h(
    Choices.List,
    {
      id,
      role: 'listbox',
      elRef: list,
      mod: [inline && 'inline', code && 'code'],
    },
    options.map(({ value, label, group, note, subtitle, content }, i) =>
      h(
        Fragment,
        { key: value },
        i > 0 && options[i - 1].group != group &&
          h(Choices.Rule, { 'aria-hidden': true }),
        h(
          Choices.Item,
          {
            as: 'button',
            type: 'button',
            id: optionId(id, i),
            mod: i == active ? 'on' : undefined,
            role: 'option',
            'aria-selected': i == active,
            tabIndex: -1,
            onPointerDown: (e: PointerEvent) => e.preventDefault(),
            onClick: () => onChoose(value, i),
            onMouseEnter: onHover && (() => onHover(i)),
          },
          content ?? h(
            Fragment,
            null,
            h(Choices.Text, null, label),
            note && h(Choices.Note, null, note),
            subtitle && h(Choices.Subtitle, null, subtitle),
          ),
        ),
      )
    ),
  )
  if (inline) return choices
  return h<ListFloatProps>(
    Floating,
    { anchor, side, align: 'start' },
    h(
      Choices,
      { onCancel: onDismiss, overlay: { opener: anchor.current, blur: false } },
      choices,
    ),
  )
}

type Props = FieldProps & {
  id?: string
  options: readonly Suggestion[]
  /** answering true keeps the list open, for choosing another */
  onChoose: (value: string, index: number) => void | true
  onText: (text: string) => void
  elRef?: { current: HTMLInputElement | null }
  /** what the list floats under, flush with its start and as wide: the
   * field, unless the field sits inside a wider one (a field of pills) */
  under?: { current: HTMLElement | null }
  active?: number
  onActive?: (index: number) => void
  onKey?: (e: KeyboardEvent<HTMLInputElement>) => void
  /** Keep the choices in the layout. A dialog around them owns dismissal. */
  inline?: boolean
}

let nativeKey = (
  e: globalThis.KeyboardEvent | { nativeEvent: globalThis.KeyboardEvent },
): globalThis.KeyboardEvent => 'nativeEvent' in e ? e.nativeEvent : e

let Input = (
  {
    id,
    options,
    onChoose,
    onText,
    elRef,
    under,
    active,
    onActive,
    onKey,
    inline,
    ...props
  }: Props,
): ReactElement => {
  let uid = useId()
  let list = (id ?? uid) + '-choices'
  let own = useRef<HTMLInputElement>(null)
  let anchor = elRef ?? own
  let [open, setOpen] = useState(!!props.autoFocus)
  let [index, setIndex] = useState(0)
  let shown = (inline || open) && !props.disabled ? options : []
  let pick = Math.min(active ?? index, Math.max(0, shown.length - 1))
  let move = onActive ?? setIndex
  let choose = (value: string, index: number) => {
    move(0)
    setOpen(onChoose(value, index) == true)
  }
  return h(
    Fragment,
    null,
    h(Field, {
      ...props,
      id,
      ...comboboxAttrs(list, shown, pick),
      elRef: anchor,
      autoComplete: 'off',
      onFocus: () => setOpen(true),
      onBlur: () => setOpen(false),
      onInput: (e: FormEvent<HTMLInputElement>) => {
        setOpen(true)
        move(0)
        onText(e.currentTarget.value)
      },
      onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
        let native = nativeKey(e)
        if (native.isComposing) return
        if (e.key == 'Escape' && shown.length && !inline) {
          escapeOverlay(e.currentTarget.ownerDocument, native)
          if (!native.defaultPrevented) {
            e.preventDefault()
            setOpen(false)
          }
          return
        }
        let step = e.key == 'ArrowDown' ? 1 : e.key == 'ArrowUp' ? -1 : 0
        if (step && options.length && !e.altKey && !e.ctrlKey && !e.metaKey) {
          e.preventDefault()
          setOpen(true)
          if (shown.length) {
            // With none picked, up starts at the last.
            let from = pick < 0 && step < 0 ? 0 : pick
            move((from + step + shown.length) % shown.length)
          }
        } else if (
          e.key == 'Enter' && shown[pick] && !e.altKey && !e.ctrlKey &&
          !e.metaKey && !e.shiftKey
        ) {
          e.preventDefault()
          choose(shown[pick].value, pick)
        } else onKey?.(e)
      },
    }),
    h(List, {
      id: list,
      anchor: under ?? anchor,
      options: shown,
      active: pick,
      onChoose: choose,
      inline,
      onDismiss: inline ? undefined : () => setOpen(false),
    }),
  )
}

/** A text field and its suggestions, or just the list for a host-owned field. */
export let Combobox: ((props: Props) => ReactElement) & {
  List: typeof List
} = Object.assign(Input, { List })
