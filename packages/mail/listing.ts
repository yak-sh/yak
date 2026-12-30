// Which rows of an app's mailbox `mail_list` answers: the side asked for,
// newest first.
import { type Built, line, sub } from '@yaks/query'

// The components a letter is made of, asked for by name: a row carries only
// what its filter names, and what a reader wants off a letter is the words,
// the envelope, who it was for, and what became of it.
let LETTER = line`.mail&?doc&?deliver&?delivered&?bounced&?complained`

// Sent is the ask to send, which is what makes a letter outbound. Received is
// neither that nor written here: a letter of the app's own carries its address
// as `from` whether or not it ever asked to go, so a draft is in neither side.
let side = (said: string, mine: string): Built | null =>
  said == 'all'
    ? line``
    : said == 'sent'
    ? line`&.deliver`
    : said == 'received'
    ? line`&!deliver.to&.mail.from!=${mine}`
    : null

/** The query for one side of the mailbox at `mine`: `received`, `sent` or
 * `all`. Null for any other word. The store sorts, because it is where the
 * window is cut. */
export let listing = (
  direction: string,
  mine: string,
  limit = 20,
): Built | null => {
  let which = side(direction, mine)
  return which == null
    ? null
    : line`${sub(LETTER)}${sub(which)}&.order=-created.at&.limit=${limit}`
}
