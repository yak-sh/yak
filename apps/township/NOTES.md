# Keeping the township's site

Change rows, not code. The app's vocabulary says what each kind of row is and
where residents see it, and its commands do the office's regular tasks. What
makes the site one township's own is the `site` row (name, address, picture,
mark, the hall's place on the map) and `theme.css` (colors and name plate),
never `site.js` or `styles.css`, which every township shares.

- While `site.preview` is true the site is a preview the township has not
  adopted: every page says so, search engines are told to stay away, and only
  the space's members can open it. Take the mark off only when the township's
  own officials ask for the site to go live.
- A special or emergency meeting goes up at least 18 hours before it starts,
  with `posted` set to when it went up.
- Call a meeting off with cancel_meeting, never by deleting it.
- Minutes go up as sent, with add_minutes. Mark them `unapproved` only when the
  sender says they are a draft or not approved yet, and take the mark off when
  they say the board approved them.
- A file someone sends goes in with operator_attachment first. Set `scanned`
  when it has no readable text.
- Never change a document's `path`: it holds the addresses of files from the old
  site, which other sites link to.
- When an agenda lists meetings coming up, schedule the ones the calendar is
  missing.
- An old version of a document gets `archived`, which hides it and keeps its
  address.
- A notice gets `until` when it stops mattering.
- Write times with the local offset. A title is what a person would say, never
  "click here". Pictures get alt text.
- When a page moves, add a `moved` row from the old path to the new one.
