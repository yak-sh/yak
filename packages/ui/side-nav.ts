/** Paint the navigation in a document, including before the kit mounts.
 * These functions also run inline and import no component runtime. */
/** Mark the current link across the navigation groups in `side`. */
export let selectSideLink = (
  side: Pick<ParentNode, 'querySelectorAll'>,
  href: string,
): void => {
  for (let link of side.querySelectorAll('.SideNav_Link[href]')) {
    let current = link.getAttribute('href') == href
    link.classList.toggle('SideNav_Link-on', current)
    if (current && link.getAttribute('aria-current') != 'page') {
      link.setAttribute('aria-current', 'page')
    } else if (!current && link.getAttribute('aria-current') == 'page') {
      link.removeAttribute('aria-current')
    }
  }
}

/** Sidebar in a tab's page graph. Only the folds belong to the person
 * across documents. A link is chosen by the address or the view it opens. */
export type Sidebar = {
  current: string
  collapsed: boolean
  shut?: boolean
  folding?: boolean
}

/** Project the page's choice into the kit and the forms that work without JS. */
export let present = (
  side: HTMLElement,
  state: Sidebar,
  select: typeof selectSideLink = selectSideLink,
): void => {
  let { collapsed, current, shut, folding } = state
  side.toggleAttribute('data-folding', !!folding)
  side.classList.toggle('Sidebar-rail', collapsed)
  for (let nav of side.querySelectorAll('.SideNav')) {
    nav.classList.toggle('SideNav-rail', collapsed)
  }
  select(side, current)
  let shell = side.closest('.Shell') ?? side
  if (shut != null) shell.classList.toggle('Shell-shut', shut)
  for (let form of shell.querySelectorAll<HTMLElement>('form[data-side]')) {
    let input = form.querySelector<HTMLInputElement>(
      '[name=sidebar], [name=aside]',
    )
    let button = form.querySelector('button')
    if (!input || !button) continue
    let left = input.name == 'sidebar'
    let closed = left ? collapsed : shut
    if (closed == null) continue
    let value = closed ? 'open' : left ? 'collapsed' : 'shut'
    if (input.value != value) input.value = value
    if (button.getAttribute('aria-expanded') == String(!closed)) continue
    let label = (closed ? form.dataset.show : form.dataset.hide)!
    button.setAttribute('aria-label', label)
    button.setAttribute('data-tip', label)
    button.setAttribute('aria-expanded', String(!closed))
  }
}
