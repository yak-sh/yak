import { createElement as h } from 'react'
import { Select } from '@yaks/ui/Select'
import { labeled, option, section } from './page-parts.ts'

export let presenceSection = section(
  'presence-friends',
  'Show when I’m online',
  'status presence privacy',
)

// "Show when I'm online": the person's `presence{hidden}`, the same one
// choice Profile has, saved as it changes.
export let showing = (hidden: boolean, page: 'friends' | 'profile') => {
  let id = page == 'friends' ? presenceSection.id : 'presence-profile'
  return labeled(
    id,
    presenceSection.title,
    h(
      Select,
      { id, name: 'presence' },
      option('shown', 'Yes', !hidden),
      option('hidden', 'No', hidden),
    ),
    hidden
      ? 'Your friends don’t see when you’re on yaks.app, and you don’t see when they are.'
      : 'Your friends see when you’re on yaks.app or when you last were, and which of your apps they could open themselves. Nobody else does.',
  )
}
