## Deploying a worker

A worker is a file, so it is written and released like every other file:

    app_files(app, files: [{path: 'worker.js', content: '<the module>'}])
    app_deploy(app)

When the worker is uploaded, the deploy reports
`worker: worker.js answers first; a 404 from it serves the files`. Delete
`worker.js` and the next deploy removes the worker too, so what is served always
matches the app's files. A rollback replays a deploy: `app_rollback` selects the
kept worker and files; a legacy version without its own immutable source is
prepared from its pinned bytes before switching, so rolling back an app also
rolls back its code.
