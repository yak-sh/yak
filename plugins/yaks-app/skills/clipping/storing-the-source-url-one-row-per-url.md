## Storing the source URL, one row per URL

Whatever else the app keeps, store **where the page came from**, in a component
of its own declared in the app's `vocab.json`:

    { "$defs": {
        "source": { "properties": {
          "url": { "type": "string", "format": "uri" },
          "at":  { "type": "string", "format": "date-time" } } } } }

It has two properties for two facts: the address the text came from, and when
this app made its copy. `source.url` is what tells a page where to send somebody
who wants the original, and `.source` is the filter for everything clipped
rather than typed.

**The same address clipped twice should be one row.** The cheapest way is to use
the address's hash as the entity's eid: an eid you mint yourself creates the
entity on the first write and patches it on every later write, so nothing has to
be looked up and nothing can be saved twice:

    // The eid for an address: the same address always gets the same eid.
    let idOf = async (key) => {
      let bytes = await crypto.subtle.digest(
        'SHA-256', new TextEncoder().encode(key))
      return [...new Uint8Array(bytes)]
        .map((b) => b.toString(16).padStart(2, '0')).join('')
    }

    let eid = await idOf('clip:' + from)

The other way is to query first, with `query('.source.url="' + from + '"')`
(quoted because an address often contains `&`), and patch the row it returns.
That costs a subrequest, and two clips at the same moment can create two rows,
so prefer the hash.
