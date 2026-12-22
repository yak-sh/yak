/** @jsxImportSource react */
import { el } from '@yaks/ui'
import { crewed, ent, gated, parents, settled, useHold } from '../../live.ts'
import { statusOf, vocab } from '../../types.ts'
import { useDerived } from '../read.ts'
import { Dot } from '../Dot.tsx'
import { Entity } from '../Entity.tsx'
import { menuAt } from '../nav.tsx'
import {
  slot,
  TileFrame,
  tileLink,
  type TileProps,
  tileTitle,
} from '../Tile.tsx'

let { Title } = TileFrame

let Waiters = el('span', 'TaskWaiters')

// The open tasks that wait for this one, by name.
export let Blocking = ({ eid }: { eid: string }) => {
  useHold(!!vocab.comp('requires') && { required: eid })
  let waiting = useDerived(
    () => parents(eid).filter((d) => d.type == 'requires').map((d) => d.parent),
    [eid],
  )
  useHold(waiting.length > 0 && { rows: waiting })
  let names = useDerived(
    () =>
      waiting.map(ent)
        .filter((t) => t.task && !settled(statusOf(t)))
        .map((t) => t.doc?.title ?? ''),
    [waiting],
  ).filter(Boolean)
  if (!names.length) return null
  let said = names.join(' · ')
  return (
    <Waiters data-tip={said}>
      Blocks {names.length > 1 && `${names.length}: `}
      {said}
    </Waiters>
  )
}

// A task as a small board card, Trello-shaped: wrapping title beside its
// dot, then the shared Meta registry view as a row draws it (its deadline and
// what it waits on, no filing), then the open tasks it blocks. The whole tile is
// the LINK — clickProps on the el: click peeks, double click navigates — and
// right-click serves the app menu (menuAt), so the verbs are one click from
// any board. Drag out to the canvas for the full Task card (the board Item
// owns the drag).
export let TaskTile = ({ e, slots, onOpen }: TileProps) => (
  <TileFrame
    mod={['task', 'dense']}
    {...tileLink(e, onOpen)}
    onContextMenu={menuAt(e)}
  >
    {slot(slots, 'before')}
    <Dot status={statusOf(e)} gated={gated(e)} live={crewed(e)} />
    <Title {...tileTitle(slots, e.doc?.title ?? '')} />
    <Entity eid={e.eid} view='Meta' row>
      {slot(slots, 'after')}
    </Entity>
    <Blocking eid={e.eid} />
    {slot(slots, 'body')}
  </TileFrame>
)
