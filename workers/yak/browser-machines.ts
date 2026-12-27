// The browser machines registered in a space's store, lent to
// @yaks/browser/space-machines.
import { browserMachine as pick } from '@yaks/browser/space-machines'
import type { RegisteredMachine } from '@yaks/spawn/machines'
import { spaceGraph } from './build-door.ts'
import type { Env } from './env.ts'

export let spaceMachines = async (
  env: Env,
  space: string,
): Promise<RegisteredMachine[]> => {
  let { registeredMachines } = await import('@yaks/spawn/machines')
  return await registeredMachines(spaceGraph(env, space))
}

export let browserMachine = pick<Env>(spaceMachines)
