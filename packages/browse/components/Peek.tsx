/** @jsxImportSource react */
// The Peek: what a pressed link to an entity opens where a fine pointer reads
// (nav.tsx openAt). The entity floats over the page it was pressed on, whole,
// in the Full view its own page draws, with its title and body typed into
// right there and its comments under them, the page's comment box at its
// foot; the page beneath stays where it was. Only the page's chat column
// stays on the page. A link pressed inside it
// opens another peek over it, under that link, and the first stays where it
// was. Its Id and the head's open button go to the entity's page; Esc, q or
// the close button put it away, and a press outside every peek puts them all
// away. The head moves it and the corner sizes it. It is a layer (role
// dialog) to vim's keys (App.tsx, @yaks/ux/keys): Enter on a link opens it,
// the cursor walks inside the front one while it is up, and Esc or q sends it
// `cancel`, which puts it away and hands the cursor back to the link.
import { useLayoutEffect, useMemo, useRef } from 'react'
import { Loading, Peek as Frame, place, Tabs } from '@yaks/ui'
import { useObserved, Ux } from '@yaks/ux'
import { ent, type Peeked, peeked, row, useHold } from '../live.ts'
import { entityPath } from '../url.ts'
import { idOf } from '../types.ts'
import { navigate, route } from './nav.tsx'
import { applicable, Entity, resolve } from './Entity.tsx'
import { Id } from './views/Inline.tsx'
import { Icon } from './icons.tsx'
import { moved, moveEl, resizeEl } from './drag.ts'

let { Head, Body, Grip } = Frame
let { Tab } = Tabs

let close = (p: Peeked) => {
  peeked.value = peeked.peek().filter((q) => q != p)
}

let patch = (p: Peeked, change: Partial<Peeked>) => {
  peeked.value = peeked.peek().map((q) => q == p ? { ...p, ...change } : q)
}

// Where it floats: under the link pressed, or over it where only that side
// has room, and again as what it shows loads and its height settles, until
// it is moved or sized by hand. Opened without a link, it hangs from the top
// of the viewport's middle.
let usePlace = (el: { current: HTMLElement | null }, p: Peeked) =>
  useLayoutEffect(() => {
    let box = el.current
    if (!box || p.left != null) return
    let anchor = p.from?.getBoundingClientRect?.() ??
      { left: innerWidth / 2, top: 48, bottom: 48, width: 0 } as DOMRect
    let put = () => place(box, anchor, 'below')
    put()
    if (typeof ResizeObserver != 'function') return
    let watch = new ResizeObserver(put)
    watch.observe(box)
    return () => watch.disconnect()
  }, [p.from, p.left])

// While they are up, a press outside every peek (and outside the popovers
// and menus opened from them, which float in an Overlay of their own) puts
// them all away. The link that opened one is not outside: pressing it again
// opens the entity's page.
let useDismiss = (up: Peeked[]) =>
  useLayoutEffect(() => {
    if (!up.length) return
    let away = (ev: Event) => {
      let at = ev.target as Element | null
      if (at?.closest?.('.Peek, .Overlay')) return
      if (up.some((p) => p.from?.contains(at))) return
      peeked.value = []
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [up])

let Card = ({ p }: { p: Peeked }) => {
  let root = useRef<HTMLDivElement>(null)
  useHold({ entity: p.eid })
  usePlace(root, p)
  let e = ent(p.eid)
  let view = applicable(e).includes('Full') ? 'Full' : resolve(e).view
  let open = () => navigate(entityPath(idOf(e)))

  // The head carries it; a press on one of its links or buttons is that
  // control's.
  let move = (ev: PointerEvent) => {
    let box = root.current!
    if (ev.button != 0 || (ev.target as Element).closest('a, button')) return
    let { offsetLeft: left, offsetTop: top } = box
    moveEl(ev, box, () => 1, () => {}, (dx, dy) => {
      let to = moved(left, top, dx, dy)
      patch(p, { left: to.x, top: to.y })
    })
  }

  let size = (ev: PointerEvent) => {
    if (ev.button != 0) return
    ev.stopPropagation()
    let box = root.current!
    let was = box.classList.contains('Peek-sized')
    box.classList.add('Peek-sized')
    let { offsetLeft: x, offsetTop: y, offsetWidth: w, offsetHeight: h } = box
    resizeEl(
      ev,
      ev.currentTarget as HTMLElement,
      box,
      { x, y, w, h },
      'se',
      () => 1,
      (to) => patch(p, { left: x, top: y, w: to.w ?? w, h: to.h ?? h }),
      () => was || box.classList.remove('Peek-sized'),
    )
  }

  let ready = useObserved(row(p.eid))
  return (
    <Frame
      elRef={root}
      role='dialog'
      aria-label={`${idOf(e)}, peeked`}
      onCancel={() => close(p)}
      mod={!!(p.w || p.h) && 'sized'}
      style={{
        left: p.left == null ? undefined : `${p.left}px`,
        top: p.top == null ? undefined : `${p.top}px`,
        width: p.w ? `${p.w}px` : undefined,
        height: p.h ? `${p.h}px` : undefined,
      }}
    >
      <Head onPointerDown={move}>
        <Id e={e} />
        <Tabs>
          <Tab
            type='button'
            aria-label='Open'
            data-tip='open its page'
            onClick={open}
          >
            <Icon name='arrow-up-right' />
          </Tab>
          <Tab
            type='button'
            aria-label='Close'
            data-tip='close (Esc)'
            onClick={() => close(p)}
          >
            <Icon name='x' />
          </Tab>
        </Tabs>
      </Head>
      <Body>
        {ready
          ? (
            // Its own owner, so its editors keep apart from the page's
            // editors of the same values (@yaks/ux).
            <Ux at='Peek'>
              <Entity eid={p.eid} view={view} chat={false} />
            </Ux>
          )
          : <Loading />}
      </Body>
      <Grip
        onPointerDown={size}
        onDoubleClick={() => patch(p, { w: undefined, h: undefined })}
      />
    </Frame>
  )
}

/** The peeks over this page, the front one last. */
export let Peek = () => {
  let path = useObserved(route)
  let all = useObserved(peeked)
  let up = useMemo(() => all.filter((p) => p.at == path), [all, path])
  useDismiss(up)
  return <>{up.map((p) => <Card key={p.eid} p={p} />)}</>
}
