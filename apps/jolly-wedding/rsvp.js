export const meals = [
  'Normal menu is fine',
  'Chicken tenders and veggie sticks',
  'Pasta',
]

export function greeting(rows) {
  const names = rows.filter(({ guest }) =>
    !guest.child && !(guest.first_name || '').includes('+1')
  )
    .map(({ guest }) => guest.first_name).filter(Boolean)
  if (names.length < 2) return names[0] || 'friends'
  if (names.length === 2) return names.join(' and ')
  return `${names.slice(0, -1).join(', ')}, and ${names.at(-1)}`
}

export function guestFilter(party) {
  return `.guest.party=${encodeURIComponent(party)}&?rsvp`
}

export function replies(rows, forms, now = new Date().toISOString()) {
  if (rows.length !== forms.length) {
    throw new Error('Please reload your invitation and try again.')
  }
  return rows.map((row, index) => {
    const form = forms[index]
    const first = String(form.get('first_name') || '').trim()
    const last = String(form.get('last_name') || '').trim()
    const attendance = form.get('attending')
    const meal = form.get('kids_meal') || meals[0]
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
    const dietary = String(form.get('dietary_restrictions') || '').trim()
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
