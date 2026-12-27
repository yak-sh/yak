/**
 * What the forms of a space's dashboard pages do.
 *
 * @module
 */
import { logoPosted } from '@yaks/blob/space-logo'
import { sentence } from '@yaks/dashboard/page-parts'
import { peopleAct, peopleFields, peopleWrite } from '@yaks/member/people-rows'
import { vouched } from '@yaks/platform/caller'
import type { Said } from '@yaks/platform/cookie'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space } from '@yaks/platform/directory-types'
import { redirect } from '@yaks/serving/api-answers'
import { nothingHere } from '@yaks/site/status-pages'
import { CallError } from '@yaks/tools/errors'
import type { Clock } from '@yaks/workerd/timing'
import { answered, refusal, scripted } from './manage-answers.ts'
import type {
  DeskView,
  ManageEnv,
  ManageHost,
  SpaceDesk,
} from './manage-host.ts'
import type { Owner } from './manage-reads.ts'

/** Does what a form of a space's page asks, and answers the page. */
export type SpaceSaves<E> = (
  req: Request,
  env: E,
  dir: Directory,
  space: Space,
  who: Owner,
  view: DeskView,
  c: Clock,
) => Promise<Response>

/** A space's forms, over what a host lends. */
export let spaceSaves = <E extends ManageEnv>(
  host: ManageHost<E>,
  desk: SpaceDesk<E>,
): SpaceSaves<E> => {
  // A space's forms return to the page that submitted them. Every space's page
  // shares the cookie's site, so ownership alone is
  // insufficient: a page at another address never gets here (@yaks/platform/routes
  // `guarded`).
  let saved = async (
    req: Request,
    env: E,
    dir: Directory,
    space: Space,
    who: Owner,
    view: DeskView,
    c: Clock,
  ): Promise<Response> => {
    let refused = (view: DeskView, said: Said) =>
      refusal(req, said, () => desk(req, env, dir, space, who, view, { said }))
    // The Logo form streams its picture to its own address (`logoUpload`):
    // Settings' Save posts a multipart form here too, and is read whole below.
    if (view == 'settings' && new URL(req.url).searchParams.has('logo')) {
      let no = await logoPosted(
        req,
        (input) => host.logoed(env, dir, space, input, vouched(who)),
      ).catch((e) => {
        if (e instanceof CallError) return e.message
        throw e
      })
      return no
        ? refused('settings', { say: no, no: true })
        : answered(req, env, { say: 'Saved.' })
    }
    let form = await req.formData().catch(() => new FormData())
    if (view == 'apps' && (form.has('renameApp') || form.has('chatApp'))) {
      let chat = form.has('chatApp')
      let eid = String(form.get(chat ? 'chatApp' : 'renameApp') ?? '')
      let title = String(form.get('title') ?? '').trim()
      let { app } = await dir.target(space.eid, who.person, eid)
      if (!app) {
        return refused('apps', {
          say: `The requested app is no longer in ${
            space.title || space.slug
          }.`,
          no: true,
        })
      }
      try {
        await host.pageTool(env, dir, who.person)('app_set', {
          space: space.slug,
          app: app.eid,
          ...chat ? { chat: String(form.get('chat') ?? '') } : { title },
        })
        let name = app.title || app.slug
        return answered(req, env, {
          say: chat
            ? `Saved Operator chat settings for ${name}.`
            : `${name} is now called ${title}.`,
        })
      } catch (error) {
        if (!(error instanceof CallError)) throw error
        return refused('apps', { say: error.message, no: true })
      }
    }
    if (view == 'apps' && (form.has('trashApp') || form.has('restoreApp'))) {
      let trash = form.has('trashApp')
      let eid = String(form.get(trash ? 'trashApp' : 'restoreApp') ?? '')
      let { app } = await dir.target(space.eid, who.person, eid)
      if (!app) {
        return refused('apps', {
          say: `The requested app is no longer in ${
            space.title || space.slug
          }.`,
          no: true,
        })
      }
      let name = app.title || app.slug
      let call = host.pageTool(env, dir, who.person)
      try {
        await call(trash ? 'app_delete' : 'app_restore', {
          space: space.slug,
          app: app.eid,
        })
        if (trash) {
          return answered(req, env, {
            say: `${name} moved to trash.`,
            undoTrash: { space: space.eid, app: app.eid },
          })
        }
        let { app: restored } = await dir.target(space.eid, who.person, app.eid)
        return answered(req, env, {
          say: restored
            ? `${name} restored at /${restored.slug}/.`
            : `${name} restored.`,
        })
      } catch (error) {
        if (!(error instanceof CallError)) throw error
        return refused('apps', { say: error.message, no: true })
      }
    }
    if (view == 'people') {
      let act = peopleAct(form)
      if (!act) return refused('people', { say: 'Choose an action.', no: true })
      let fields = peopleFields(
        act,
        (name) =>
          name == 'roles'
            ? form.getAll(name).join(',')
            : String(form.get(name) ?? '').trim(),
      )
      // Keep both fields if the person typed an address before choosing a friend.
      let draft = act == 'memberAdd'
        ? { ...fields, email: String(form.get('invite') ?? '') }
        : undefined
      try {
        let [done] = await host.peopleApply(
          [peopleWrite(act, space.eid, fields)],
          env,
          dir,
          who,
        )
        return answered(req, env, { say: (done[act] as { said: string }).said })
      } catch (error) {
        if (!(error instanceof CallError)) throw error
        let said = { say: sentence(error.message), no: true }
        // A refusal that asks the person for something (@yaks/directory/newcomer `unkeptTool`)
        // is said by the card that asks for it, not in the Operator's words.
        return refusal(
          req,
          said,
          () =>
            desk(req, env, dir, space, who, view, {
              ...error.ask ? { peopleAsk: error.ask } : { said },
              peopleInvite: draft,
            }),
        )
      }
    }

    // The connections page's buttons (connections.ts): each is one form with a
    // `do`, answered with the page saying what came of it, or sent on to a
    // service to sign in there.
    if (form.has('do')) {
      let said = await host.connecting(req, env, space, who, form, c)
      return said instanceof Response
        ? said
        : said.no
        ? refused('connections', said)
        : answered(req, env, said)
    }
    if (form.get('billing') == 'domain') {
      let checkout = await host.buyDomain(env, req, space, form)
      if (view != 'domains' || scripted(req)) return checkout
      let out = await checkout.json() as {
        url: string
        error: { message: string }
      }
      return checkout.ok ? redirect(out.url, 303) : refused('domains', {
        say: sentence(out.error.message),
        no: true,
      })
    }
    if (view == 'domains' && form.has('renew_domain')) {
      let paid = await host.renewDomain(env, req, space, form)
      let out = await paid.json() as {
        url: string
        error: { message: string }
      }
      return paid.ok ? redirect(out.url, 303) : refused('domains', {
        say: out.error.message,
        no: true,
      })
    }
    return nothingHere(env)
  }

  return saved
}
