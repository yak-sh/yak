## Clipping on a phone

The bookmarklet works on desktop browsers: mobile browsers make bookmarks hard
to press and some will not run one at all. What works on a phone today is the
paste box on the clip page: the person shares or copies the address in their
browser, opens the app, and pastes. Put the box on the app's home page too, and
it takes two taps.

A web app manifest can declare a `share_target`, and the platform does serve a
`.webmanifest`, but it only takes effect once a browser has installed the app to
the home screen, which is not something to promise a person today. Give them the
paste box, and say that sharing from the phone's share sheet is coming, rather
than shipping a button that does nothing on their phone.
