### outbox

    let off = outbox.onPending(() => drawUnsaved(outbox.pending()))

The **outbox** holds every write `apply` has sent until the store accepts it. In
a browser it is kept in IndexedDB, one outbox per store address and signed-in
person, so a write survives a reload: the next page opened on the same store by
the same person sends it again. Each write carries an `idempotency-key` header,
and the store writes a write sent again under the same key only once. Writes are
sent in the order they were made, so a write whose outcome is unknown holds back
the writes after it.

- `outbox.pending()` returns the writes not yet accepted, oldest first, each as
  `{key, sent, state, at, refusal}`. `sent` is the `{entities: [...]}` that
  `apply` sent, `state` is `pending` or `refused`, and `refusal` is
  `{name, message}` on a refused write.
- `outbox.onPending(fn)` calls `fn` whenever that list changes, and returns the
  function that stops it.
- `outbox.retry(key)` sends a refused write again, and `outbox.forget(key)`
  discards a write.
- `outbox.ready` is a promise that resolves once the kept writes are loaded, and
  `outbox.close()` stops the outbox.

Transient transport failures, pending replies and overloaded stores keep the
write pending. The outbox retries with backoff and the same key. A deliberate
refusal rejects `apply()` and keeps the write, the reason and any field named by
the refusal in the outbox.
