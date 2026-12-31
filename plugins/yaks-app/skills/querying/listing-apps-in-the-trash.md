## Listing apps in the trash

Call `app_list(space: '<space slug>')` to list retained apps and their eids.
Pass an eid from the Trash section to `app_restore(app: '<app eid>')`. Platform
admins can query the directory with
`graph_query(q: '.app&.trashed&?doc&?former&.in=yak/platform')`. In the
directory, `trashed{at, by}` is a component on the app's entity.
