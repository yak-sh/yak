// The page a review letter's links open. An app or a skill is listed only by
// the platform's owner (M-4522), here or through `gallery_review`, and every
// door writes one decision, with the actor in by and the session in via.
import { type Directory, url } from '@yaks/directory/directory'
import { admin } from '@yaks/identity/admission'
import { browserOf } from '@yaks/identity/browser-cookie'
import { type Host, url as siteUrl } from '@yaks/platform/host'
import { type Drawn, head } from '@yaks/site/shell'
import { CallError } from '@yaks/tools/errors'
import { Button, Form, Notice } from '@yaks/ui/parts'
import { createElement as h } from 'react'
import type { Run } from './gallery-demo.ts'
import { back, join, note } from './gallery-page.ts'
import { submission } from './gallery-review.ts'
import {
  bound,
  PATH,
  REVIEW,
  settled,
  ticket,
  ticketed,
} from './review-ticket.ts'

/** What a host lends the review page. */
export type ReviewHost<E> = {
  drawn: Drawn
  /** who is signed in, on the web */
  person: (req: Request, env: E) => Promise<string | null | undefined>
}

export let reviewPage = <E extends Host & { SESSION_SECRET?: string }>(
  { drawn, person: personOf }: ReviewHost<E>,
): (
  req: Request,
  env: E,
  path: string,
  dir: Directory,
  run: Run<{ env: E; dir: Directory; person: string }>,
) => Promise<Response | null> => {
  // The review page. It draws on GET and acts on POST, for the reason the space
  // delete does (erase.ts): a mail client that fetches every link in a letter
  // before anyone reads it must not be able to list an app by doing its job.
  //
  // The ticket says which submission, which version and which answer; the cookie says who is answering
  // (`staff`). Both are needed: the ticket because the kernel signed what is
  // being decided, the cookie because the letter also lands in the box's graph,
  // where agents read mail.
  let confirm = (at: {
    title: string
    about: string
    url: string
    owner: string
    /** the published version being decided */
    version?: number
    list: boolean
    token: string
    why?: string
    status?: number
    /** what is being listed: an app by default */
    what?: 'app' | 'skill'
  }, env: Host) =>
    drawn(
      head(
        env,
        at.list ? `List ${at.title}?` : `Decline ${at.title}?`,
        'Review a gallery submission.',
        `${siteUrl(env, REVIEW)}`,
        false,
      ),
      join(
        at.list
          ? `List this ${at.what ?? 'app'}?`
          : `Decline this ${at.what ?? 'app'}?`,
        at.why ? h(Notice, { mod: 'negative', role: 'alert' }, at.why) : null,
        note(
          h('b', null, at.title),
          h('br', null),
          at.url,
          h('br', null),
          at.about || '(no description)',
          h('br', null),
          `by ${at.owner}`,
          ...at.version ? [h('br', null), `version ${at.version}`] : [],
        ),
        note(
          at.what == 'skill'
            ? at.list
              ? 'Anyone on yaks.app will be able to install this version.'
              : 'It stays published, and nobody may install it.'
            : at.list
            ? 'This app will appear in the public gallery.'
            : 'The app stays published. Its owner can submit it again.',
        ),
        h(
          Form,
          { method: 'post', action: REVIEW },
          h(Form.Hidden, { name: 't', value: at.token }),
          h(
            Button,
            { mod: 'go', type: 'submit' },
            at.list ? 'List it' : 'Decline it',
          ),
        ),
      ),
      { status: at.status ?? 200 },
    )

  let done = (env: Host, title: string, lead: string, status = 200) =>
    drawn(
      head(env, title, lead, `${siteUrl(env, REVIEW)}`, false),
      join(title, note(lead), back()),
      { status },
    )

  return async (
    req: Request,
    env: E,
    path: string,
    dir: Directory,
    run: Run<{ env: E; dir: Directory; person: string }>,
  ): Promise<Response | null> => {
    if (path != REVIEW) return null
    let asked = new URL(req.url)
    let form = req.method == 'POST'
      ? await req.formData().catch(() => new FormData())
      : new FormData()
    let held = req.method == 'POST'
      ? String(form.get('t') ?? '')
      : asked.searchParams.get('t') ?? ''
    let ok = env.SESSION_SECRET && held
      ? await ticketed(held, env.SESSION_SECRET)
      : null
    if (!ok) {
      return done(
        env,
        'That link is not a gallery review link.',
        'Nothing was changed. Open the link from the letter as it was sent.',
        400,
      )
    }
    // Signed out, which is what an agent is here: sent to sign in and handed back
    // to this very page. Signed in as anybody but the platform's admin: refused.
    let person = await personOf(req, env)
    let who = person ? await admin({ dir, person }) ? person : '' : null
    if (who == null) {
      let back = asked.pathname +
        (req.method == 'POST' ? `?t=${encodeURIComponent(held)}` : asked.search)
      return new Response(null, {
        status: 302,
        headers: { location: `/login?return=${encodeURIComponent(back)}` },
      })
    }
    if (!who) {
      return done(
        env,
        'Only yaks.app can answer this.',
        'A gallery request is answered by the platform, signed in. Nothing ' +
          'was changed.',
        403,
      )
    }
    // The app the ticket names, found among the offers — which is the whole of
    // what may be listed. An app that has been unpublished, deleted or thrown
    // away since the letter went is simply not there any more, and the answer
    // says so rather than stamping a row nothing points at.
    let look = async () => {
      let at = await dir.offer(ok.app)
      // Or a skill (shared-skill.ts): the same door, the same two answers.
      let skill = at ? null : await dir.skillOffered({ eid: ok.app })
      return at || skill ? { at, skill, shared: at?.app ?? skill!.skill } : null
    }
    let found = await look()
    if (!found) {
      return done(
        env,
        'The app is no longer available.',
        'The app was unpublished, deleted, or moved to the trash, so there is ' +
          'nothing to list. Nothing was changed.',
        409,
      )
    }
    let { at, skill, shared } = found
    let space = at?.space ?? skill!.space
    let owner = space.title || space.slug
    let title = at?.app.title ?? skill!.skill.title
    let over = settled(shared, title)
    if (over) return done(env, over.title, over.lead, 409)
    let now = submission(shared)!
    let binding = bound(ok, now, shared.published?.at)
    if (binding == 'superseded') {
      return done(
        env,
        `This link was for an earlier request for ${title}.`,
        'That request was answered or withdrawn, and a newer one has its own ' +
          'letter. Nothing was changed.',
        409,
      )
    }
    let what = at ? 'app' as const : 'skill' as const
    // What is drawn is what a press decides: the confirmation carries a ticket
    // signed for the submission and version on this page.
    let said = {
      title,
      about: at ? at.app.published!.about : skill!.skill.published.about,
      url: at
        ? url(at.space, at.app, env)
        : `the skill ${skill!.skill.published.name}, from ${space.slug}`,
      owner,
      version: now.version,
      list: ok.list,
      token: await ticket(shared, ok.list, env.SESSION_SECRET!),
      what,
      ...binding == 'changed'
        ? {
          why: `The ${what} changed since the letter: this is version ` +
            `${now.version}.`,
        }
        : binding == 'unbound'
        ? {
          why: 'This link does not say which request it was for. This is the ' +
            'request waiting now.',
        }
        : {},
    }
    if (req.method != 'POST') return confirm(said, env)
    if (binding != 'current') {
      return confirm({ ...said, status: 409 }, env)
    }
    let session = await browserOf(req, env.SESSION_SECRET, env)
    try {
      await run({ env, dir, person: who }, 'gallery_review', {
        ...at
          ? { app: `${at.space.slug}/${at.app.slug}` }
          : { skill: skill!.skill.published.name },
        decision: ok.list ? 'approve' : 'decline',
        submission: now,
        by: who,
        ...(session?.via ? { via: session.via } : {}),
      })
    } catch (e) {
      // Answered, withdrawn or changed between this page and the press: what
      // stands now, and nothing written.
      if (!(e instanceof CallError) || e.code != 'conflict') throw e
      let again = await look()
      let later = again && settled(again.shared, title)
      return done(
        env,
        later?.title ?? `${title} changed while you were deciding.`,
        later?.lead ?? 'Nothing was changed. Open the link again to see it.',
        409,
      )
    }
    if (ok.list) {
      return done(
        env,
        at ? `${title} is in the gallery.` : `${title} is listed.`,
        at
          ? `You can find it at ${siteUrl(env, PATH)}.`
          : `Anyone may install it as ${skill!.skill.published.name}.`,
      )
    }
    return done(
      env,
      `${title} was not listed.`,
      at
        ? 'The app stays published. Its owner can submit it again.'
        : 'It stays published, and nobody may install it.',
    )
  }
}
