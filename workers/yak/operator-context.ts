// The tool context shared by Operator turns and calls resumed by Outlast.
import { gitLoan } from '@yaks/directory/directory-git'
import { lentStore } from '@yaks/platform/hosted-children'
import type { Held } from './build-door.ts'
import { type Directory, directory, fetch } from './directory.ts'
import type { Reach, Role, Space } from '@yaks/platform/directory-types'
import { copyOf } from '@yaks/directory/directory-copy'
import { bound, type Env } from './env.ts'
import { narrowed } from '@yaks/identity/grants'
import { reachOf } from '@yaks/operator/operator-beyond'
import {
  recording,
  toolCalled,
  toolStaged,
} from '@yaks/operator/operator-measure'
import type { Caller } from '@yaks/identity/session'
import type { Ctx } from './tool.ts'
import { foresee } from './unseen.ts'

// The directory an Operator reads through: the Worker's binding onto it.
export let operatorDirectory = (env: Env) => () =>
  directory(bound(env.DIRECTORY, fetch, env), {
    git: gitLoan(lentStore(env)),
    copy: copyOf(env),
    time: env.CLOCK,
  })

export type OperatorCtx = Ctx & {
  role: Role | null
  pa: boolean
  beyond: Reach[]
}

export let localReach = (reach: ReturnType<typeof reachOf>) =>
  reach.then(({ role }) => ({ role, pa: false, beyond: [] }))

// Each space has its own Operator, working on that space and the spaces that
// let it in (operator-beyond.ts), the PA's among them. Its context comes in
// two parts: `here` reads what needs only its person and its space's eid at
// once, its directory waiting for the reach only to look past the space
// (@yaks/identity/grants `narrowed`), and `ctx` is the whole context, with the
// person's role and the spaces beyond, once the space and the reach are read.
export let openOperatorContext = (
  env: Env,
  held: Pick<Held, 'person' | 'administrative' | 'withholds'>,
  eid: string,
  space: Space | Promise<Space>,
  open: () => Directory,
  reach: ReturnType<typeof reachOf>,
  instrument?: string,
  local = false,
) => {
  let reopen = (fresh = false) => {
    let dir = open()
    let current = fresh && !local
      ? reachOf(dir, { eid }, held.person, held.administrative)
      : reach
    return narrowed(
      dir,
      undefined,
      eid,
      held.administrative,
      local ? [] : current.then((r) => r.beyond),
    )
  }
  // The Operator is an agent working for its person (M-31958), never their
  // own hand: a draft it opens carries its session, so it is that session's
  // own and says who wrote it, not the person's draft every caller without
  // a session shares (written.ts `ownBy`).
  let who: Caller = {
    person: held.person,
    via: 'session',
    actor: eid,
    agent: 'operator',
    ...held.withholds ? { withholds: held.withholds } : {},
    ...instrument ? { instrument } : {},
  }
  // The space it works in narrows its directory, not the person's own MCP
  // servers: those it reaches by its roster's rule (`operatorRoster`), and a
  // machine's only from the space whose tunnel reaches it.
  let here: Ctx = {
    env,
    dir: reopen(),
    reopen,
    person: held.person,
    who,
    operatorScope: { space: eid, administrative: held.administrative, local },
    remote: true,
    // A write's answer ends with what is unseen in its space (agent.ts
    // `answered`), and each step counts its reads (hops.ts), so that reading
    // begins beside the write rather than after it: app_new's answer waited
    // most of a second on the space's tracker once the starter had landed.
    ahead: (space, who) => foresee(env, space, who),
    ...recording(env) ? { staged: toolStaged, called: toolCalled } : {},
  }
  let ctx = Promise.all([space, reach]).then((
    [space, { role, pa, beyond }],
  ): OperatorCtx => ({
    ...here,
    role,
    pa,
    beyond,
    who: {
      ...who,
      ...pa || beyond.length ? {} : { space: space.slug, spaceEid: space.eid },
    },
  }))
  return { here, ctx }
}

export let operatorContext = (
  env: Env,
  held: Pick<Held, 'person' | 'administrative'>,
  space: Space,
  open: () => Directory = operatorDirectory(env),
  reach: ReturnType<typeof reachOf> = reachOf(
    open(),
    space,
    held.person,
    held.administrative,
  ),
  local = false,
): Promise<OperatorCtx> =>
  openOperatorContext(
    env,
    held,
    space.eid,
    space,
    open,
    local ? localReach(reach) : reach,
    undefined,
    local,
  ).ctx
