// Each fixer session has one outcome record per bug, including across replays.
import { derivedEid } from '@yaks/graph/identity'

export let attemptEid = (bug: string, session: string): string =>
  derivedEid(`fix-attempt|${bug}|${session}`)
