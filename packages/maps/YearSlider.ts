/** Pick one year from an inclusive range or show all years. */
import { createElement as h, type ReactElement, useEffect, useId } from 'react'
import { Button } from '@yaks/ui/parts'
import { look } from './look.ts'

export type YearSliderProps = {
  range: [number, number]
  year?: number | null
  /** The thumb's initial position while all years are visible. */
  initial?: number
  onYear: (year: number | null) => void
}

/** An exact year by keyboard, a range to scrub through, and an all-years view. */
export let YearSlider = (
  { range: [first, last], year, initial, onYear }: YearSliderProps,
): ReactElement => {
  let id = useId()
  useEffect(() => look(document), [])
  let shown = year ?? initial ?? last
  return h(
    'div',
    { className: 'MapYear' },
    h('label', { htmlFor: id }, 'Year · ', year ?? 'All years'),
    h(
      'div',
      { className: 'MapYear_Controls' },
      h('input', {
        className: 'MapYear_Range',
        id,
        type: 'range',
        min: first,
        max: last,
        value: shown,
        onInput: (e) => onYear(e.currentTarget.valueAsNumber),
      }),
      h('input', {
        className: 'Field MapYear_Exact',
        key: shown,
        type: 'number',
        min: first,
        max: last,
        defaultValue: shown,
        'aria-label': 'Enter a year between ' + first + ' and ' + last,
        onChange: (e) => {
          let value = e.currentTarget.valueAsNumber
          if (!Number.isInteger(value)) {
            e.currentTarget.value = String(shown)
            return
          }
          let chosen = Math.max(first, Math.min(last, value))
          e.currentTarget.value = String(chosen)
          onYear(chosen)
        },
      }),
      h(
        Button,
        { disabled: year == null, onClick: () => onYear(null) },
        'All years',
      ),
    ),
  )
}
