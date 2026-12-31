## Adding the records at their DNS provider

You know where each registrar and DNS provider keeps its records; say where in
your own words. Three things go wrong often enough to say:

- **The Name or Host field is a prefix at most providers, and the panel appends
  the domain itself.** Typing `www.example.com` there produces
  `www.example.com.example.com`. The person types `www`, and checks the record's
  full name after saving.
- **The site record is not proxied.** Where a provider offers to proxy a record,
  it is turned off for this one: a proxied record answers with the provider's
  own addresses, and the request never reaches yaks.app.
- **A registrar manages records only while the domain uses that registrar's
  nameservers.** If the domain's nameservers point elsewhere, the records are
  added there.
