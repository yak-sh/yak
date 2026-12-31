## Optimistic writes

Submit record changes with `apply(bundle)` or `apply(bundles)` and draw the
records through `watch`, `subscribe` or `useRows`. The client applies the write
to the page graph immediately, saves it in the outbox, and sends it to the
store. The promise resolves with the server's receipt, including its stamps.

    let receipt = apply({ entity: { eid: mint() }, doc: { title: 'Lemon cake' } })
    closeEditor()
    receipt.catch((error) => showRecordError(error.message))

A refusal restores the affected fields in the page graph. `issue(eid)` reads the
reason beside the record. Pass a status element to `syncStatus(element)` to show
when changes are syncing and let a person review and correct a refused write.
Their original values stay in the outbox until they send a correction
successfully or discard them.

Simple live filters can show new and removed matches locally. Queries that
depend on server ranking or joins keep their server membership until it updates.
Use an ID from `mint()` for a new record whose link should work immediately. An
alias still asks the server to assign its permanent ID.
