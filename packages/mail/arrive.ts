// Receiving, with a graph: the questions ./inbound.ts deliberately does not
// ask. That file is pure — a message in, bundles out — and stays that way,
// because a letter's other two properties are lookups: whom it is about
// (`mail.target`), and which earlier letter it answers (`mail.reply_to`).
// Both are questions for the address book and the letters already stored, so
// they live in this file instead.
//
// The address book is read in one direction here: which entity has this
// address. Both ends of a letter are found the same way (`routed`), and the
// one it came from is who wrote it. A sender nobody here knows resolves to
// nobody — never to whatever a routing fallback would have picked — and the
// letter says so with an empty `$actor`. Saying nothing is not the same: a
// batch that names no writer is signed by the graph's owner (@yaks/graph
// `Options.actor`), and a stranger's letter would join the journal as the
// words of whoever runs the mailbox.
//
// The id grammar is the address grammar: an address whose local part is an id
// this graph knows names that entity, resolved by the same call that resolves
// an id a person typed (`graph.address`). Derived, never stored — an
// address-book row per short-lived entity is bookkeeping nobody would keep
// accurate, and writing to an agent should not require creating one.
//
// The Message-ID is what makes an arrival idempotent. An endpoint posted the
// same letter twice, or a sweep that pulls a message it already pulled,
// records it once: the second call returns no bundles at all.

import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import type { ReadTx } from '@yaks/graph/storage'
import { and, type Clause, eq, limit } from '@yaks/query'
import {
  at,
  canon,
  local as localOf,
  mailboxAddress,
  publicAddress,
} from './addr.ts'
import { EMAIL, MAIL } from './comp.ts'
import {
  type Arrival,
  author,
  inbound,
  isAutomatic,
  messageId,
  type Received,
  verdict,
} from './inbound.ts'
import { codeSubject } from './sent.ts'

/** A graph as this file uses one: a read, and the call that resolves an id a
 * caller typed. Nothing here writes — the bundles are returned to the
 * caller. */
export type Book = Pick<Graph, 'read' | 'address'>

// One entity, or none. Everything this file asks is a single-row question, so
// the shape is written once.
let one = async (
  graph: Pick<ReadTx, 'read'>,
  clause: Clause,
): Promise<Eid | null> =>
  (await graph.read(and(clause, limit(1))))[0]?.entity.eid ?? null

/**
 * Which entity has this address, or nobody.
 *
 * Case and punctuation are the address book's own: the canonicalizer in the
 * `normalize` phase (./plugin.ts) means a stored address is already in one
 * form, so a lookup canonicalizes the same way before it queries.
 */
export let wearer = (
  graph: Pick<ReadTx, 'read'>,
  address: string,
  domain?: string,
): Promise<Eid | null> =>
  one(graph, eq(`${EMAIL}.address`, domain ? canon(domain)(address) : address))

/** The entity an id-shaped address at `domain` names, or none: `S-31@yours`
 * is S-31. Only your own domain — everywhere else, a local part is a mailbox
 * name and reading it as an id would misdeliver. */
export let named = async (
  graph: Book,
  address: string,
  domain: string,
): Promise<Eid | null> => {
  let id = localOf(domain)(address)
  if (!id) return null
  try {
    return (await graph.address([id])).get(id) ?? null
  } catch (e) {
    // `S-99@yours` when there is no S-99 is a letter for nobody here, which
    // triage takes — the address door refusing the id is that answer, not a
    // reason to refuse the letter.
    if (e instanceof Refused) return null
    throw e
  }
}

let nobody: Promise<Eid | null> = Promise.resolve(null)

/** The letter other mail systems know by this Message-ID, or none — what
 * threading resolves against, and what makes an arrival idempotent. */
export let known = (graph: Book, id: string): Promise<Eid | null> =>
  id ? one(graph, eq(`${MAIL}.message_id`, id)) : nobody

/** Whom a letter to this address is for: whoever has that address, else the
 * entity its id names, else nobody. */
export let routed = async (
  graph: Book,
  address: string,
  domain?: string,
): Promise<Eid | null> => {
  let exact = await wearer(graph, address, domain)
  if (exact || !domain) return exact
  let mailbox = at(domain)(address) ? mailboxAddress(address) : address
  return (mailbox != address ? await wearer(graph, mailbox, domain) : null) ??
    await named(graph, mailbox, domain)
}

