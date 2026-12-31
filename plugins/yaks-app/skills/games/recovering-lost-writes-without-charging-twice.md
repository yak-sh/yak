## Recovering lost writes without charging twice

There are two different failures to handle:

1. **A peer-synced command loses its socket.** Sync reconnects and resends
   values it still owns. Keep the command's original entity id. Holdfast puts
   `reply` on that same row; an already answered command is cleared, not
   executed again. Don't create another command just because the connection
   dropped.
2. **The response to a stored transaction is lost.** The store may already have
   committed it. `WriteUnknown` from `@yaks/client` is an unknown outcome, not
   permission to plan and charge again. `WriteRefused` is a deliberate refusal,
   not the same condition.

Holdfast's `recovery.ts` retains the exact decided batch, its compare-and-set
preconditions, an immutable `spent`, `cleared` or `run` receipt, and one write
key. It sends with `front.mutate(batch, { optimistic: false, key })`. Every
retry uses that same batch and key; it never allocates another purchase receipt
or plans against an optimistic gold balance.

After an unknown outcome it reads **authoritative server rows** for every
affected id, bypassing the local replica. Matching all expected immutable
receipts proves the atomic transaction landed. Recovery then restores the
accepted server rows and deletions to the replica and applies the held peer
companions, including the command's reply. A mutable tower value alone is not
proof.

If the authoritative read succeeds and the receipt is absent, recovery sends the
original transaction again. If the read fails, it waits and reads again; that
failure proves nothing about acceptance. If a retry refuses after an unknown
outcome, it checks the receipt again before treating the refusal as final. An
unknown durable write with no immutable receipt is an error, not a safe blind
replay.

Report unexpected failures, and let later frames continue from the graph. Don't
turn a recoverable network interruption into instructions to reload. This is
recovery while the page holds the batch, not a durable offline order queue that
survives closing the page.
