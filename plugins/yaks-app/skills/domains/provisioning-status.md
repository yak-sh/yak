## Provisioning status

For a domain whose DNS they manage, `domain_status` says which of its web
records have been found, and whether it is live:

- **TXT record** — found once DNS answers the exact name and value the tool
  gives for this attachment. Until then, the person adds it.
- **Site record** — listed only when it is safe to set (see "A name already
  showing a site" above), and found once the domain resolves to yaks.app. Until
  then, the person has not added it yet, or it has not propagated.
- **Finishing up** — every record is found, and yaks.app is putting the domain
  live, with HTTPS. It needs no action from anybody.

Tell the person which record is still missing, or that yaks.app is finishing up,
in plain words. Visitors see that setup is still in progress or that the domain
could not connect.

yaks.app checks again whenever a visitor reaches the domain, whenever somebody
opens its Domains page or its setup step, and whenever `domain_status` is
called. It also checks with nobody looking, once a day until the domain is live
and once a week after that, so a domain whose records have arrived goes live on
its own. When the records stay missing for a week or more, the next check sets
the domain up again, and its TXT record can have a new value. So give the person
the records `domain_status` answers at that moment, never ones kept from an
earlier answer.

Timing: DNS propagation usually takes minutes and can take a day, depending on
the old record's TTL. The domain is usually live a few minutes after that.
Nothing needs to be done in between; check again in five minutes rather than
changing anything.
