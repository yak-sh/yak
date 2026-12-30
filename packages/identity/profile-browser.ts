/**
 * The Profile page in the browser (D-475 step 3). The page is drawn from the
 * person's rows (./profile-view.ts), and here it is drawn again from the tab's
 * page graph as they move: a name changed in another tab, a space made or
 * given away, a browser that signs in or out, a chat account linked shows at
 * once. Its Save bar writes the person's `account` row through the graph
 * (./account-browser.ts), and signing a browser out is a `signOut{session}`
 * row written through it; signing every one out leaves for the sign-in page.
 * Adding a passkey is its own ceremony (@yaks/passkey/browser).
 *
 * The view is `[data-view="profile"]`, saying what it draws for in
 * `data-profile-view` (`ProfileView`).
 *
 * @module
 */
import { inPage } from '@yaks/ui/in-page'
import { wearSkin } from '@yaks/ui/skins'
import { fragment } from '@yaks/html/dom'
import type { Bundle } from '@yaks/graph'
import type { Client } from '@yaks/client'
import { mint } from '@yaks/graph'
import { leaving, morph, PAGE } from '@yaks/ui/navigate'
import { rebaseSave } from '@yaks/ux/save'
import { bind, reveal } from '@yaks/passkey/browser'
import {
  ACCOUNT,
  accountOf,
  accountWords,
  CHAT_LINKS,
  chatLinksOf,
  ownPasskeysOf,
  PASSKEYS,
  SIGNED_IN,
  signedInOf,
  SIGNS_IN,
  signsInOf,
} from '@yaks/dashboard/account-rows'
import { bindPicture } from './profile-picture-browser.ts'
import { savesAccount } from './account-browser.ts'
import { refusal, tell } from '@yaks/dashboard/page-feedback'
import { pageGraph } from '@yaks/dashboard/page-graph'
import { type ProfileView, profileView } from './profile-view.ts'
import { pickedOf, SIDE_SPACES, sideWords } from '@yaks/dashboard/side-rows'
import { skin } from './skins.ts'

/** The Profile view. */
export let VIEW = '[data-view="profile"]'

// The rows the page carried for its first paint stay as they are.
let KEPT = { leave: (n: Node) => (n as Element).localName == 'script' }

/** Draw `root` again from the rows its graph holds; nothing until the
 * account is in. */
export let drawProfile = (
  root: HTMLElement,
  view: ProfileView,
  rows: {
    account: Bundle[]
    spaces: Bundle[]
    browsers: Bundle[]
    links: Bundle[]
    passkeys?: Bundle[]
    addresses?: Bundle[]
  },
): void => {
  let account = accountOf(rows.account)
  if (!account) return
  // The name as the page last drew it saved, and as it shows now, which may
  // be typing.
  let field = root.querySelector<HTMLInputElement>('input[name=name]')
  let saved = field?.getAttribute('value') ?? ''
  let typed = field?.value ?? ''
  wearSkin(skin(account.skin), root.ownerDocument)
  let next = root.cloneNode(false) as HTMLElement
  next.append(
    fragment(
      root.ownerDocument,
      profileView(
        view,
        account,
        pickedOf(rows.spaces),
        signedInOf(rows.browsers),
        chatLinksOf(rows.links),
        ownPasskeysOf(rows.passkeys ?? []),
        signsInOf(rows.addresses ?? []),
      ),
    ),
  )
  morph(root, next, KEPT)
  // A name that arrives or changes fills the field and becomes what the Save
  // bar holds as saved, unless the person typed in it.
  let name = root.querySelector<HTMLInputElement>('input[name=name]')
  if (name && field && saved != account.name) {
    rebaseSave(name, account.name, typed)
    if (typed != saved) name.value = typed
  }
  reveal(root)
}

/** Keep the Profile view `root` drawn from `graph`, and write through it;
 * `leave` goes to the sign-in page once every browser is signed out. The
 * answer lets go of it all. */
export let bindProfile = (
  root: HTMLElement,
  graph: Pick<Client, 'watch' | 'mutate'>,
  leave: () => void = () => location.assign('/login'),
): () => void => {
  let view = JSON.parse(root.dataset.profileView!) as ProfileView
  let account = graph.watch(ACCOUNT)
  let spaces = graph.watch(SIDE_SPACES)
  let browsers = graph.watch(SIGNED_IN)
  let links = graph.watch(CHAT_LINKS)
  let passkeys = graph.watch(PASSKEYS)
  let addresses = graph.watch(SIGNS_IN)
  let draw = () => {
    drawProfile(root, view, {
      account: account.value,
      spaces: spaces.value,
      browsers: browsers.value,
      links: links.value,
      passkeys: passkeys.value,
      addresses: addresses.value,
    })
    savesAccount(root, graph, view.person, () => account.value)
  }
  let watched = [account, spaces, browsers, links, passkeys, addresses]
  let off = watched.map((w) => w.subscribe(draw))
  let submit = async (e: Event) => {
    let form = e.target as HTMLFormElement
    let session = form.dataset.signOut
    if (session === undefined) return
    e.preventDefault()
    let card = form.closest<HTMLElement>('.Card') ?? form
    tell(card, '')
    try {
      await graph.mutate([{ entity: { eid: mint() }, signOut: { session } }])
      if (session == 'all') leave()
    } catch (error) {
      tell(
        card,
        refusal(error, 'That browser is still signed in. Try again.'),
        true,
      )
    }
  }
  root.addEventListener('submit', submit)
  let unbind = bind(root)
  draw()
  let unbindPicture = bindPicture(root)
  return () => {
    root.removeEventListener('submit', submit)
    unbind()
    unbindPicture()
    for (let stop of off) stop()
    for (let w of watched) w.close()
  }
}

let start = (doc: Document = document) => {
  let bound = new Set<Element>()
  let each = () => {
    for (let root of doc.querySelectorAll<HTMLElement>(VIEW)) {
      if (bound.has(root)) continue
      bound.add(root)
      let { person } = JSON.parse(root.dataset.profileView!) as ProfileView
      let stop = bindProfile(
        root,
        pageGraph([accountWords, sideWords], person),
      )
      leaving(doc).addEventListener('abort', () => {
        bound.delete(root)
        stop()
      }, { once: true })
    }
  }
  each()
  doc.addEventListener(PAGE, each)
}

if (inPage()) start()
