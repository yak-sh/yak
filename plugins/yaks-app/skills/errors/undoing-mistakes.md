## Undoing mistakes

Every destructive action on yaks.app can be undone, and each tool's own
description ends by naming how. There are four ways, at four scopes:

- A deleted app or space stays in the trash for 30 days, above, and
  `app_restore` or `space_restore` brings back the files and data; an app may
  return at a different address.
- `store_restore` can recover a store from the last 30 days. The store notes
  recovery points as it writes: within a fraction of a second of a write that
  stands alone, and every 5 seconds while writes keep coming. A restore to a
  timestamp holds every row written by then and none written after. When the
  timestamp falls inside a burst of writes, the response gives the time from
  which rows are missing. A store keeps its latest 2,000 or so points. For an
  older timestamp, Cloudflare chooses the point, which may be a minute early,
  and the response says so: verify the restored rows. To undo the restore, pass
  the timestamp from the response: it identifies the saved pre-restore bookmark
  rather than looking up a recovery point by time. The app store keeps orders,
  refunds, buyer access and sale receipt delivery status. Call the tool without
  a time to see the restore window and history.
- Every file write retains what it replaced, and
  `app_files(op: 'history', path)` and `app_files(op: 'restore', path)` list and
  put one back (<https://yaks.app/docs/files.md>).
- Every deploy can be rolled back, above.

So fix things first and ask afterwards, rather than the other way round. A
change is cheap to try, so there is no reason to stop and ask permission before
every write. When the person hesitates ("will I lose everything?"), tell them
which of these covers them. Usually the risk they are worried about does not
exist.

Only a few things cannot be undone: an app, a space or a phone number erased
from the trash, after its 30 days or sooner by an owner's confirmation, and a
disconnected connection, whose key is deleted, so the person has to connect it
again.
