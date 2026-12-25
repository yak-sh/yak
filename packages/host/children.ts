// The loan a meta-stack reaches its child stacks through. A plugin that
// supplies the machine lends it: a Durable Object per child on Cloudflare, a
// process per child on Linux or a Mac. What asks for a child names its kind
// (one of the config's `stacks`) and its name, and never learns where it runs.

/** A door onto one child stack: it takes a request and gives the child's
 * answer, starting the child where it is not running. A door may be kept: it
 * finds its child again at each request. */
export type ChildDoor = {
  fetch(
    request: Request,
    init?: Pick<RequestInit, 'signal'>,
  ): Promise<Response>
  /** End the child where it is running, so its next request starts it on the
   * config and code of now. Absent where the machine decides that itself. */
  stop?(): Promise<void>
}

/** The child stacks a machine runs, by kind and name. */
export type Children = {
  child(kind: string, name: string): ChildDoor
}
