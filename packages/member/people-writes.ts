// What a space's owner writes to its People page through the tab's page graph
// (@yaks/member/people-rows), done here as them: an invitation sent, sent
// again or withdrawn, someone's role changed, someone taken off, and another
// space's Operator taken back out. Each is the tool their assistant calls, or what that
// tool does, called as them, so the page and the assistant do each one way.
// The answer is the act with what it came to in `said`; a refusal says why,
// and the page says it under the form.
import { sentence } from '@yaks/dashboard/page-parts'
import type { Bundle } from '@yaks/graph'
import { vouched, type Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space } from '@yaks/platform/directory-types'
import { CallError } from '@yaks/tools/errors'
import { PEOPLE_ACTS, type PeopleAct } from './people-rows.ts'

/** The space `eid` when `person` owns it, out of the trash. */
export let ownedBy = async (
  dir: Pick<Directory, 'seatedIn'>,
  person: string,
  eid: string,
): Promise<Space | undefined> =>
  (await dir.seatedIn(person, [eid], 'owner')).find((s) => !s.space.trashed)
    ?.space

let listed = (all = '') => all.split(',').filter(Boolean)

type Said = Record<string, string | undefined> & { space: string }

// A seat lowered or removed takes out the Operators it let in
// (operator-beyond.ts `leftWith`), which the owner never named: the answer
// says which, in the tool's own words, rather than a bare "Saved."
let told = (out: { text: string; value?: unknown }, done: string) =>
  (out.value as { unreached?: string[] } | undefined)?.unreached?.length
    ? sentence(out.text)
    : done

// A refusal as a sentence, the way the page says one, still asking for what
// it asks (`ask`), which the page asks the person for in its own words.
let plainly = <T>(work: Promise<T>): Promise<T> =>
  work.catch((e) => {
    throw e instanceof CallError
      ? Object.assign(new CallError(e.code, sentence(e.message)), {
        ask: e.ask,
      })
      : e
  })

/** What a host lends an owner's writes to their People page. */
export type PeopleHost<E> = {
  /** runs the tool their assistant calls, as them */
  tool: (
    ctx: { env: E; dir: Directory; person: string },
    name: string,
    args: Record<string, unknown>,
  ) => Promise<{ text: string; value?: unknown }>
  /** sends an invitation's letter again, or says why not */
  again: (
    env: E,
    dir: Directory,
    space: Space,
    who: Who & { person: string },
    invite: string,
  ) => Promise<{ say: string } | null | undefined>
  /** takes another space's Operator back out */
  letOut: (
    dir: Directory,
    space: Space,
    operator: string,
    headers: Record<string, string>,
  ) => Promise<unknown>
}

/** An owner's acts on their People page, done in order. */
export type PeopleApply<E> = (
  bundles: Bundle[],
  env: E,
  dir: Directory,
  who: Who & { person: string },
) => Promise<Bundle[]>

/** An owner's writes to their People page, over what a host lends. */
export let peopleApplyOf = <E>(host: PeopleHost<E>): PeopleApply<E> => {
  /** Do the owner's acts on their People page, in order, and answer each with
   * what it came to. */
  let peopleApply = async (
    bundles: Bundle[],
    env: E,
    dir: Directory,
    who: Who & { person: string },
  ): Promise<Bundle[]> => {
    let { person } = who
    let tool = (name: string, args: Record<string, unknown>) =>
      plainly(host.tool({ env, dir, person }, name, args))
    let answered: Bundle[] = []
    for (let b of bundles) {
      let act = PEOPLE_ACTS.find((a) => a in b) as PeopleAct
      let asked = b[act] as Said
      let space = await ownedBy(dir, person, asked.space)
      if (!space) throw new CallError('access', 'That space is not yours.')
      let headers = vouched({ ...who, role: 'owner' })
      let said: string, link: string | undefined
      if (act == 'memberAdd') {
        let out = await tool('member_add', {
          space: space.slug,
          ...asked.friend
            ? { friend: asked.friend }
            : asked.name || asked.phone
            ? {
              ...asked.name ? { name: asked.name } : {},
              ...asked.phone ? { phone: asked.phone } : {},
            }
            : { email: asked.email },
          ...asked.app ? { app: asked.app } : {},
          ...asked.role ? { role: asked.role } : {},
          ...asked.roles != null ? { roles: listed(asked.roles) } : {},
          ...asked.note ? { note: asked.note } : {},
        })
        let done = out.value as { invited?: boolean; link?: string } | undefined
        if (done?.link) link = done.link
        said = told(
          out,
          done?.link
            ? 'Invite link made.'
            : done?.invited
            ? 'Invitation sent.'
            : 'Saved.',
        )
      } else if (act == 'memberRoles' && asked.app) {
        let roles = listed(asked.roles)
        if (!roles.length) throw new CallError('arguments', 'Choose a role.')
        for (let app of listed(asked.app)) {
          await tool('member_roles', {
            space: space.slug,
            email: asked.email,
            app,
            roles,
          })
        }
        said = 'Saved role.'
      } else if (act == 'memberRoles') {
        // A seat holds one role, changed as their assistant changes it: the
        // space's last owner is kept (directory.ts `changeMember`).
        let [role] = listed(asked.roles)
        if (!role) throw new CallError('arguments', 'Choose a role.')
        let out = await tool('member_add', {
          space: space.slug,
          email: asked.email,
          role,
        })
        said = told(out, 'Saved role.')
      } else if (act == 'memberRemove') {
        said = 'Removed.'
        for (let app of asked.app ? listed(asked.app) : [undefined]) {
          let out = await tool('member_remove', {
            space: space.slug,
            email: asked.email,
            ...app ? { app } : {},
          })
          said = told(out, 'Removed.')
        }
      } else if (act == 'inviteAgain') {
        for (let invite of listed(asked.invite)) {
          let no = await host.again(env, dir, space, who, invite)
          if (no) throw new CallError('arguments', no.say)
        }
        said = 'Sent again.'
      } else if (act == 'linkRemove') {
        await tool('member_remove', { space: space.slug, invite: asked.invite })
        said = 'Withdrawn.'
      } else {
        await plainly(host.letOut(dir, space, asked.operator!, headers))
        said = 'Removed.'
      }
      answered.push({
        ...b,
        [act]: { ...asked, said, ...link ? { link } : {} },
      })
    }
    return answered
  }

  return peopleApply
}
