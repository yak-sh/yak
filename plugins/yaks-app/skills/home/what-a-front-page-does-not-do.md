## What a front page does not do

- **It does not take over another app's paths by default.** Step 2 is the rule;
  `first` is the exception an owner sets explicitly, glob by glob, and it is
  refused wherever it names a reserved path.
- **It has no more rights than the visitor.** It routes as the visitor. If the
  visitor may not read the app the request was going to, neither may the front
  page's route.
- **It is not required.** Most spaces have no front page at all, and their bare
  address lists the apps instead. Set one when the space needs a homepage.
