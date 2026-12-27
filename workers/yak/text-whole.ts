// The page of a text that went cut to fit (@yaks/operator/operator-whole), over
// this Worker's directory, stores and pages.
import { wholeDoor as door } from '@yaks/operator/operator-whole'
import type { Clock } from '@yaks/fp'
import { spaceGraph } from './build-door.ts'
import { directoryOf } from './directory.ts'
import type { Env } from './env.ts'
import { home } from '@yaks/dashboard/page-presentation'
import { nothingHere } from '@yaks/site/status-pages'
import { page } from '@yaks/site/document'

export let wholeDoor = (
  req: Request,
  env: Env,
  at: { space: string; eid: string },
  clock?: Clock,
) =>
  door(
    {
      space: (slug) => directoryOf(env.STORE).answering(slug),
      graph: (space) => spaceGraph(env, space),
      page: (said, words) => page(env, said, words ?? home(env)),
      nothingHere: () => nothingHere(env),
    },
    req,
    at,
    clock,
  )
