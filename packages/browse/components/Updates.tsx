/** @jsxImportSource react */
// The owner's home page as @yaks/dashboard's Updates: a card for each thing
// that waits on them, drawn from this page's cache, and what a card is
// answered or put away with written straight to it.
import {
  type FormEvent,
  type MouseEvent as Press,
  useEffect,
  useRef,
  useState,
} from 'react'
import { cardsView, type Placed } from '@yaks/dashboard/updates-view'
import { views } from '@yaks/dashboard/views'
import { answer } from '@yaks/task'
import { Empty, Loading } from '@yaks/ui'
import { type Snooze, snoozeUntil } from '@yaks/wake/snooze'
import { pagePath } from '../hosting.ts'
import { apply } from '../live.ts'
import type { Aside, Home } from './offers.ts'
import { asideOffer } from './offers.ts'
import { inspectIo, pathOf } from './inspect.tsx'
import { follow } from './nav.tsx'

let cards = {
  kinds: views,
  paths: {
    updates: () => pagePath('/'),
    entity: (_: string, eid: string) => pagePath(pathOf(eid)),
  },
}

// What the person has put away: none where no package offers to.
let useAway = (aside: Aside | undefined, actor: string, ids: string[]) => {
  let held = aside?.held(inspectIo, actor, ids) ?? []
  return { held, away: aside?.away(held, Date.now()) ?? new Set<string>() }
}

export let Updates = ({ home, actor }: { home: Home; actor: string }) => {
  let aside = asideOffer()
  // Offered before the first paint, so the hooks in them keep their order.
  let found = home.updates!(actor, inspectIo)
  let { held, away } = useAway(
    aside,
    actor,
    (found ?? []).map((u) => u.eid),
  )
  let [failed, setFailed] = useState('')
  // The button a press was on: a submit a script raises names none.
  let pressed = useRef<HTMLButtonElement | null>(null)
  let box = useRef<HTMLDivElement>(null)
  useEffect(() => setFailed(''), [actor])
  if (!found) return <Loading />
  let space = { eid: actor, slug: '' }
  let updates: Placed[] = found.filter((u) => !away.has(u.eid))
    .map((u) => ({ ...u, space }))
  let had = (target: string) =>
    held.find((b) =>
      (b.subscription as { target?: string } | undefined)?.target == target
    )?.entity.eid
  let send = (bundles: Parameters<typeof apply>[0]) => {
    setFailed('')
    apply(bundles).catch((error) => setFailed((error as Error).message))
  }
  // A card's forms name what they do and the update they do it to.
  let submit = (ev: FormEvent) => {
    let { submitter } = ev.nativeEvent as SubmitEvent
    let form = ev.target as HTMLFormElement
    let kind = form.getAttribute('data-inbox-action')
    ev.preventDefault()
    if (!kind) return
    let field = (name: string) =>
      form.querySelector<HTMLInputElement>(`[name="${name}"]`)?.value
    let button = (submitter ?? pressed.current) as HTMLButtonElement | null
    pressed.current = null
    let sent = button?.closest('form') == form ||
        button?.getAttribute('form') == form.id
      ? button?.getAttribute('name')
      : null
    let said = (name: string) =>
      sent == name ? button!.getAttribute('value') ?? '' : field(name) ?? ''
    let eid = field(kind)
    if (!eid) return
    if (kind == 'choose') {
      let choice = said('choice').trim()
      if (choice) send(answer(eid, choice))
    } else if (kind == 'dismiss') {
      if (aside) send(aside.archive(actor, eid, had(eid)))
    } else if (kind == 'snooze') {
      let until = snoozeUntil(
        said('until') as Snooze,
        Date.now(),
        Intl.DateTimeFormat().resolvedOptions().timeZone,
        field('date') ?? '',
      )
      if (aside && until) send(aside.snooze(actor, eid, until, had(eid)))
    }
  }
  return (
    <div
      ref={box}
      className='Update_List'
      onClick={(ev: Press) => {
        let target = ev.target as Element
        pressed.current = target.closest<HTMLButtonElement>('button')
        let href = target.closest('a[href]')?.getAttribute('href')
        if (href?.startsWith('/')) follow(href)(ev)
      }}
      onSubmit={submit}
    >
      {failed && <p role='alert' className='Update_Status'>{failed}</p>}
      {updates.length
        ? cardsView(
          cards,
          {
            person: actor,
            spaces: [space],
            apex: '',
            aside: aside ? 'archive' : false,
            more: 'The first 50 in the order to take them up.',
          },
          updates,
          () => [],
        )
        : <Empty.Title>{home.empty}</Empty.Title>}
    </div>
  )
}
