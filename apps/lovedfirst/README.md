# Loved First events and fundraisers

These are the files changed for the Loved First website and Website Admin.
Release each directory's app files over the current app version. The other files
and existing assets live in each app's releases on yaks.app. The `give/`
directory overlays the separate Give app.

Website Admin reads and writes the website's store through its `WEBSITE`
binding. The public site reads the same rows. Event photos point to Media
Library records. The platform reserves tickets and items and records the payment
from Stripe. The Stripe account and fund designation come from the space's
donation account setup. Website Admin keeps the ticket or item price and the
gift portion in cents.

A published event needs its start, time zone, and venue. Add both coordinates to
show a map pin. The venue links to map search when coordinates are absent.
Campaign progress totals completed live purchases. Public names require the
campaign's permission and the supporter's decision to enter a public name.
