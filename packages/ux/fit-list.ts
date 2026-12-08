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

/** Fit `list` once to its scroller: every row shown that fits whole above
 * what follows the list, the rest hidden behind More, unless More stands
 * open. Its own text runs in the page as it is drawn (`fitScript`), so it
 * names no function inside it and reaches for nothing outside it. */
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
  more.hidden = false
  let end = view.lastElementChild!.getBoundingClientRect().bottom
  let floor = view.getBoundingClientRect().top + view.clientTop +
    view.clientHeight - parseFloat(win.getComputedStyle(view).paddingBottom)
  let overflow = end + view.scrollTop - floor
  let last = all.at(-1)!.getBoundingClientRect().bottom
  let reserve = more.getBoundingClientRect().bottom - last
  if (overflow <= reserve) {
    more.hidden = true
    more.setAttribute('aria-expanded', 'false')
    let label = more.querySelector('[data-fit-label]')
    if (label) label.textContent = more.title = 'More'
  } else if (more.getAttribute('aria-expanded') != 'true') {
    for (let row of all) {
      if (row.getBoundingClientRect().bottom > last - overflow) {
        row.hidden = true
      }
    }
  }
}

/** The code of a script that fits the page's list as the page is drawn,
 * before its first paint: put inside what scrolls with it, after the list
 * and all that follows it. */
export let fitScript = (): string =>
  `{let list=document.currentScript.closest('[data-fit-scroll]')?.querySelector('[data-fit-list]');if(list)(${fitOnce})(list,window)}`

/** Keep whole rows in view, leaving room for the disclosure and everything
 * after the list. Without the browser enhancement, every row is shown. */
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
