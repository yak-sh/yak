/** The host's transport for an installed app worker. The platform prepares
 * the request and chooses its caller; the host runs the named release. */
export type AppRunner<Caller = unknown> = {
  script(name: string, options: AppRun<Caller>): {
    fetch(request: Request, init?: RequestInit): Promise<Response>
  }
}

/** Authority and limits for one invocation. */
export type AppRun<Caller> = {
  caller: Caller
  cpuMs: number
  subRequests: number
}
