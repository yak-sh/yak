---
prompt:
  name: work-on
  title: Work on an app
  description: >-
    Pick up one of the person's apps where it stands: its address, what it
    holds, its commands and the notes they keep beside it.
  arguments:
    - name: app
      description: >-
        The app, by its slug or its title.
      required: true
---

I want to work on {{app}} on yaks.app. Here is where it stands, with the notes I
keep beside it:

{{about}}

Keep to those notes while we work on it, and ask me what I want to change.
