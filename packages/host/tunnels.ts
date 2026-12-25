// What a host says of a tunnel to a machine, and of who asks the machine at
// its end (@yaks/tunnel).

/** A tunnel as its host records it on the entity it reaches a machine from
 * (the `tunnel` component): its id, the VPC Service its gateway is bound to,
 * and whether it was made elsewhere and only recorded here. */
export type Tunnel = { id: string; service: string; adopted: boolean }

/** Who is asking a machine, as the platform tells it (`CALLER`): an `app`'s
 * own worker; the owner's `operator`, in a conversation or a run of its own;
 * or the owner's own `connector`, the assistant they signed in to the
 * platform from. A machine's config opens paths, tools and a persona to each
 * by this word. */
export type Caller = 'app' | 'operator' | 'connector'

/** Who asks a machine for its owner: their connector unless it says their
 * Operator, which also names its space and the conversation it asks in
 * (`via`), where there is one. A request that carries the owner's own words
 * as they gave them, and nobody's reading of them, is their `own` act: the
 * machine is told who they are (`BY`), and writes it as theirs. Only the host
 * says so, of words it read itself. */
export type Calling =
  & { via?: () => Promise<string | undefined> | string | undefined }
  & { own?: boolean }
  & ({ caller: 'connector' } | { caller: 'operator'; space: string })
