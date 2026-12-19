// The wedding's reply rules: who a household's greeting names, the children's
// meals, and what each guest's form may change.

export let meals = [
  'Normal menu is fine',
  'Chicken tenders and veggie sticks',
  'Pasta',
]

export type Guest = {
  first_name?: string
  last_name?: string
  child?: boolean
  party?: string
  order?: number
}

export type Reply = {
  attending?: boolean | null
  dietary?: string
  kids_meal?: string | null
  responded?: string
}

export type Row = { entity: { eid: string }; guest: Guest; rsvp?: Reply }

export type Fields = Record<string, unknown>

export let greeting = (rows: Row[]) => {
  let names = rows.filter(({ guest }) =>
    !guest.child && !(guest.first_name || '').includes('+1')
  ).map(({ guest }) => guest.first_name).filter(Boolean)
  if (names.length < 2) return names[0] || 'friends'
  if (names.length === 2) return names.join(' and ')
  return `${names.slice(0, -1).join(', ')}, and ${names.at(-1)}`
}

let said = (value: unknown) => value == null ? '' : String(value)

export let replies = (
  rows: Row[],
  forms: Fields[],
  now = new Date().toISOString(),
) => {
  if (rows.length !== forms.length) {
    throw new Error('Please reload your invitation and try again.')
  }
  return rows.map((row, index) => {
    let form = forms[index]
    let first = said(form.first_name).trim()
    let last = said(form.last_name).trim()
    let attendance = form.attending == null ? null : String(form.attending)
    let meal = said(form.kids_meal) || meals[0]
    if (!first) throw new Error('Please enter a first name for each guest.')
    if (first.length > 100 || last.length > 100) {
      throw new Error('Please keep each name under 100 characters.')
    }
    if (![null, 'true', 'false'].includes(attendance)) {
      throw new Error('Choose whether each guest is attending.')
    }
    if (row.guest.child && !meals.includes(meal)) {
      throw new Error('Please choose one of the children’s meals.')
    }
    let dietary = said(form.dietary_restrictions).trim()
    if (dietary.length > 2000) {
      throw new Error(
        'Please keep dietary restrictions under 2,000 characters.',
      )
    }
    return {
      entity: { eid: row.entity.eid },
      guest: { first_name: first, last_name: last },
      rsvp: {
        attending: attendance === null ? null : attendance === 'true',
        dietary,
        kids_meal: row.guest.child ? meal : null,
        responded: now,
      },
    }
  })
}
