import { platformSpace } from '@yaks/platform/names'
import type { Bundle, Comp, Tx } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { derivedEid } from '@yaks/graph/identity'
import { after, each, together } from '@yaks/fp'
import { line } from '@yaks/query'
import { ceilings } from '@yaks/platform/plans'
import { meteredOf, type MeteredRow } from '@yaks/platform/meter'

import type { Answer, Offer } from '@yaks/platform/transfer-types'
export type { Answer, Offer } from '@yaks/platform/transfer-types'
export type Transfer = Bundle & { app_transfer: Offer }
export type Request =
  & {
    person: string
    at: string
  }
  & (
    | { eid: string; offer: Omit<Offer, 'giver' | 'to'> }
    | { transfer: string; space: string; answer: Answer }
    // One person moving an app between two spaces they own: done at once,
    // with no offer to answer, and its receipt left as a transfer's is.
    | { eid: string; move: { app: string; from: string; to: string } }
  )

export let answers: Answer[] = ['accept', 'accept-with-editor', 'decline']

let part = (row: Bundle | undefined, name: string) =>
  row?.[name] as Comp | undefined

let id = (value: unknown) =>
  typeof value == 'string'
    ? value
    : String((value as { eid?: string })?.eid ?? '')

let one = (
  tx: Tx,
  eid: string,
): Bundle | undefined | Promise<Bundle | undefined> =>
  after(tx.get([eid]), (rows) => rows[0])

let owners = (tx: Tx, person: string): Bundle[] | Promise<Bundle[]> =>
  tx.read(line`.member.person=${person}&.member.role=owner&?created`)

let live = (row: Bundle | undefined, name: string) =>
  !!row?.[name] && !row.trashed

let home = (
  tx: Tx,
  person: string,
): Bundle | undefined | Promise<Bundle | undefined> =>
  after(owners(tx, person), (seats) => {
    let seat = seats.sort((a, b) =>
      Number(!!part(b, 'member')?.own) - Number(!!part(a, 'member')?.own) ||
      String(part(a, 'created')?.at ?? '').localeCompare(
        String(part(b, 'created')?.at ?? ''),
      )
    )[0]
    return seat ? one(tx, id(part(seat, 'member')?.space)) : undefined
  })

let offered = (
  tx: Tx,
  { person, eid, offer: asked }: Extract<Request, { offer: unknown }>,
): Bundle[] | Promise<Bundle[]> =>
  after(
    together([
      one(tx, asked.app),
      one(tx, asked.from),
      one(tx, asked.recipient),
      owners(tx, person),
      home(tx, asked.recipient),
    ]),
    ([app, source, recipient, seats, target]): Bundle[] | Promise<Bundle[]> => {
      if (
        !live(app, 'app') || id(part(app, 'app')?.space) != asked.from ||
        !live(source, 'space') || platformSpace(part(source, 'space')) ||
        !seats.some((r) => id(part(r, 'member')?.space) == asked.from)
      ) {
        throw new Refused('Only an owner of this app’s space can offer it.')
      }
      if (
        !live(recipient, 'person') || !target || !live(target, 'space') ||
        target.entity.eid == asked.from ||
        platformSpace(part(target, 'space')) ||
        asked.recipient == person
      ) {
        throw new Refused(
          'Choose a different person who owns an active yaks.app space.',
        )
      }
      let offer = { ...asked, giver: person, to: target.entity.eid }
      return after(
        tx.read(
          line`.app_transfer.app=${offer.app}&.app_transfer.from=${offer.from}&.app_transfer.to=${offer.to}&.app_transfer.giver=${person}&.app_transfer.recipient=${offer.recipient}&!app_transfer_answer`,
        ),
        ([prior]) => {
          if (prior && part(prior, 'app_transfer')?.editor != offer.editor) {
            throw new Refused(
              'This person already has an offer for this app. Ask them to decline it before changing the offer.',
            )
          }
          return [{
            entity: { eid: prior?.entity.eid ?? eid },
            app_transfer: offer,
          }]
        },
      )
    },
  )

