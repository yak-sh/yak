## The bookmarklet

A **bookmarklet** is a bookmark whose address is a `javascript:` URL. The person
drags it to their bookmarks bar once; after that, one press on any page sends
its address to the clip page in a new tab.

Put the link on a page of the app, usually the app's home page, with a line
telling them to drag it to the bookmarks bar:

    <p>Drag this to your bookmarks bar:
      <a id="tool">Clip to my recipe box</a> — then click it on any page.</p>
    <script type="module">
      let at = new URL('./clip', location.href).href
      document.getElementById('tool').href =
        'javascript:void(open(' + JSON.stringify(at) +
        '+"?url="+encodeURIComponent(location.href)' +
        '+"&title="+encodeURIComponent(document.title)))'
    </script>

Building the `href` in a script, rather than typing it into the HTML, gets the
app's own address right in an installed copy, which is served at whatever
address the person who installed it chose. `open(...)` leaves the person's page
where it is and puts the app in a new tab; `location.href = …` instead if you
would rather take them straight there.

Two things to know. A bookmarklet cannot be installed for somebody: every
browser makes the person drag it themselves, so the app has to tell them to drag
it. And because the bookmarklet sends `document.title`, it still helps on a site
the worker cannot read: the browser is already on the page, so the title is sent
even when the fetch is refused.
