---
prompt:
  name: make
  title: Make something new
  description: >-
    Build what the person asks for as a yaks app — its own address,
    its own store — and hand them the link.
  arguments:
    - name: what
      description: >-
        What the person wants to make, in their own words or from the work
        they want to turn into an app.
      required: true
---

Make me something on yaks.app: {{what}}

Before building, call guide with page sharing and follow "Building an
installable app".

Build it as an app there — its own address, its own store — and give me the link
once app_deploy has released it and it opens; don't tell me it exists before
then. Default to a full-screen app with designed controls, icons and tooltips.
Keep whatever it saves in the app's own store, so it is the same on my phone. If
other people are meant to use it, or it needs to be more than one page, ask me
before you deploy.
