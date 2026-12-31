## Pausing, resuming and stopping

    wake: { at: null }                     paused; it keeps its every
    wake: { at: '2026-10-01T09:00:00Z' }   due again at that time
    wake: null                             removes the schedule
    entity: { …, tombstone: {} }           deletes the entity, schedule and all

A paused wake is still stored and has nothing due, which is why pausing clears a
property instead of deleting the wake. `fired` is left as it was: it records
history, not state.

An app in the trash (`app_delete`, or its whole space's `space_delete`) fires
none of its wakes. `app_restore` or `space_restore` brings them back, and each
wake that came due while the app was in the trash fires once, then continues on
its schedule.
