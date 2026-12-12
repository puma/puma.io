# puma.io

Documentation and website for the [Puma](https://puma.io) Ruby/Rack web server.
Built with [Astro Starlight](https://starlight.astro.build/), [Pele](https://github.com/obsidianmd/pele) (build-time Mermaid → SVG), and [YARD](https://yardoc.org/), deployed via GitHub Actions to GitHub Pages.

## How It Works

`puma/puma` is the single source of truth for all guides (`docs/**/*.md`), configuration directives (`lib/puma/dsl.rb`), and Ruby API comments.

At build time (`npm run build`), `scripts/sync-docs.mjs`:
1. Copies `docs/**/*.md` and `docs/images/` from a tagged `puma/puma` checkout into Starlight.
2. Parses `lib/puma/dsl.rb` with `scripts/generate-dsl-docs.rb` to generate the native Starlight Configuration Reference (`/docs/reference/`).
3. Generates `/llms.txt` and `/llms-full.txt` for AI coding tools.
4. Generates standard YARD API docs into `/puma/` plus redirects for legacy `puma/file.*.html` URLs.
5. Renders all ```` ```mermaid ```` diagrams to inline CSS-themeable SVG at build time via `scripts/remark-pele-mermaid.mjs`.

Frozen historical archives (`public/puma4/` through `public/puma7/`) are served statically without rebuilding.

## Local Development

Requires Node.js 22+ and Ruby with Bundler, plus a local `puma/puma` checkout (defaults to `../puma`; override with `PUMA_SOURCE_DIR`).

```bash
npm ci
bundle install
npm run build
npm run preview
```

For fast local iteration on styles or Astro components after the initial sync:

```bash
npm run dev
```

## Accessibility checks

CI runs axe’s WCAG AA text contrast rule in Chromium on the built Starlight pages in both dark and light modes. To run it locally after the initial build:

```bash
npx playwright install --with-deps --only-shell chromium # first run only
npm run build:only # refresh dist after style changes
npm run lint:a11y
```

## Deployment

`.github/workflows/deploy.yml` deploys to GitHub Pages automatically on:
- `repository_dispatch` (`puma-released`) triggered by `puma/puma`'s `release.yml` when a new non-prerelease version is published.
- Pushes to `gh-pages`.
- Manual `workflow_dispatch` (with an optional `tag` input).

## License

Puma is copyright Evan Phoenix and contributors, licensed under the BSD-3-Clause license.
