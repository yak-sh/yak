// The friends dock's page (@yaks/site/friends-pane), over this Worker's
// sessions and directory.
import { friendsPane } from '@yaks/site/friends-pane'
import { directoryAt } from './directory.ts'
import type { Env } from './env.ts'
import { sessionAt } from './session.ts'

export let answerFriendsPane = friendsPane<Env>({
  person: async (req, env) => (await sessionAt(req, env, null))?.person ?? null,
  skin: async (env, person) => (await directoryAt(env).panes(person)).skin,
})
