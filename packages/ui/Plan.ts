/**
 * Comparable offers in a grid. Each Plan holds a Price, a Note, a List
 * and an action, aligned across the Plans that sit beside it. A `Mark`
 * after an item's words says what it comes with (Yearly).
 *
 * @module
 */
import type { Sheet } from './sheet.ts'
import { createElement as h } from 'react'
import { Button } from './Button.ts'
import { Card } from './Card.ts'
import { block, type Part } from './el.ts'
import type { Colors, Specimen } from './theme.ts'

/** Cards aligned by price, note, features and action. */
export let Plans: Part = block('div', 'Plans', {})

/** A card showing something available at a stated price. */
export let Plan:
  & Part
  & Record<
    'Price' | 'Label' | 'Per' | 'Note' | 'List' | 'Item' | 'Credit' | 'Mark',
    Part
  > = block(Card, 'Plan', {
    Price: 'h3',
    Label: 'span',
    Per: 'span',
    Note: 'p',
    List: 'ul',
    Item: 'li',
    Credit: 'li',
    Mark: 'span',
  })

export let description = 'Comparable offers, with aligned prices and actions.'

export let sheet = (c: Colors): Sheet => ({
  Plans: { gap: true },
  Plan: { gap: true },
  Plan_Price: { fg: c.heading, bold: true },
  Plan_Label: { fg: c.heading, bold: true, block: true },
  Plan_Note: { fg: c.muted },
  Plan_List: { indent: 2 },
  Plan_Credit: { fg: c.accent, bold: true },
  Plan_Mark: { fg: c.accent, bold: true },
})

let offer = (price: string, note: string, feature: string, current = false) =>
  h(
    Plan,
    { mod: current && 'current' },
    h(
      Plan.Price,
      null,
      h(Plan.Label, null, note),
      price,
      ' ',
      h(Plan.Per, null, 'per month'),
    ),
    h(Plan.Note, null, note),
    h(
      Plan.List,
      null,
      h(
        Plan.Credit,
        null,
        h('span', { className: 'Plan_CreditIcon', 'aria-hidden': true }, '★'),
        'A free first issue',
      ),
      h(Plan.Item, null, feature),
      h(Plan.Item, null, 'A tote bag ', h(Plan.Mark, null, 'Yearly')),
    ),
    h(Button, { type: 'button' }, 'Choose'),
  )

export let specimens = (): Specimen[] => [[
  'Plans and Plan',
  h(
    Plans,
    null,
    offer('$5', 'Digital', 'Read online'),
    offer('$10', 'Print and digital', 'Get a printed copy too', true),
  ),
]]
