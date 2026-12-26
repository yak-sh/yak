// What a space's owner writes to its People page through the tab's page graph
// (@yaks/member/people-rows), done here as them: an invitation sent, sent
// again or withdrawn, someone's role changed, someone taken off, and another space's Operator let in
// or taken back out. Each is the tool their assistant calls, or what that
// tool does, called as them, so the page and the assistant do each one way.
// The answer is the act with what it came to in `said`; a refusal says why,
// and the page says it under the form.
import type { Bundle } from '@yaks/graph'
import { PEOPLE_ACTS, type PeopleAct } from '@yaks/member/people-rows'
import { CallError } from '@yaks/tools/errors'
import type { Directory } from './directory.ts'
import type { Role } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { again } from './invite.ts'
import { letIn, letOut } from '@yaks/operator/operator-beyond'
import { sentence } from '@yaks/dashboard/page-parts'
import type { Who } from '@yaks/platform/caller'
import { vouched } from '@yaks/platform/caller'
import { ownedBy } from './side.ts'
import { TOOLS } from './tools.ts'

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

/** Do the owner's acts on their People page, in order, and answer each with
 * what it came to. */
export let peopleApply = async (
  bundles: Bundle[],
  env: Env,
  dir: Directory,
  who: Who & { person: string },
): Promise<Bundle[]> => {
  let { person } = who
  let tool = (name: string, args: Record<string, unknown>) =>
    plainly(TOOLS.find((t) => t.name == name)!.run({ env, dir, person }, args))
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
        ...asked.roles != null
          ? { roles: asked.roles.split(',').filter(Boolean) }
          : {},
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
      await tool('member_roles', {
        space: space.slug,
        email: asked.email,
        app: asked.app,
        roles: (asked.roles ?? '').split(',').filter(Boolean),
      })
      said = 'Saved roles.'
    } else if (act == 'memberRoles') {
      // A seat holds one role, changed as their assistant changes it: the
      // space's last owner is kept (directory.ts `changeMember`).
      let [role] = (asked.roles ?? '').split(',').filter(Boolean)
      if (!role) throw new CallError('arguments', 'Choose a role.')
      let out = await tool('member_add', {
        space: space.slug,
        email: asked.email,
        role,
      })
      said = told(out, 'Saved role.')
    } else if (act == 'memberRemove') {
      let out = await tool('member_remove', {
        space: space.slug,
        email: asked.email,
        ...asked.app ? { app: asked.app } : {},
      })
      said = told(out, 'Removed.')
    } else if (act == 'inviteAgain') {
      let no = await again(env, dir, space, who, asked.invite!)
      if (no) throw new CallError('arguments', no.say)
      said = 'Sent again.'
    } else if (act == 'linkRemove') {
      await tool('member_remove', { space: space.slug, invite: asked.invite })
      said = 'Withdrawn.'
    } else if (act == 'operatorAdmit') {
      // Only a space the owner sits in is let in.
      let other = (await dir.seated(person))
        .find((s) => s.space.eid == asked.operator)?.space
      if (!other) throw new CallError('missing', 'You are in no such space.')
      let role = (asked.role ?? 'editor') as Role
      await plainly(letIn(dir, space, other, role, person, headers))
      said = 'Saved.'
    } else {
      await plainly(letOut(dir, space, asked.operator!, headers))
      said = 'Removed.'
    }
    answered.push({ ...b, [act]: { ...asked, said, ...link ? { link } : {} } })
  }
  return answered
}