/** One arrival, as another package reads it: the message whole (its headers
 * are only here), the letter as mail records it, and the lookups mail
 * answered. */
export type Read = {
  /** the graph to query */
  graph: Book
  /** the message as it arrived */
  message: Received
  /** what the caller knew beside it: the parsed text, a target it named */
  arrival: Arrival
  /** the letter as mail records it, its `$actor` included */
  letter: Bundle
  /** the letter it answers, where this graph has it */
  reply: Eid | null
  /** who wrote it, where the address book knows them */
  by: Eid | null
  /** an address in the form this graph stores addresses in */
  canonical: (address: string) => string
}

/** What a package makes of an arrival: the bundles to record in place of the
 * letter alone (the letter, perhaps with more on it, and whatever else it
 * means), or nothing to leave it a letter. A package offers one from its
 * `./mail` facet (./readings.ts). */
export type Reading = (
  read: Read,
) => Bundle[] | undefined | Promise<Bundle[] | undefined>

/** What the receiving half needs, besides the message. */
export type Arrivals = {
  /** the graph to query */
  graph: Book
  /** your own mail domain: the one whose addresses this graph can resolve.
   * Without it, every address belongs to somebody else and a letter is
   * recorded against whatever the address book already knows. */
  domain?: string
  /** where a letter addressed to nobody here lands — the triage entity */
  triage?: Eid
  /** Public addresses with dedicated consumers and no ordinary routing. */
  publicAddresses?: string[]
  /** what other packages make of an arrival, asked in order; the first that
   * answers decides what is recorded */
  readings?: Reading[]
}

/**
 * A received message → the bundles that record it, with the two lookups
 * answered: whom it is for and which letter it answers. `receive` is
 * `arrived({ graph, domain, triage })`, and `graph.apply(await receive(message,
 * { text }))` records the letter; the README shows it whole.
 *
 * An empty array of bundles means the letter is already here: the Message-ID
 * is the one identity a letter carries between mail systems, so recording it
 * twice would be the error, not the second delivery.
 *
 * The letter is written by its author, found as a recipient is (`routed`),
 * where the edge vouched for its From address (`Arrival.vouched`), and by
 * nobody where it did not or nobody here has that address: its `$actor` is then
 * empty, so the graph does not sign it as its owner's. An unattributed write
 * is the truth about a stranger's letter, and far better than the mailbox's
 * owner appearing to have written it.
 *
 * What else a letter means is not mail's to say: each of `readings` is asked
 * in turn, and the first that answers says what is recorded instead.
 */
export let arrived = (
  { graph, domain, triage, publicAddresses = [], readings = [] }: Arrivals,
): (m: Received, arrival?: Arrival) => Promise<Bundle[]> =>
async (m, arrival = {}) => {
  let id = messageId(m)
  if (id && await known(graph, id)) return []
  let canonical = domain ? canon(domain) : (address: string) => address
  let to = canonical(m.to)
  if (publicAddress(to, publicAddresses)) {
    let [letter] = inbound({ ...m, to }, {
      at: arrival.at,
      eid: arrival.eid,
      text: arrival.text,
      verified: arrival.vouched === true,
    })
    return [{
      ...letter,
      [MAIL]: {
        ...letter[MAIL] as Comp,
        public: true,
        ...isAutomatic(m) ? { automatic: true } : {},
      },
      $actor: {},
    }]
  }
  let target = arrival.target ?? await routed(graph, m.to, domain) ?? triage
  let answers = m.headers.get('in-reply-to')
  let reply = arrival.reply ??
    (answers ? await known(graph, answers.replace(/[<>]/g, '').trim()) : null)
  let by = arrival.vouched ? await routed(graph, author(m), domain) : null
  let bundles = inbound(m, {
    ...arrival,
    verified: arrival.verified ?? verdict(m.headers) ?? undefined,
    ...(target ? { target } : {}),
    ...(reply ? { reply } : {}),
  })
  let [record] = bundles
  let letter: Bundle = {
    ...record,
    [MAIL]: {
      ...record[MAIL] as Comp,
      ...isAutomatic(m) ? { automatic: true } : {},
      ...codeSubject(m.headers.get('subject') ?? '') ? { sign_in: true } : {},
    },
    $actor: by ? { by } : {},
  }
  for (let read of readings) {
    let said = await read({
      graph,
      message: m,
      arrival,
      letter,
      reply,
      by,
      canonical,
    })
    if (said) return said
  }
  return [letter]
}
