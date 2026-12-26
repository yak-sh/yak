// The pages of a TV paired by a code, and of the phone that pairs it.
import { createElement as h } from 'react'
import { raw } from '@yaks/html'
import { held, labeled, send } from '@yaks/dashboard/page-parts'
import { home, run } from '@yaks/dashboard/page-presentation'
import { qr } from '@yaks/dashboard/qr'
import { apex, type Host, url } from '@yaks/platform/host'
import { page } from '@yaks/site/document'
import {
  Button,
  Card,
  Empty,
  Field,
  Form,
  Notice,
  Rows,
  Surface,
  Time,
} from '@yaks/ui/parts'

// A TV paired with a person (./screen-door.ts, T-136193). The TV's own two pages
// are a screen across a room, so they say one thing each, large: the code
// and where to type it, or the draft. Each asks `/tv/now` again (RFC 8628's
// polling) and moves when the answer does; a draft's own page hears each
// write as it lands, so the TV asks only which draft to show.

// What a TV page's script does: keep the screen awake, ask again every
// `data-ask` ms, and move when the answer moves. Constant code: what it
// reads comes from its page's data attributes.
// How long a TV says what just changed.
let SAID = 8000

let TV = `(() => {
  let page = document.querySelector('[data-tv]')
  let ask = Number(page.dataset.ask)
  let awake = () => navigator.wakeLock?.request('screen').catch(() => {})
  awake()
  document.addEventListener('visibilitychange', awake)
  // Why it reloads, for the reloaded page's telemetry
  // (@yaks/tracker/interaction-browser \`reloaded\`).
  let reload = () => {
    try { sessionStorage.setItem('yak-reload', 'tv') } catch {}
    location.reload()
  }
  if (page.dataset.until) setTimeout(reload, Number(page.dataset.until))
  let look = async () => {
    let now = await fetch('/tv/now', { cache: 'no-store' }).then((r) => r.json()).catch(() => null)
    let frame = page.querySelector('iframe')
    let url = now?.paired ? now.showing?.url ?? '' : null
    if (now && (url == null) != !!page.dataset.code) return reload()
    if (now && url != null && url != (frame?.getAttribute('src') ?? '')) return reload()
    setTimeout(look, ask)
  }
  setTimeout(look, ask)
  // Each write the framed draft takes, said over it for a few seconds: the
  // TV's half of what the phone says aloud.
  let line = page.querySelector('.Tv_Said')
  let named = (paths) => paths.length > 3 ? paths.length + ' files'
    : paths.length > 1 ? paths.slice(0, -1).join(', ') + ' and ' + paths.at(-1)
    : paths[0]
  let said = (files) => {
    let wrote = files.filter((f) => f.sha).map((f) => f.path)
    let gone = files.filter((f) => !f.sha).map((f) => f.path)
    return [
      wrote.length ? 'Wrote ' + named(wrote) : '',
      gone.length ? 'Removed ' + named(gone) : '',
    ].filter(Boolean).join('. ') || 'Released ' + page.dataset.title
  }
  let quiet
  addEventListener('message', (e) => {
    let frame = page.querySelector('iframe')
    let news = e.data?.['yak-draft']
    if (!line || !frame || e.source != frame.contentWindow || !Array.isArray(news?.files)) return
    line.textContent = said(news.files)
    clearTimeout(quiet)
    quiet = setTimeout(() => line.textContent = '', ${SAID})
  })
})()`

let pairAt = (env: Host) => url(env, '/tv/pair')

/** The TV before it is paired: its code and where to type it. The QR opens
 * a blank form: a shared link must not supply another screen's code. */
