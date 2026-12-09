import { inPage } from '@yaks/ui/in-page'
type Browser =
  & Pick<
    typeof globalThis,
    | 'getComputedStyle'
    | 'ResizeObserver'
    | 'requestAnimationFrame'
    | 'cancelAnimationFrame'
  >
  & Partial<Pick<typeof globalThis, 'MutationObserver'>>

/** Fit `list` once to its own box, which its page sizes to the room left
 * for it: every row shown that fits whole, the rest hidden behind More,
 * unless More stands open. Its own text runs in the page as it is drawn
 * (`fitScript`), so it names no function inside it and reaches for nothing
 * outside it.
 *
 * Every row is measured before any is hidden: a row read after one above it
 * was hidden lays the page out again, which for a side of 66 apps took
 * 75 ms a fit, where reading them together takes 6. */
export let fitOnce = (
  list: HTMLElement,
  win: Pick<typeof globalThis, 'getComputedStyle'>,
): void => {
  let view = list.closest<HTMLElement>('[data-fit-scroll]')
  let more = list.querySelector<HTMLElement>('[data-fit-more]')
  if (!view || !more) return
  let all = ([...list.children] as HTMLElement[]).filter((row) => row !== more)
  if (!view.clientHeight || !all.length) return
  for (let row of all) row.hidden = false
  let open = more.getAttribute('aria-expanded') == 'true'
  more.hidden = !open
  if (open) return
  let floor = list.getBoundingClientRect().top + list.clientTop +
    list.clientHeight - parseFloat(win.getComputedStyle(list).paddingBottom)
  let bottoms = all.map((row) => row.getBoundingClientRect().bottom)
  let last = bottoms.at(-1)!
  if (last <= floor) return
  more.hidden = false
  let reserve = more.getBoundingClientRect().bottom - last
  all.forEach((row, i) => row.hidden = bottoms[i] > floor - reserve)
}

/** The code of a script that fits the page's list as the page is drawn,
 * before its first paint: put inside what scrolls with it, after the list
 * and all that follows it. */
export let fitScript = (): string =>
  `{let list=document.currentScript.closest('[data-fit-scroll]')?.querySelector('[data-fit-list]');if(list)(${fitOnce})(list,window)}`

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
    label.textContent = more.title = open ? 'Less' : 'More'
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
