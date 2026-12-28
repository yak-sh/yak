// Shared page types and presentation used by the platform's pages.
import { createElement as h, type ReactNode } from 'react'
import { ErrorNotice } from '@yaks/ui/ErrorNotice'
import { Notice } from '@yaks/ui/parts'
import type { Preview } from '@yaks/platform/link-preview'
import { type Host, url } from '@yaks/platform/host'

export type Kids = ReactNode

// A page's own script: constant code, which says nothing a person typed. A
// page brought in place (@yaks/ui/navigate) runs it again, so it runs in a
// block of its own, and adds what it listens for with `signal`, aborted once
// its page leaves. Its lines end in semicolons: code opening with `(` would
// otherwise be read as a call on the line before.
export let run = (code: string): ReactNode =>
  h('script', {
    dangerouslySetInnerHTML: {
      __html: `{
let leave = new AbortController();
document.addEventListener('yak-leave', () => leave.abort(), { once: true });
let signal = leave.signal;
${code.trim()}
}`,
    },
  })

// The button's half. Constant code, no interpolation, and nothing is written
// to the page but a class: the words come from the span beside the button
// rather than an attribute of its own, so there is one copy of them on the
// page and nothing to keep in step. A copy turns its glyph to a check for a
// moment (`Copy-copied`). Where the clipboard is refused — an insecure origin,
// a browser that asks first — the words are selected instead, so the person's
// own copy keystroke lands.
export let copying = (): ReactNode =>
  run(`
for (let go of document.querySelectorAll('.Copy_Go')) {
  let said = go.previousElementSibling, box = go.parentElement, done
  go.hidden = false
  go.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(said.textContent)
      box.classList.add('Copy-copied')
      clearTimeout(done)
      done = setTimeout(() => box.classList.remove('Copy-copied'), 2000)
    } catch (_) {
      let range = document.createRange()
      range.selectNodeContents(said)
      let sel = getSelection()
      sel.removeAllRanges()
      sel.addRange(range)
    }
  }, { signal })
}
`)

export let home = (env: Host): ReactNode =>
  h('a', { className: 'Away', href: url(env, '/') }, 'yaks.app')

export type Said = {
  skin?: string
  title: string
  preview?: Preview
  lead?: Kids
  status?: number
  headers?: Record<string, string>
  layout?: string
  head?: string
  /** Same-origin mount for the sheet and its SVG filters, fonts and scripts. */
  assets?: string
  /** Served at a space's own address, where yaks.app's site search and
   * feedback doors do not answer: the page is drawn without them. */
  atSpace?: boolean
  /** Whether the page uses the date and tooltip enhancer. */
  dates?: boolean
  /** what the page says once it knows: drawn after its parts when it
   * settles, and everything before it shown meanwhile, so nothing a person
   * can already read or press waits on it */
  later?: Promise<Kids>
}

// A line about a service and a link to its site, where it has them. Only an
// https address is linked, so a site can never be a script.
export let about = (
  f: { site: string; tagline: string; theirs?: boolean },
): ReactNode => {
  let site = /^https:\/\/\S+$/.test(f.site)
    ? h(
      'a',
      { href: f.site, rel: f.theirs ? 'nofollow ugc' : undefined },
      f.site.replace(/^https:\/\//, '').replace(/\/$/, ''),
    )
    : null
  return f.tagline || site
    ? h('span', null, f.tagline, f.tagline && site ? ' ' : '', site)
    : null
}

/** An invitation as its link may tell it to somebody not yet in: what the
 * letter said and no more (invite.ts `door`). */
export type Offer = {
  /** the address it went to */
  email: string
  /** the letter's sealed link, which the press posts back */
  t?: string
  /** the address the browser is signed in as instead, when it is */
  as?: string | null
  /** who sent its latest letter, by name */
  by: string | null
  /** to see, rather than use */
  see: boolean
  space: { slug: string; title: string }
  /** the one app it is to, and whether a visitor may already open it */
  app: { eid: string; slug: string; title: string; open: boolean } | null
}

// What a press answered, said back on the page it drew again.
export let said = (say?: string, no?: boolean): ReactNode =>
  say
    ? no ? h(ErrorNotice, null, say) : h(Notice, { role: 'status' }, say)
    : null
