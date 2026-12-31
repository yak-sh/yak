## Bundle format

A write sends each entity as a bundle: `{entity: {eid}, ...components}`. A
component is a named set of properties, and an entity is defined entirely by the
components it carries.

    let saved = await apply({
      entity: { eid: '$cake' },
      doc: { title: 'Lemon cake', body: '3 lemons, 200g butter…' },
      recipe: { serves: 8, minutes: 55 },
    })

- `entity.eid` naming an existing entity _patches_ it.
- A `$`-prefixed eid is an alias local to this batch: it mints an entity, and
  `saved.aliases.$cake` reports which one. You choose the name: `$cake`, `$1`,
  `$row-7`.
- A bundle with no `entity` key also mints an entity, but nothing in `aliases`
  points at it. Use an alias whenever you need the eid afterwards.
- An eid your code minted (a `crypto.randomUUID()`, or a sha256 hex string) that
  names no entity yet and carries components _defines_ that entity. Never mint
  or invent one by hand: an agent writing a bundle uses a `$alias`.
- A new entity needs at least one component, and a batch holds one bundle per
  entity: the same eid twice is refused, so merge them into one bundle.

A `$alias` can be used anywhere an eid is expected: in `entity.eid`, in a
property that references an entity, and at either end of an edge. A reference
property holds the eid itself; a nested bundle there is refused
(`comment.target is a scalar, not an object`). An edge is a link between two
entities rather than a property, and it is an entity of its own: an
`edge{from,
to}` and the component that names the relation, such as `about`:

    await apply([
      { entity: { eid: '$note' },
        doc: { body: 'needs a lemon' },
        comment: { target: cake } },
      { edge: { from: '$note', to: cake }, about: {} },
    ])

Both ends of an edge must exist, or be minted in the same batch. The edge's eid
is derived from its two ends and its relation, so writing the same link twice
writes one entity and an edge bundle needs no `entity` key. The relation is
written as the component the store declares, such as `about`, `contains` or
`referenced`
([Components and vocab.json](../components/edges-relations-between-entities.md#edges-relations-between-entities)).
A bundle with an `edges` key is refused as `unknown component: edges`.

### Patching, clearing and deleting

Each of these four operations is written differently:

    // patch: send only what changes; every other property is left alone
    await apply({ entity: { eid: cake }, recipe: { minutes: 45 } })

    // clear one property: null on the property
    await apply({ entity: { eid: cake }, recipe: { minutes: null } })

    // drop the whole component: null instead of the object
    await apply({ entity: { eid: cake }, recipe: null })

    // delete the entity
    await apply({ entity: { eid: cake }, tombstone: {} })

A tombstone bundle names an existing entity by eid and carries nothing else: a
component sent beside the tombstone is not written, because the delete wins. A
`$alias` or an eid that names no entity has nothing to delete, so the bundle
writes nothing. Deleting an entity cascades to the entities that exist only
about it. A later write to the same eid brings the entity back, holding only
what that write carries; a write whose `$was` was read before the delete is
dropped.

A row returned by a read can be sent back as a patch once its stamps are
removed: the fields a read adds, `kind` and `rank`, are dropped when the write
arrives, and a reference returned as `{eid, name}` is written as the eid it
names. A stamp (`created.at`, `completed.via`) is set by the server, and a write
that includes one is refused. The `entity` key can be sent back whole: its
`entity.archetype` is set by the store, and the value sent is dropped.

### Compare-and-set with `$was`

A batch is atomic, but that says nothing about the read the write was based on.
Two writers (two tabs, a phone and a tab, a page and an agent) each read 40 gold
and each write 50. The second write is valid on its own, but it was based on a
value that has since changed, and the reward is paid twice. This is a
read-modify-write race: nothing checks that the value read is still current when
the write lands.

To prevent it, a write states the values it was based on. `$was` names, per
component and per property, the SHA-256 of the value you read, and the store
refuses the whole batch if that property has changed since. `was()` computes
that hash, and is exported beside `apply`:

    import { apply, readOnce, was } from './api/client.js'

    let claim = async (eid) => {
      let [me] = await readOnce(`id=${eid}&.player`)
      // Already claimed today: there is nothing to write, so nothing to race.
      if (me.player.claimed == today()) return 'already claimed'
      await apply({
        entity: { eid },
        player: { gold: me.player.gold + 10, claimed: today() },
        // The guard: the `claimed` value as it was read. A second claim based
        // on the same read is refused here instead of paying out twice.
        $was: { player: { claimed: await was(me.player.claimed) } },
      })
      return 'claimed'
    }

The refusal is thrown as an ordinary error with `e.status` 409, and its message
names the property that changed and its current value, so the page can read
again and decide again instead of overwriting a write it never saw. The refused
write stays in the [outbox](client-functions-part-2.md#outbox) as `refused`
until the page forgets it, so forget it before trying again:

    import { outbox } from './api/client.js'

    try { await claim(eid) } catch (e) {
      if (!/has moved since it was read/.test(e.message)) throw e
      for (let w of outbox.pending()) {
        if (w.refusal?.message == e.message) await outbox.forget(w.key)
      }
      return claim(eid)
    }

Three more details. `null` is a guard too, meaning "I read no value": it guards
a property that must still be empty, which is how to write something exactly
once. Every property you name must be one the vocabulary declares, because a
guard on a property that does not exist would compare absent to absent and
protect nothing. And the store refuses the whole batch, never only the part that
changed: a title from one writer and a body from another is the state `$was`
exists to prevent.

Agents use the same guard on the same properties: `graph_apply` accepts `$was`
beside the components, and refuses with the same message.

`$was` cannot say "only if nothing points at this row". To delete a row once its
last reference goes, declare the reference `"sustains": true` in `vocab.json`
([Components](../components/SKILL.md)): the store deletes the row in the write
that empties it, and brings it back if something points at it again.
