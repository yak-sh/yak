# Church website

A church's public website. Its pages are home, visit, about, events, sermons,
prayer and contact, and the office page (office.html, for owners and editors) is
where the church's details, page words, events and banners are set and its
sign-ups read.

- The church is one
  `church{name, tagline, services, street, city, region,
  postal, phone, email, hours, give, youtube, facebook, zone, photo}`
  row (alias `church`). Every page's header, footer and details are drawn from
  it. `zone` is the church's IANA time zone; events, banners and sermon dates
  are in it.
- Page words are `site_page{name}` rows with `doc{title, body}`: `welcome` on
  the home page, `about`, and `visit`. A blank line starts a paragraph, `##` a
  heading, `-` a list item. An empty body hides that part.
- Events are `event{starts, ends, repeats, place, zone}` rows with
  `doc{title, body}`. The home page shows the next 7 days, events.html the next
  six weeks, and calendar.ics serves them all.
- Sign-up forms are `form` and `question` rows in this app (connect on visit,
  serve on about, prayer, contact), drawn where a page says
  `<div data-form="alias">`. Sign-ups are `registration` rows only owners and
  editors read; saving an office email in the office makes every form email that
  address on each sign-up.
- Sermons are `sermon{preached, speaker, series, video}` rows. Saving a YouTube
  channel in the office schedules `sync_sermons` for Saturdays at 6 pm church
  time; it reads the channel's public feed and adds each new upload, dated by
  the Sunday it streams. A corrected row is never rewritten.
- A banner across every page is a `banner{starts, ends, link}` row with its
  words in doc.title, shown from its first day to its last.
- Give links to the church's own giving page (`church.give`).
