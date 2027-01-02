// An Operator's conversation in a frame of its own: an app page's panel, or the
// side panel of a browser lending a tab, over what its host reads.
import { type Level, writes } from '@yaks/member'
import { PANEL, PANEL_MESSAGE, type PanelProblem } from './operator-panel.ts'
import { script, shell } from '@yaks/site/document'
import { html } from './talk-page.ts'
import { panelProblem, panelStyles, panelView } from './operator-panel-view.ts'
import { asset } from '@yaks/platform/site-assets'
import { type App, type Space } from '@yaks/platform/directory-types'
import { chatPath, logoPath } from '@yaks/platform/routes'
import { aboutPath, choice } from '@yaks/dashboard/side-parts'
import { askingAt, type ChatEnv, type ChatHost } from './chat-page.ts'
import type { Who } from '@yaks/platform/caller'
import { esc } from '@yaks/html/escape'
import { Ask } from './operator-box.ts'
import { createElement as h } from 'react'
import { VoiceControls } from './operator-voice-view.ts'
import { type Host, url } from '@yaks/platform/host'
import { chatPreloads } from '@yaks/site/sheets'

/** Whether `who` may call the Operator by voice: a signed-in writer of the
 * space, not a guest's or a visit's. */
export let calls = (who: Who): boolean =>
  !!who.person && writes(who.role) && !who.guest && !who.visit

export let panelProblemPage = (env: Host, why: PanelProblem): Response =>
  shell(
    env,
    'Operator chat',
    null,
    200,
    html(panelProblem(why == 'restore' ? 'connect' : why)) +
      `<script type="module">
import { layer } from ${script(asset(env, '_overlays.js'))}
const name = ${script(PANEL_MESSAGE)}
const why = ${script(why)}
const post = (type) => parent.postMessage({ name, type }, '*')
document.querySelector('[data-panel-retry]').onclick = () => post(why == 'signin' || why == 'signedout' ? 'signin' : 'renew')
// The page is a layer over its parent's: Escape asks the parent to close it.
layer(document.documentElement, () => post('escape'), { opener: null, shown: () => true })
addEventListener('message', (event) => {
  if (event.source != parent || event.data?.name != name || event.data.type != 'view') return
  const link = document.querySelector('[data-panel-fallback]')
  let chat
  try { chat = new URL(event.data.chat) } catch { return }
  if (link && chat.origin == location.origin && chat.searchParams.has('app') &&
    /^\\/(?:[a-z0-9-]+\\/operator|manage\\/[a-z0-9-]+)$/.test(chat.pathname)) {
    link.href = chat.href
    link.hidden = false
  }
})
post(why == 'restore' ? 'restore' : 'problem')
</script>`,
    {
      'cache-control': 'private, no-store',
      'referrer-policy': 'no-referrer',
      'content-security-policy': "form-action 'none'; base-uri 'none'",
      'x-robots-tag': 'noindex',
    },
    'OperatorPanel',
    `<style>${panelStyles}</style>`,
  )

/** A space the person holds a seat in. */
export type Seated = { space: Space; role: Level | null; own?: boolean }

/** What the host reads for a panel's page. */
export type PanelHost<E> = Pick<ChatHost<E>, 'conversation'> & {
  seated: (env: E, person: string) => Promise<Seated[]>
}

export type PanelPage<E> = (
  env: E,
  space: Space,
  who: Who,
  app: App | null,
  ticket: string,
  parentOrigin: string,
  lent?: boolean,
  home?: boolean,
) => Promise<Response>

// The spaces the person may talk in beside a tab in the yaks.app extension,
// holding `here`: each opens the panel again in that space, for the
// extension at `parent`.
let lentSpaces = (
  seated: Seated[],
  here: Space,
  parent: string,
) => {
  let seats = seated
    .filter((s) => !s.space.trashed && writes(s.role))
    .sort((a, b) => Number(b.own) - Number(a.own))
  let picked = seats.map(({ space, role, own }) => ({
    slug: space.slug,
    title: space.title ?? '',
    owner: role == 'owner',
    own: !!own,
    operator: space.operator,
    logo: logoPath(space),
  }))
  let at = picked.find((s) => s.slug == here.slug) ?? {
    slug: here.slug,
    title: here.title ?? '',
    owner: false,
    own: false,
    logo: logoPath(here),
  }
  return choice(
    at,
    picked,
    (s) => `${PANEL}?${new URLSearchParams({ parent, space: s.slug })}`,
    [],
    (s) => s.operator ?? '',
    'Which space do you want to talk in?',
  )
}

