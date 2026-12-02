# app-pages

The public privacy policy and terms for each app, served by GitHub Pages.

Every file here is written by the software factory's `lifecycle/legal/publish.mjs` from the app's facts and the
factory's templates. Don't edit pages by hand: change the facts or the template and publish again.

- `<app>/privacy/` and `<app>/terms/`: one app's two pages.
- `index.html`: the list of apps.
- `site.yaml`: the site's address (`base_url`) and `title`. A custom domain changes `base_url` and adds a `CNAME` file.
- `check.mjs`: refuses anything but these files, and any script, image, inline style, placeholder or broken link.
  The workflow runs it on every pull request and deploys only when it passes.
