import { inPage } from '@yaks/ui/in-page'
import { script } from '@yaks/ui/script'
type Browser =
  & Pick<
    typeof globalThis,
    | 'getComputedStyle'
    | 'ResizeObserver'
    | 'requestAnimationFrame'
    | 'cancelAnimationFrame'
  >
  & Partial<Pick<typeof globalThis, 'MutationObserver'>>

/** What a fit saw and left: the rows, which it hid, the room and a row's
 * height. */
type Fit = {
  open: boolean
  floor: number
  height: number
  rows: HTMLElement[]
  hidden: HTMLElement['hidden'][]
}

/** Fit `list` once to its own box, which its page sizes to the room left
 * for it: every row shown that fits whole, the rest hidden behind More,
 * unless More stands open. Its own text runs in the page as it is drawn
 * (`fitScript`), so it reaches for nothing outside it.
 *
 * Each write lays the side out again (and restyles what its `:has()` rules
 * reach), so every row is measured before any is hidden, and a fit that
 * finds the rows as the last fit left them, in the same room, writes
 * nothing. A page fits its list three or four times as it is drawn (its
 * script, the module, a redraw, a resize): for 66 apps each took 75 ms. What
 * the last fit left is kept on the list, for each copy of this code.
 */
export let fitOnce = (
  list: HTMLElement,
  win: Pick<typeof globalThis, 'getComputedStyle'>,
): void => {
  let view = list.closest<HTMLElement>('[data-fit-scroll]')
  let more = list.querySelector<HTMLElement>('[data-fit-more]')
  if (!view || !more) return
  let all = ([...list.children] as HTMLElement[]).filter((row) => row !== more)
  if (!view.clientHeight || !all.length) return
  let open = more.getAttribute('aria-expanded') == 'true'
  let hidden = () => all.map((row) => row.hidden)
  // Read before any write, while the side is laid out as it stands: the
  // room is the same as with every row shown and More hidden, which is
  // what a fit measures.
  // Compare row and list edges in the same fractional coordinates. A
  // rounded clientHeight can make a list that fits look just too short.
  // Showing More then grows the sidebar's list into the spare space;
  // the next resize fit hides More and makes it look too short again.
  let style = win.getComputedStyle(list)
  let floor = list.getBoundingClientRect().bottom -
    parseFloat(style.borderBottomWidth) - parseFloat(style.paddingBottom)
  let height = all[0].getBoundingClientRect().height
  let held = list as HTMLElement & { [fit: symbol]: Fit | undefined }
  let key = Symbol.for('@yaks/ux/fit-list')
  let last = held[key]
  let unchanged = (was: Fit) =>
    was.open == open && was.rows.length == all.length &&
    all.every((row, i) => row == was.rows[i]) &&
    hidden().every((hid, i) => hid == was.hidden[i]) &&
    more.hidden == !(open || was.hidden.some(Boolean)) &&
    (open || (was.floor == floor && was.height == height))
  if (last && unchanged(last)) return
  for (let row of all) row.hidden = false
  more.hidden = !open
  let seen: Fit = { open, floor, height, rows: all, hidden: hidden() }
  held[key] = seen
  if (open) return
  let bottoms = all.map((row) => row.getBoundingClientRect().bottom)
  let end = bottoms.at(-1)!
  if (end <= floor) return
  more.hidden = false
  let reserve = more.getBoundingClientRect().bottom - end
  all.forEach((row, i) => row.hidden = bottoms[i] > floor - reserve)
  seen.hidden = hidden()
}

/** The code of a script that fits the page's list as the page is drawn,
 * before its first paint: put inside what scrolls with it, after the list
 * and all that follows it. */
export let fitScript = (): string =>
  `{let list=document.currentScript.closest('[data-fit-scroll]')?.querySelector('[data-fit-list]');if(list)(${
    script(fitOnce)
  })(list,window)}`

/** Keep whole rows in the list's box, leaving room for the disclosure. The
 * page sizes the box to the room the rest of its scroller leaves it, and
 * lets it grow whole while More stands open. Without the browser
 * enhancement, every row is shown. */
export let fitList = (list: HTMLElement, win: Browser): () => void => {
  let view = list.closest<HTMLElement>('[data-fit-scroll]')!
  let more = list.querySelector<HTMLButtonElement>('[data-fit-more]')!
  let label = more.querySelector<HTMLElement>('[data-fit-label]')!
  // Read each time: rows come and go as what the list shows changes.
  let rows = () =>
    [...list.children].filter((row) => row !== more) as HTMLElement[]

  let expand = (open: boolean) => {
    more.setAttribute('aria-expanded', String(open))
    label.textContent = more.dataset.tip = open ? 'Less' : 'More'
  }
  // A list drawn again (the side redrawn from its rows) is fitted before the
  // frame that would show it whole: what the fit itself changes is never
  // heard as such a change.
  let drawn = win.MutationObserver && new win.MutationObserver(() => fit())
  let fit = () => {
    fitOnce(list, win)
    drawn?.takeRecords()
  }
  drawn?.observe(list, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['hidden'],
  })
  let toggle = () => {
    let first = rows().find((row) => row.hidden)
    expand(!!first)
    fit()
    first?.focus()
  }
  // Hiding overflow changes the observed list's height. Fit after delivery.
  let frame: number | null = null
  let size = new win.ResizeObserver(() => {
    frame ??= win.requestAnimationFrame(() => {
      frame = null
      fit()
    })
  })
  size.observe(view)
  size.observe(list)
  more.addEventListener('click', toggle)
  fit()
  return () => {
    size.disconnect()
    drawn?.disconnect()
    if (frame != null) win.cancelAnimationFrame(frame)
    more.removeEventListener('click', toggle)
  }
}

if (inPage()) {
  let stop: (() => void) | undefined
  let bind = () => {
    stop?.()
    let list = document.querySelector<HTMLElement>('[data-fit-list]')
    stop = list ? fitList(list, globalThis) : undefined
  }
  bind()
  document.addEventListener('yak-page', bind)
}
