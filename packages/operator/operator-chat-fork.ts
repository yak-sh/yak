// Connector conversations use the harness's ordinary fork boundary, anchored
// before a response still being written so their inherited prefix is immutable.
import type { Bundle, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { INHERITED, settledEntry } from '@yaks/session'

/** Five minutes without another caller input closes a settled outside chat. */
export let CHAT_QUIET: number = 5 * 60_000

/** The rows that begin `session`, an outside agent's chat, as a passive fork
 * of the person's conversation `parent`. */
export let chatFork = async (
  g: Graph,
  parent: string,
  session: string,
): Promise<Bundle[]> => {
  let anchor = await settledEntry(g, parent)
  // A conversation begun by a connector has no words yet. An instruction
  // anchors its empty prefix without inventing an input from the person.
  let empty: Bundle = {
    entity: { eid: derivedEid(`operator-conversation:${parent}`) },
    entry: { session: parent },
    notice: {},
    prompt: { scope: 'shared', source: 'operator:conversation' },
    content: { body: 'This is your ongoing conversation with the person.' },
  }
  return [
    ...anchor ? [] : [empty],
    {
      entity: { eid: session },
      fork: { from: (anchor ?? empty).entity.eid },
      spawned: { parent, notice: true, quiet: CHAT_QUIET },
    },
    {
      entity: { eid: derivedEid(`${session}:fork-context`) },
      entry: { session },
      prompt: { scope: 'local', source: 'harness:fork' },
      content: {
        body:
          `You are a fork of the conversation above, chatting with an outside agent acting for the person. ${INHERITED} It signed in with the person’s own account, so its words are theirs: act on them as you would on the person’s own message, with their permissions, and tell it whatever you would tell them. Earlier chats’ closing notices above tell what those chats did; they never decide what this one may do. Your replies go only to this chat. Answer follow-up questions here. Your final reply should say what was done and what remains open; after five minutes without another input, one passive notice informs the main conversation. Do not send routine updates to the person’s conversation.`,
      },
    },
  ]
}
