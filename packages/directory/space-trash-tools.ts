import type { Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { saying } from '@yaks/tools/value'
import type { SpaceReach } from './space-mutations-tools.ts'
import { flag, refuse } from '@yaks/tools/arguments'
import { slug } from '@yaks/connector/address-arguments'
import {
  doomed,
  door,
  keeping,
  kept as inTrash,
  letter,
  naming,
  nobodys,
  refused,
} from './erase.ts'
import { spaceHost } from '@yaks/platform/host'

let discard = async (reach: SpaceReach, args: Comp) => {
  // Naming the space is required here and optional everywhere else: a
  // tool that guesses which space to destroy from context is a tool that
  // one day guesses wrong (`ownSpace`), and it costs the agent one word
  // it already knows.
  let { space, who } = await reach.bin({
    ...args,
    space: slug(args.space, 'space'),
  })
  let no = await refused(
    space,
    reach.host,
    async () => (await reach.payments()).plans,
  )
  if (no) throw refuse('access', no)
  let forever = args.forever != null && flag(args.forever, 'forever')
  // Deleting what is already deleted is done: the answer says so, and
  // how to undo it, so a retry stops here (T-5749).
  if (space.trashed && !forever) {
    return {
      text: `${space.slug} is already in the trash. ` +
        `space_restore(space: '${space.slug}') brings it back whole; ` +
        'only a separate confirmation can erase it from the trash.',
      space,
    }
  }
  let d = await doomed(reach.dir, space, reach.person)
  forever &&= !!space.trashed
  // Nobody's space has no letter to write, so it goes straight to the
  // trash, `forever` or not: only a person's separate confirmation purges.
  if (await nobodys(reach.dir, d)) {
    await reach.trash(space, who)
    // The answer's unseen rider must see the committed trash mark rather
    // than ask a store that the notification just made dormant.
    return {
      text: inTrash(d, reach.host),
      space: (await reach.dir.space(space.slug))!,
    }
  }
  if (!reach.eraseTicket) {
    throw new Error('the platform cannot sign a confirmation link here')
  }
  // Where the letter goes: the address this caller signs in with, which
  // is an owner's — never one the agent named, so nothing an agent says
  // can point this letter at somebody else.
  let to = await reach.dir.emailAt(reach.person)
  if (!to) throw refuse('missing', 'we have no address to write to you at')
  // What the link would do, in the words of the act it carries: `forever`
  // names what is destroyed, the trash names what stops (erase.ts).
  let bullets = (lines: string[]) => lines.map((l) => `  - ${l}`).join('\n')
  let said = bullets(forever ? naming(d, reach.host) : keeping(d, reach.host))
  let link = door(
    space.slug,
    await reach.eraseTicket(space, forever),
    reach.host,
  )
  // A letter that will not be written is not a link to hand over (member_add
  // does that for an invitation, which is not an irreversible act): the
  // web door is said instead, and it still wants their cookie, their
  // ownership and the name typed back. That door trashes whatever was
  // asked for here — the erase rides in the ticket, and the ticket was in
  // the letter that did not arrive — so what it would do is said in the
  // trash's words however this call was made.
  try {
    await reach.mail({ to, ...letter(d, link, forever, reach.host) })
  } catch (e) {
    throw new Error(
      'the confirmation letter could not be sent. They can still put the ' +
        `space in the trash themselves, signed in, at ${
          door(space.slug, undefined, reach.host)
        } — which asks them to type ${space.slug} back. That would stop:\n` +
        bullets(keeping(d, reach.host)),
      { cause: e },
    )
  }
  return {
    text: `nothing is deleted. ${space.slug} is still there, and an ` +
      'assistant cannot delete a space: a letter is on its way to the ' +
      'address they sign in with, carrying a link that does it. It ' +
      'lasts an hour, and opening it asks them once more. Tell them to ' +
      `check their email. What it would ${
        forever ? 'destroy' : 'stop, until they restore it'
      }:\n${said}`,
    space,
  }
}

let restore = async (reach: SpaceReach, args: Comp) => {
  let { space, who } = await reach.bin({
    ...args,
    space: slug(args.space, 'space'),
  })
  if (!space.trashed) {
    throw refuse(
      'conflict',
      `${space.slug} is not in the trash — it is serving at ` +
        `https://${spaceHost(reach.host, space.slug)}/`,
    )
  }
  await reach.restore(space, who)
  return {
    text:
      `${space.slug} is back: https://${
        spaceHost(reach.host, space.slug)
      }/ serves ` +
      'again and its apps are yours again. Everything they saved is ' +
      'where it was.',
    space: (await reach.dir.space(space.slug))!,
  }
}

/** The trash tools declared in space-mutations.vocab.json. */
export let runs = (reach: SpaceReach): Runs => ({
  space_delete: async (call) => {
    let out = await discard(reach, argsOf(call))
    reach.reported(out.space)
    return saying(out.text)
  },
  space_restore: async (call) => {
    let out = await restore(reach, argsOf(call))
    reach.reported(out.space)
    return saying(out.text)
  },
})