// What an app's shared links bring with it when its owner moves it to
// another space of theirs: each connection the source space keeps moves to
// the target, so the app calls out as it did. One another app still uses
// can't leave, and the refusal names it, as does another app's store it
// still reads. A person's own connection, or another space's, stays where
// it is.
let carry = (
  tx: Tx,
  o: Offer,
  links: Bundle[],
): Bundle[] | Promise<Bundle[]> =>
  each(links, [] as Bundle[], (out, link) => {
    let eid = id(part(link, 'edge')?.to)
    return after(
      together([
        one(tx, eid),
        tx.read(line`.edge.to=${eid}&.uses&!trashed`),
      ]),
      ([row, users]) => {
        let held = part(row, 'connection')
        if (part(row, 'app')) {
          throw new Refused(
            'Before moving this app, detach the other apps’ stores it uses.',
          )
        }
        if (!held || id(held.owner) != o.from) return out
        let others = users.filter((u) => id(part(u, 'edge')?.from) != o.app)
        if (others.length) {
          throw new Refused(
            `Another app in this space uses its ${
              held.integration ?? 'shared'
            } connection${
              held.account ? ` (${held.account})` : ''
            }. Disconnect it from the other app, or connect a separate one, before moving this app.`,
          )
        }
        return [...out, { entity: { eid }, connection: { owner: o.to } }]
      },
    )
  })

// One person moving an app of theirs to another space they own.
let moved = (
  tx: Tx,
  { person, eid, at, move }: Extract<Request, { move: unknown }>,
): Bundle[] | Promise<Bundle[]> =>
  after(
    together([owners(tx, person), one(tx, move.to)]),
    ([seats, target]) => {
      if (
        move.to == move.from || !live(target, 'space') ||
        platformSpace(part(target, 'space')) ||
        !seats.some((r) => id(part(r, 'member')?.space) == move.to)
      ) {
        throw new Refused('Choose another active space you own.')
      }
      return changed(
        tx,
        eid,
        { ...move, giver: person, recipient: person, editor: false },
        'accept',
        at,
        true,
      )
    },
  )

