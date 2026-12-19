import { session } from '@yaks/secrets/session'

export let household = session<string>({
  cookie: 'jolly_rsvp',
  label: 'jolly-rsvp',
  maxAge: 30 * 86400,
})
