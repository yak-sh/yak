## Troubleshooting a domain that stays pending

- **A CAA record on their domain.** It lists who may secure the domain for
  HTTPS, and the company yaks.app uses has to be on the list. Look for one when
  every listed record is found and an hour later the domain is still not live,
  or its site record is still not listed.
- **Another record at the same name.** The site record cannot share its name
  with another address record. Once `domain_status` lists the site record, it
  replaces an old A record at `www`; until then the old one stays.
- **Another company has locked the domain.** Only they can release it.
- **An old custom hostname from a previous platform.** If they moved from
  another site builder, the hostname may still be registered there, and that
  registration keeps taking precedence. They have to remove it at the old
  platform.
- **The record was saved with the domain doubled**:
  `www.example.com.example.com`. See "Adding the records at their DNS provider"
  above. This is by far the most common cause.
