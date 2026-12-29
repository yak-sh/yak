// A session as a part of a reply (@yaks/ux `Part`): one row saying the work it
// is at, how that stands and what it is doing now, read live from the page's
// graph and opening its conversation. The work is the headline: the session is
// named for its task (./name.ts), and its model is a detail.

import { createElement as h, type ReactNode } from 'react'
import { parse } from '@yaks/query/core'
import type { Bundle, Comp } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { labelOf } from '@yaks/model'
import type { ComponentRenderer } from '@yaks/react'
import { Card, Rows } from '@yaks/ui/parts'
import { useAnswered, useHost, useRows } from '@yaks/ux'
import { SESSION } from './comp.ts'
import { asks, sessionName } from './name.ts'
import { ENTRY } from './native.ts'
import { helperLine, type Place, type WorkLine } from './now.ts'
import { dispatchStatus } from './place.ts'
import { marksOf, ordered } from './state.ts'
import { asked, namedIn, namesFrom } from './talk.ts'
import { Work } from './work.ts'

// The newest entries say how a session stands and what it is at.
let TAIL = 100

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

// What a host hands a renderer: a bundle, or a browsing app's flat entity,
// whose `eid` stands beside its components.
type Given = { e: { eid?: string; entity?: { eid?: string } } }

let Progress = (props: Given): ReactNode => {
  let { front, vocab, link, id } = useHost()
  let session = String(props.e.eid ?? props.e.entity?.eid)
  let e = {
    ...props.e,
    entity: { ...props.e.entity, eid: session },
  } as Bundle
  // a page's graph declares only some of what an entry carries
  let q = asks(session, (c) => !!vocab.comp(c))
  // a graph that declares no claims or worked tasks has none to name it by
  let none = `.entity.eid=${session}&.${ENTRY}`
  let claim = useRows(front, vocab.comp('claim') ? q.claim : none)
  let work = useRows(front, vocab.comp('worked') ? q.work : none)
  let first = useRows(front, q.first)
  // a child's opening words are its assignment, not what its fork copied
  let assigned = useRows(
    front,
    e.spawned
      ? `.entity.eid=${derivedEid(`${session}:input`)}&.content&*`
      : none,
  )
  let tail = useAnswered(front, asked(session, TAIL))
  let entries = ordered(tail.rows)
  let ids = namedIn(e, entries)
  let named = useRows(
    front,
    ids.length ? `.entity.eid=${ids.join(',')}&*` : none,
  )
  let ask = comp(entries.findLast((b) => b.ask), 'ask')
  let model = String(ask?.served ?? ask?.to ?? '')
  let label = model &&
    labelOf(
      comp(named.find((b) => b.entity.eid == model), 'model'),
      undefined,
      model,
    )
  let about = {
    session,
    title: sessionName(e, {
      claim,
      work,
      first: assigned.length ? assigned : first,
    }) || id(e),
    since: String(comp(e, 'created')?.at ?? ''),
    href: link?.(session),
  }
  // until its entries are read, how it stands is not known
  let line: WorkLine = tail.ready
    ? helperLine({
      ...about,
      entries,
      marks: marksOf(e),
      fork: !!comp(e, 'fork')?.request,
      place: (dispatchStatus(e) ?? null) as Place,
      ...label ? { model: label } : {},
    }, namesFrom(named))
    : { ...about, step: '' }
  return h(Card, null, h(Rows, null, h(Work, { work: line })))
}

export let views: { renderers: ComponentRenderer<Given['e']>[] } = {
  renderers: [{
    view: 'Conversation.Part',
    match: parse(`.${SESSION}`),
    description:
      'A session’s progress: the work it is at, how it stands and what it is doing now, live, linked to its conversation.',
    schema: {
      type: 'string',
      description: 'A session’s id (S-123).',
    },
    Render: Progress,
  }],
}