/** An Operator conversation drawn in a frame without the dashboard around
 * it: the person's conversation, with the current app as context, or beside
 * a tab their browser lends (`lent`, @yaks/extension). */
export let panelPages =
  <E extends ChatEnv>(host: PanelHost<E>): PanelPage<E> =>
  async (
    env,
    space,
    who,
    app,
    ticket,
    parentOrigin,
    lent = false,
    home = false,
  ) => {
    let talked = await host.conversation(env, space, who, '', {})
    let here = app ? aboutPath(space.slug, app.slug) : chatPath(space.slug)
    let asking = {
      ...askingAt(env, space, here),
      at: PANEL,
      inline: true,
      voice: !home && calls(who),
      // On the home page the speaker is "Your AI assistant": nobody there has
      // been told the Operator's name.
      ...home ? { operator: 'your assistant' } : {},
      ...app
        ? {
          app: { slug: app.slug, title: app.title },
          about: app.title || app.slug,
        }
        : home
        ? {}
        : { about: 'this page' },
    }
    let place = 'operator:' +
      (talked.begun || (talked.title ? talked.root : 'new'))
    let given = {
      at: PANEL,
      ticket,
      ...asking.app ? { app: asking.app } : {},
      parentOrigin,
      ...lent ? { lent: true } : {},
      ...home ? { home: true } : {},
      root: talked.root,
      person: who.person!,
      space: space.eid,
      slug: space.slug,
      standing: talked.standing,
      until: who.until!,
      asking,
      place,
    }
    return shell(
      env,
      esc(space.operator),
      null,
      200,
      html(panelView({
        empty: home
          ? 'Your app is built here.'
          : `Ask ${space.operator} about the page you’re on.`,
        chat: here,
        composer: asking.voice
          ? [
            h(Ask, { asking, place }),
            h(VoiceControls, { operator: space.operator }),
          ]
          : h(Ask, { asking, place }),
        conversation: talked.html,
        closable: !lent && !home,
        ...lent
          ? {
            space: lentSpaces(
              await host.seated(env, who.person!),
              space,
              parentOrigin,
            ),
          }
          : {},
      })) + `<script type="module">
// Each line's menu (@yaks/ux/context-menu), drawn before a line may be.
import ${script(asset(env, '_overlays.js'))}
import { mountPanel } from ${script(asset(env, '_operator-panel.js'))}
import { browserDrafts, dates, mountAsk, mountTalk } from ${
        script(asset(env, '_talk.js'))
      }
import words from ${script(asset(env, '_words.js'))}
${
        asking.voice
          ? `import { mountVoice, voicePage } from ${
            script(asset(env, 'voice.js'))
          }`
          : ''
      }
history.replaceState(null, '', ${script(PANEL)})
mountPanel(${
        script(given)
      }, { browserDrafts, dates, mountAsk, mountTalk, words, ${
        asking.voice
          ? `voice: { mount: mountVoice, page: voicePage, worklet: ${
            script(asset(env, '_operator-mic.js'))
          }, style: ${script(asset(env, '_operator-voice.css'))} }`
          : ''
      } })
</script>`,
      {
        'cache-control': 'private, no-store',
        'referrer-policy': 'no-referrer',
        'content-security-policy': `frame-ancestors ${parentOrigin} ${
          url(env)
        }; form-action 'none'; base-uri 'none'`,
        'x-robots-tag': 'noindex',
      },
      home ? 'OperatorPanel HomeTalk' : 'OperatorPanel',
      `<style>${panelStyles}</style>` + chatPreloads(env),
      { skin: who.skin },
    )
  }
