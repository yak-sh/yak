## When a site blocks the fetch

Many sites answer an automated request with a 403, a challenge page, or empty
HTML. A worker cannot get around that, and it is not a bug in the app.

Tell the person, in plain language rather than a status code: **that site would
not let us read it, so we saved the link and the title.** Then show them the row
with its address, and let them add a note. The ingredients are missing, but the
recipe's link and title are saved.

Do not retry, do not send a user agent that claims to be a browser, and do not
return 5xx, which files an error in their app and tells their agent about it,
once per clipped page.
