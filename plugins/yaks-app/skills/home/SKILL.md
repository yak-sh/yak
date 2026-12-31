---
name: home
description: "Front Page and Routing (yaks.app). The front page (homepage) app served at <space>.yaks.app/ and how requests in a space are routed: app_set home, the five-step routing order, the first globs that send another app's paths to the front page's worker, the reserved platform paths, fail-open routing, changing a space's address with space_set, reserved names, and email sent to <space>@yaks.app."
---

# Front Page and Routing

A space has one address of its own, `<space>.yaks.app/`, and one app can be
served there. That app is the space's _front page_: it is served at that address
(not redirected to), and it also answers every path in the space that no other
app claims.

So the front page is the space's router as well as its homepage. By default it
is the fallback: a path whose first segment is an app's slug goes to that app,
and every other path goes to the front page. It can also opt in to receiving
paths another app owns, before that app does.

Back to the map: <https://yaks.app/docs.md>

## Sections

The rest of this page is in the files beside this one, a file for each section.
Read the ones your task needs. They are listed in the page's order: a section
that one of them calls above, below or next is in this list.

- [Choosing the front page](choosing-the-front-page.md)
- [Request routing order](request-routing-order.md)
- [Routing other apps' paths to the front page: first](routing-other-apps-paths-to-the-front-page-first.md)
- [Reserved platform paths](reserved-platform-paths.md)
- [Fail-open routing and visitor permissions](fail-open-routing-and-visitor-permissions.md)
- [Changing the space's address](changing-the-spaces-address.md)
- [Email to the space's address](email-to-the-spaces-address.md)
- [What a front page does not do](what-a-front-page-does-not-do.md)
