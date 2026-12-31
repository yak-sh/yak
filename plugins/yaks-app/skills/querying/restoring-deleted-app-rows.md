## Restoring deleted app rows

App owners and editors can call `graph_trash(ids: ['<entity eid>'])` to find
retained deletions. Pass a deletion group ID to
`graph_restore(id: '<deletion
id>')` to restore that group, or pass
`ids: ['<entity eid>']` to restore the newest group for each entity. A group can
include rows affected by the same deletion. Restoration preserves later live
values and keeps the retained copy in the trash. Viewers cannot read or restore
app trash.
