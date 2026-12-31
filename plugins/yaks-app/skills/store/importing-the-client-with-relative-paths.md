## Importing the client with relative paths

The platform serves one client beside every app, at `./api/client.js`:

    <script type="module">
      import { apply, me, mint, readOnce, search, subscribe, upload, watch }
        from './api/client.js'
    </script>

Write that import as a relative path, and never write the app's own name into
any of the app's files. The code is _copied_ when somebody installs your app, so
a page that imports `/chores/api/client.js` gets a 404 as soon as the copy is
served at `/chore-chart/`, and it renders as bare HTML with no error to explain
why. The platform gives every HTML page it serves a `<base href>` set to the
page's own folder under the app's address (inside `<head>` if there is one, else
after the doctype; a page with a `<base>` of its own keeps it), so a relative
URL resolves the way it does on any web page, wherever the app is served.
`index.html`'s folder is the app's root folder, so `./api/client.js` and
`./style.css` also resolve from a route such as `/recipes/42`, where the app's
`index.html` answers and a relative URL would otherwise resolve against
`/recipes/42/`. A page in a folder, `admin/index.html`, reaches the same client
at `../api/client.js`.