export let screenCode = (
  code: string,
  left: number,
  env: Host = {},
): Response => {
  let at = pairAt(env)
  return page(
    env,
    { title: 'Show your drafts on this screen', layout: 'Tv' },
    h(
      'section',
      {
        className: 'Tv_Pair',
        'data-tv': '',
        'data-code': code,
        'data-ask': 5000,
        'data-until': Math.max(left, 0),
      },
      h('h1', null, 'Show your drafts on this screen'),
      h(
        'p',
        null,
        'On your phone, go to ',
        h('strong', null, `${apex(env)}/tv/pair`),
        ' and enter this code:',
      ),
      h('p', { className: 'Tv_Code', 'aria-label': 'Your code' }, code),
      h(
        'a',
        { className: 'Tv_Qr', href: at },
        raw(qr(at, 'Scan to pair this screen')),
      ),
      h(
        'p',
        { className: 'Note' },
        'The paired display shows drafts and has read-only access.',
      ),
    ),
    run(TV),
  )
}

/** A paired TV: the draft the person last wrote, filling the screen, with
 * a line over it saying each change as it lands, or a line saying nothing is
 * being built. */
export let watching = (
  shows: { app: string; title: string; url: string } | null,
  env: Host = {},
): Response =>
  page(
    env,
    { title: shows ? shows.title : 'Your screen', layout: 'Tv' },
    h(
      'section',
      {
        className: 'Tv_Watch',
        'data-tv': '',
        'data-ask': 15000,
        'data-title': shows?.title,
      },
      shows
        ? [
          h('iframe', {
            className: 'Tv_Frame',
            src: shows.url,
            title: shows.title,
          }),
          h(Notice, {
            as: Surface.Raised,
            className: 'Tv_Said',
            role: 'status',
          }),
        ]
        : h(
          Empty,
          null,
          'No draft is being built. The paired screen will show your agent’s next draft.',
        ),
    ),
    run(TV),
  )

/** The phone's side: a box for the code the TV shows, then every screen
 * paired with this person, each with its Unpair button. */
export let pairing = (
  at: {
    code?: string
    why?: string
    done?: 'paired' | 'unpaired' | null
    screens: { eid: string; paired: string; at: string | null }[]
  },
  status = 200,
  env: Host = {},
): Response =>
  page(
    env,
    {
      title: 'Pair a screen',
      lead:
        'Enter the code shown on the TV in front of you, never a code someone sent you. That screen will be able to read your drafts.',
      status,
    },
    at.why || at.done
      ? h(
        Notice,
        { role: 'status', mod: at.why ? 'negative' : undefined },
        at.why ??
          (at.done == 'paired'
            ? 'Paired. Your screen shows your newest draft in a few seconds; if it still shows a code, check the code and enter it again.'
            : 'Unpaired. That screen shows nothing of yours now.'),
      )
      : null,
    h(
      Form,
      { method: 'post', action: '/tv/pair' },
      labeled(
        'tv-code',
        'Code',
        h(Field, {
          id: 'tv-code',
          className: 'Code',
          name: 'code',
          value: at.code ?? '',
          required: true,
          autofocus: !at.code,
          autocomplete: 'off',
          autocapitalize: 'characters',
          spellcheck: false,
          placeholder: 'BCDF-GHJK',
        }),
      ),
      send('Pair this screen'),
    ),
    h(
      Card,
      { title: 'Your screens' },
      h(
        Rows,
        { as: 'ul' },
        at.screens.map((s) =>
          h(
            Rows.Item,
            { as: 'li' },
            h(
              Rows.Main,
              null,
              h(Rows.Name, null, 'Screen'),
              h(
                Rows.Meta,
                null,
                s.at
                  ? ['Paired ', h(Time, { at: s.paired })]
                  : 'Waiting for the paired screen to show the draft',
              ),
            ),
            h(
              Rows.Actions,
              null,
              h(
                Form,
                {
                  className: 'Rows_Form',
                  method: 'post',
                  action: '/tv/unpair',
                },
                held('screen', s.eid),
                h(Button, { type: 'submit' }, 'Unpair'),
              ),
            ),
          )
        ),
      ),
    ),
    home(env),
  )
