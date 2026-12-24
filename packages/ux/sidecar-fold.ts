/** A person's pill preference, projected before the sidecar binds. */
import { script } from '@yaks/ui/script'
import { PREPARING, type Preparing } from '@yaks/ui/navigate'

export type SidecarFold = { tucked: boolean; at?: number }
type Held = SidecarFold & { pending?: boolean }

/** Read the durable choice supplied by the host, or this browser's newer copy. */
export let openingFold = (
  root: HTMLElement,
  win: Window,
  kept = false,
): Held => {
  let at = Number(root.dataset.sidecarAt) || 0
  let fold = { tucked: root.dataset.sidecarFold == 'true', at }
  // A kept picture may predate a choice made on another device.
  if (kept) return { ...fold, tucked: true }
  try {
    let held = JSON.parse(
      win.localStorage.getItem('yak:sidecar:' + root.dataset.sidecarPerson) ??
        'null',
    ) as Held | null
    if (
      typeof held?.tucked == 'boolean' && (held.pending || (held.at ?? 0) > at)
    ) {
      return held
    }
  } catch { /* The host supplied the fold when storage is disabled. */ }
  return fold
}

export let presentFold = (root: HTMLElement, tucked: boolean): void => {
  root.toggleAttribute('data-tucked', tucked)
  root.querySelector('.Sidecar_Yak')?.setAttribute(
    'aria-expanded',
    String(!tucked),
  )
  for (let item of root.querySelectorAll('.Sidecar_Item')) {
    item.toggleAttribute('inert', tucked)
  }
}

/** The deferred sidecar takes its page's preference before mounting. */
export let prepareSidecarFold = (root: ParentNode, tag?: HTMLElement): void => {
  let car = root.querySelector<HTMLElement>('.Sidecar')
  if (!car || !tag?.dataset.sidecarPerson || !tag.dataset.sidecarSave) return
  for (
    let name of ['sidecarPerson', 'sidecarFold', 'sidecarAt', 'sidecarSave']
  ) {
    let value = tag.dataset[name]
    if (value != null) car.dataset[name] = value
  }
  let yak = car.querySelector<HTMLTemplateElement>('[data-sidecar-yak]')
  if (yak) yak.replaceWith(yak.content)
  let win = car.ownerDocument.defaultView
  if (win) presentFold(car, openingFold(car, win).tucked)
}

export let sidecarFoldAttrs = (
  person: string,
  fold: SidecarFold | undefined,
  save: string,
): Record<string, string> => ({
  'data-sidecar-person': person,
  'data-sidecar-fold': String(fold?.tucked ?? false),
  'data-sidecar-at': String(fold?.at ?? 0),
  'data-sidecar-save': save,
})

/** A shared page learns its caller's fold before it mounts a pill. */
export let resolveSidecarFold = async (tag: HTMLElement): Promise<void> => {
  let path = tag.dataset.sidecarSave
  if (!path || tag.dataset.sidecarPerson) return
  try {
    let answer = await fetch(new URL(path, tag.ownerDocument.location.href), {
      mode: 'same-origin',
    })
    if (answer.status == 401) return
    if (!answer.ok) {
      throw Error('Reading the pill preference returned ' + answer.status)
    }
    let { person, ...fold } = await answer.json() as SidecarFold & {
      person: string
    }
    for (
      let [name, value] of Object.entries(sidecarFoldAttrs(person, fold, path))
    ) {
      tag.setAttribute(name, value)
    }
  } catch (error) {
    globalThis.reportError?.(error)
  }
}

export let sidecarFoldScript = (): string =>
  `{for(let s of document.querySelectorAll('.Sidecar[data-sidecar-person]'))(${
    script(presentFold)
  })(s,(${
    script(openingFold)
  })(s,window,document.documentElement.hasAttribute('data-kept')).tucked)}`

export type SaveFold = (
  path: string,
  person: string,
  tucked: boolean,
) => Promise<SidecarFold>

export type BoundFold = {
  tucked: boolean
  choose: (tucked: boolean) => void
  stop: () => void
}

// Against the page's address, as the read above is: a page may name another
// origin as its `<base>`.
let post: SaveFold = async (path, person, tucked) => {
  let answer = await fetch(new URL(path, location.href), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ person, tucked }),
    keepalive: true,
  })
  if (!answer.ok) {
    throw Error('Saving the pill preference returned ' + answer.status)
  }
  return await answer.json()
}

/** Keep a pending preference through a reload or outage, and serialize saves
 * so a later click in this document reaches the host after an earlier click. */
export let bindFold = (
  root: HTMLElement,
  draw: (tucked: boolean) => void,
  send: SaveFold = post,
): BoundFold | undefined => {
  let { sidecarPerson: person, sidecarSave: path } = root.dataset
  let doc = root.ownerDocument
  let win = doc.defaultView
  if (!person || !path || !win) return
  let key = 'yak:sidecar:' + person
  let state = openingFold(root, win)
  let writing: Promise<void> | undefined
  let hold = (fold: Held) => {
    try {
      win.localStorage.setItem(key, JSON.stringify(fold))
    } catch { /* The graph remains available without local storage. */ }
  }
  let save = () => {
    if (!state.pending || writing) return
    let sent = state
    writing = send(path, person, sent.tucked).then((saved) => {
      if (state != sent) return
      state = saved
      root.dataset.sidecarFold = String(saved.tucked)
      root.dataset.sidecarAt = String(saved.at ?? 0)
      hold(saved)
    }).catch((error) => {
      globalThis.reportError?.(error)
    }).finally(() => {
      writing = undefined
      if (state != sent) save()
    })
  }
  let restore = () => {
    let found = openingFold(root, win)
    if (
      found.at == state.at && found.tucked == state.tucked &&
      !!found.pending == !!state.pending
    ) return
    state = found
    draw(found.tucked)
  }
  let storage = (event: StorageEvent) => {
    if (event.key == key) restore()
  }
  let pageshow = (event: PageTransitionEvent) => {
    if (event.persisted) restore()
  }
  let preparing = (event: Event) => {
    let { page } = (event as CustomEvent<Preparing>).detail
    let incoming = page.querySelector<HTMLElement>(
      '.Sidecar[data-sidecar-person]',
    )
    if (incoming?.dataset.sidecarPerson != person) return
    if (Number(incoming.dataset.sidecarAt) <= Number(root.dataset.sidecarAt)) {
      return
    }
    root.dataset.sidecarFold = incoming.dataset.sidecarFold
    root.dataset.sidecarAt = incoming.dataset.sidecarAt
    restore()
  }
  doc.addEventListener(PREPARING, preparing)
  win.addEventListener('storage', storage)
  win.addEventListener('online', save)
  win.addEventListener('pageshow', pageshow)
  save()
  return {
    tucked: state.tucked,
    choose: (tucked: boolean) => {
      state = { ...state, tucked, pending: true }
      hold(state)
      save()
    },
    stop: () => {
      doc.removeEventListener(PREPARING, preparing)
      win.removeEventListener('storage', storage)
      win.removeEventListener('online', save)
      win.removeEventListener('pageshow', pageshow)
    },
  }
}
