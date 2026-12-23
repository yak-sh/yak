// The Workers for Platforms dispatch binding implements the host's app runner.
import type { AppRunner } from '@yaks/host/app-runner'
import type { Bound } from './fetch.ts'

/** The namespace binding passes the caller to the outbound Worker. */
export type Dispatch<Caller> = {
  get(
    name: string,
    args: Record<string, unknown>,
    options: {
      outbound: { CALLER: Caller }
      limits?: { cpuMs: number; subRequests: number }
    },
  ): Bound
}

export let appRunner = <Caller>(
  dispatch: Dispatch<Caller>,
): AppRunner<Caller> => ({
  script: (name, { caller, cpuMs, subRequests }) =>
    dispatch.get(name, {}, {
      outbound: { CALLER: caller },
      limits: { cpuMs, subRequests },
    }),
})

/** Missing scripts and namespaces unavailable under local development. */
export let nowhere = (error: unknown): boolean =>
  error instanceof Error &&
  (error.message.startsWith('Worker not found') ||
    error.message.includes('needs to be run remotely'))
