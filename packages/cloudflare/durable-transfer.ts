// The receiving Worker takes an existing namespace with a legacy migration.
// The original bindings follow it. A second transfer can return it.

export type Namespace = {
  id: string
  class: string
  script: string
}

export type Transfer = { from: string; from_script: string; to: string }

export type Migration = {
  old_tag?: string
  new_tag: string
  steps: { transferred_classes: Transfer[] }[]
}

/** Update policies belong to the owning Worker and its deployment. */
export type Update =
  | { mode: 'immediate' }
  | { mode: 'deferred'; max_delay: number }

export type NamespaceBinding = {
  type: 'durable_object_namespace'
  name: string
  class_name: string
  script_name?: string
}

/** Project existing bindings into a receiving Worker. Namespace ownership
 * is read by the caller immediately before building the deployment.
 * The class being received can bind to itself in its transfer upload. */
export let rebind = (
  bindings: readonly NamespaceBinding[],
  owners: Readonly<Record<string, string>>,
  destination: string,
): NamespaceBinding[] =>
  bindings.map(({ script_name: script, ...binding }) => {
    let owner = owners[binding.class_name] ?? script
    return {
      ...binding,
      ...owner && owner != destination ? { script_name: owner } : {},
    }
  })

/** Look up ownership by namespace ID. A repeated deploy of the current
 * owner has no migration, and a return uses the same operation as a move. */
export let transfer = (
  namespaces: readonly Namespace[],
  ids: readonly string[],
  destination: string,
  tag: { next: string; current?: string },
): Migration | undefined => {
  let moves = ids.flatMap((id) => {
    let owned = namespaces.find((one) => one.id == id)
    if (!owned) throw Error(`Durable Object namespace ${id} is missing`)
    if (owned.script == destination) return []
    return [{ from: owned.class, from_script: owned.script, to: owned.class }]
  })
  if (moves.length) {
    return {
      ...tag.current ? { old_tag: tag.current } : {},
      new_tag: tag.next,
      steps: [{ transferred_classes: moves }],
    }
  }
}
