// Mailing a household its invitation link. Typing an address opens nothing: the
// link goes to the address, so only somebody who reads its mail gets in. The
// page is answered before the list is read, so neither the answer nor how long
// it took says whether an address is on it.
import { hashed, invitation, linkFor, read, write } from './household.js'

// How many times in a day (UTC) an address is mailed, and a browser may ask.
let ADDRESS = 3
let BROWSER = 10

// The next ask counted on a row, or null past `most`. `$was` refuses the write
// if another ask was counted since the row was read.
let counted = async (row, most) => {
  let day = new Date().toISOString().slice(0, 10)
  let held = row?.link_asks
  let count = held?.day === day ? held.count : 0
  return count < most
    ? {
      link_asks: { day, count: count + 1 },
      $was: {
        link_asks: {
          day: held ? await hashed(held.day) : null,
          count: held ? await hashed(String(held.count)) : null,
        },
      },
    }
    : null
}

/** Counts one ask from this browser; false once it has asked too often. */
export let mayAsk = async (req, env) => {
  let browser = req.headers.get('x-yak-via')
  if (!browser) return true
  let [row] = await read(
    env.APP,
    `.link_asker.browser=${JSON.stringify(browser)} ?link_asks .limit=1`,
  )
  let next = await counted(row, BROWSER)
  if (!next) return false
  let wrote = await write(env.APP, [{
    ...(row && { entity: { eid: row.entity.eid } }),
    link_asker: { browser },
    ...next,
  }])
  if (!wrote.ok && wrote.status !== 409) {
    throw new Error(`Wedding ask failed (${wrote.status})`)
  }
  return wrote.ok
}

/** Mails the household's link to `address`, if it is on the list and has not
 * had its letters for today. */
export let mailLink = async (env, address) => {
  let row = await invitation(env, 'email', address)
  let next = row && await counted(row, ADDRESS)
  if (!next) return
  let link = await linkFor(env, row.invitation.party)
  link.hash = 'rsvp'
  let [known] = await read(
    env.APP,
    `.email.address=${JSON.stringify(address)} .limit=1`,
  )
  let to = known?.entity.eid ?? '$guest'
  // Counted and sent in one write, so a letter is never sent uncounted.
  let wrote = await write(env.APP, [
    { entity: { eid: row.entity.eid }, ...next },
    ...(known ? [] : [{ entity: { eid: to }, email: { address } }]),
    {
      entity: { eid: '$letter' },
      doc: {
        title: 'Your invitation link for Jeff and Molly’s wedding',
        body: 'Here is the link you asked for on our wedding site:\n\n' +
          `[Open your invitation](${link.href})\n\n` +
          'It opens your household’s replies and our photo album, and anyone ' +
          'who has it can change your replies, so please keep it to your ' +
          'household.\n\n' +
          'If you didn’t ask for this, you can ignore it.\n\n' +
          'Love, Jeff & Molly',
      },
      mail: {},
      deliver: { to },
    },
  ])
  if (!wrote.ok && wrote.status !== 409) {
    throw new Error(`Wedding letter failed (${wrote.status})`)
  }
}
