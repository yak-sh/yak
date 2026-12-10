// The app stores' texts name the provider that carried them.
import { line } from '@yaks/query'
import type { Rule } from './mover.ts'

/** Existing app texts were all carried by Telnyx. Keep their identities and
 * opaque receipts, naming the transport so new providers cannot collide. */
export let phoneRule: Rule = {
  mark: 'yak/store/phone-provider/1',
  core: ['text'],
  find: line`.text&!text.via`,
  live: 'all',
  move: (row) => [{ entity: row.entity, text: { via: 'telnyx' } }],
}