let changed = (
  tx: Tx,
  transfer: string,
  o: Offer,
  answer: Answer,
  at: string,
  own = false,
) =>
  after(
    together([
      one(tx, o.app),
      one(tx, o.from),
      one(tx, o.to),
      owners(tx, o.giver),
      owners(tx, o.recipient),
      tx.read(line`.app.space=${o.to}&!trashed&?former`),
      tx.read(line`.grant.app=${o.app}&.grant.person=${o.giver}`),
      tx.read(line`.edge.from=${o.app}&.uses`),
      tx.read(line`.edge.to=${o.app}&.uses`),
      tx.read(line`.hostname.serves=${o.app}&!hostname.space&?trashed`),
      tx.read(line`.domain_zone.space=${o.from}&?trashed`),
    ]),
    (
      [
        app,
        source,
        target,
        givers,
        recipients,
        apps,
        grants,
        connections,
        attachments,
        served,
        zones,
      ],
    ): Bundle[] | Promise<Bundle[]> => {
      if (
        !live(app, 'app') || id(part(app, 'app')?.space) != o.from ||
        !live(source, 'space') || !live(target, 'space') ||
        !givers.some((r) => id(part(r, 'member')?.space) == o.from) ||
        !recipients.some((r) => id(part(r, 'member')?.space) == o.to)
      ) {
        throw new Refused('This offer is no longer available.')
      }
      let data = part(app, 'app')!
      let slug = String(data.slug)
      let to = part(target, 'space')!
      if (
        apps.some((r) =>
          part(r, 'app')?.slug == slug ||
          String(part(r, 'former')?.slugs ?? '').split(/\s+/).includes(slug)
        )
      ) {
        throw new Refused(`The address ${to.slug}/${slug} is already in use.`)
      }
      // The space's plan as everything else reads it: a comp, a comped
      // month or a trial gives a plan its row's `plan` does not say.
      let cap = ceilings(
        meteredOf(target as MeteredRow).tier,
        { slug: String(to.slug), store: to.store },
      )?.apps
      if (cap != null && apps.length >= cap) {
        throw new Refused(`${to.slug} has reached its plan’s app limit.`)
      }
      if (data.fence) {
        throw new Refused(
          'This app is releasing a version. Try again when it finishes.',
        )
      }
      let shared = connections.filter((row) => {
        let use = part(row, 'uses')!
        return use.direct || !use.each && !use.lender
      })
      // Synchronous wherever the storage is: this runs in the directory's
      // transaction, which on a Durable Object commits when its body returns.
      return after(own ? carry(tx, o, shared) : [], (carried) => {
        if (!own && shared.length) {
          throw new Refused(
            'Before transferring this app, detach any stores it uses and disconnect any shared credentials. Personal connections and borrowed integrations can stay.',
          )
        }
        let grant = grants[0]
        let keep = answer == 'accept-with-editor'
        let prefix = String(
          part(source, 'space')?.store ?? part(source, 'space')?.slug,
        )
        let former = part(app, 'former')
        // A connected domain serving the app moves with it, and so does its
        // zone.
        let names = new Set(served.map((r) => part(r, 'hostname')?.name))
        let moving = zones.filter((r) =>
          names.has(part(r, 'domain_zone')?.name)
        )
        return [
          ...moving.map((r): Bundle => ({
            entity: { eid: r.entity.eid },
            domain_zone: { space: o.to },
          })),
          {
            entity: { eid: o.app },
            app: {
              space: o.to,
              // A new owner's space pays for chat only once its owner opts in;
              // the same owner moving it keeps what they chose.
              ...(own ? {} : { chat: 'off' }),
              files: data.files ?? `${prefix}/${slug}`,
              store: data.store ?? `${part(source, 'space')?.slug}/${slug}`,
            },
            former: { slug, slugs: slug },
            ...(app?.home ? { home: null } : {}),
          },
          ...carried,
          ...attachments.map(({ entity: { eid } }): Bundle => ({
            entity: { eid },
            $delete: true,
          })),
          ...(grant || keep
            ? [{
              entity: {
                eid: grant?.entity.eid ??
                  derivedEid(`transfer-editor|${o.app}|${o.giver}`),
              },
              ...(keep
                ? {
                  grant: {
                    app: o.app,
                    person: o.giver,
                    access: 'editor',
                    build: true,
                  },
                }
                : { $delete: true }),
            }]
            : []),
          {
            entity: { eid: transfer },
            ...(own ? { app_transfer: o } : {}),
            app_transfer_answer: {
              at,
              answer,
              slugs: [
                ...new Set([
                  slug,
                  ...String(former?.slugs ?? '').split(/\s+/).filter(Boolean),
                ]),
              ].join(' '),
            },
          },
        ]
      })
    },
  )

let answered = (
  tx: Tx,
  asked: Extract<Request, { transfer: string }>,
): Bundle[] | Promise<Bundle[]> =>
  after(one(tx, asked.transfer), (row): Bundle[] | Promise<Bundle[]> => {
    let offer = part(row, 'app_transfer')
    if (
      !offer || id(offer.recipient) != asked.person ||
      id(offer.to) != asked.space
    ) {
      throw new Refused('This offer is not in your Updates.')
    }
    if (part(row, 'app_transfer_answer')?.answer == asked.answer) return []
    if (row?.app_transfer_answer) {
      throw new Refused('This offer has already been answered.')
    }
    if (
      !answers.includes(asked.answer) ||
      asked.answer == 'accept-with-editor' && !offer.editor
    ) {
      throw new Refused('Choose an answer from the offer.')
    }
    if (asked.answer == 'decline') {
      return [{
        entity: { eid: asked.transfer },
        app_transfer_answer: { answer: 'decline', at: asked.at },
      }]
    }
    return changed(
      tx,
      asked.transfer,
      {
        app: id(offer.app),
        from: id(offer.from),
        to: id(offer.to),
        recipient: id(offer.recipient),
        giver: id(offer.giver),
        editor: !!offer.editor,
      },
      asked.answer,
      asked.at,
    )
  })

export let decide = (tx: Tx, asked: Request): Bundle[] | Promise<Bundle[]> =>
  'offer' in asked
    ? offered(tx, asked)
    : 'move' in asked
    ? moved(tx, asked)
    : answered(tx, asked)
