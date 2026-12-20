# LLUN.ME - Personal Website and Blog

My personal website and blog. 👉 https://www.llun.me

## Features

- Static site generation with Next.js App Router
- Dark mode support with system preference detection: one inline script in `<head>` (`components/themeScript.ts`) applies the saved theme before the first paint and runs the theme menu, which is plain markup (`components/ThemeToggle.tsx`), so neither waits for React
- Markdown-based blog posts with syntax highlighting
- Interactive maps for cycling activities using Mapbox
- Strava activity integration for tracking rides
- Photo galleries backed by iCloud shared albums
- RSS, Atom and JSON feed support
- Responsive design with Tailwind CSS: square black, grey and white "Ink" theme, Noto Sans with the looped Noto Sans Thai and JetBrains Mono for labels (self-hosted in `app/fonts/`, cut to weights 400 to 500, with only Latin Extended-A in the latin-ext file; `yarn check-fonts` fails the export when an exported page shows a Latin letter that the uncut Noto Sans files drew and the cut ones don't)
- Responsive WebP copies of post images generated at build time, with a build-time internal link check

## Technologies

- [Next.js 16](https://nextjs.org/) with App Router
- [React 19](https://react.dev/) for UI components
- [TypeScript 6](https://www.typescriptlang.org/) for type safety
- [Tailwind CSS 4](https://tailwindcss.com/) for styling
- [Lucide React](https://lucide.dev/icons/) for icons
- [Mapbox GL](https://www.mapbox.com/) for interactive maps
- [Markdown-it](https://github.com/markdown-it/markdown-it) for markdown rendering

## Setup

### Prerequisites

- Node.js 26 (install Corepack with `npm install -g corepack`; Node 26 no longer bundles it)
- Yarn 4.18.1 (managed via Corepack)

### Installation

1. Install all dependencies with `yarn install`
2. Add `.env.local` with these environment variables:
   - `NEXT_PUBLIC_MAPBOX_PUBLIC_KEY` - Mapbox public token for interactive maps. Read by `libs/config.ts`; required for any page that renders a map.
   - `NEXT_PUBLIC_DOMAIN` - Base URL used for links, feeds and metadata. Optional; when unset the code falls back to `https://www.llun.me` (`libs/blog.ts`). The deploy workflow does not set it, so production builds use that fallback. Set it locally only when links need to point somewhere else.
   - `STRAVA_TOKEN` - Strava access token with `read_all` and `activity:read_all` scopes, used to fetch activities and streams.
   - `STRAVA_CLIENT_ID` - Strava API application client ID, used to refresh the access token.
   - `STRAVA_CLIENT_SECRET` - Strava API application client secret, used to refresh the access token.
   - `STRAVA_REFRESH_TOKEN` - Strava refresh token. Strava rotates this on every refresh, so it has to be persisted between runs.

When `STRAVA_TOKEN` is rejected, `scripts/strava.ts` refreshes it with the client ID, client secret and refresh token, then **rewrites `.env.local` in place** - it replaces the existing `STRAVA_TOKEN` and `STRAVA_REFRESH_TOKEN` lines, or appends them if they are missing, and creates the file with mode `0600` when it does not exist yet. The rest of the file, including comments on other lines, is preserved. Anything on the same line as those two keys is not, and a key written with a prefix such as `export ` or with leading whitespace is not recognised and gets appended a second time.

## Development

```bash
# Start development server
yarn dev

# Build for production
yarn build

# Export static site
yarn export

# Run linting
yarn lint

# Type check without emitting
yarn typecheck

# Process Strava activities and generate ride statistics
yarn ride

# Write the WebP and AVIF copies of gallery covers that are missing or out of date
yarn optimize-images

# Resize post, ride and site images (runs before dev, build and export)
yarn images

# Fetch every album's photo list once into .cache/albums/ (runs before the build in export)
yarn albums

# Check out/ for internal links that 404 and share images (og:image, twitter:image) that are missing (runs after export)
yarn check-links

# Check translated posts (index.<lang>.md) before the export builds (runs first in export)
yarn check-translations

# List translations whose original changed after them
yarn translations:status

# Check the JSON-LD on every exported page and that its images are in out/ (runs after export)
yarn check-structured-data

# Check that the cut font files still draw every Latin letter the exported pages show that the uncut Noto Sans drew (runs after export)
yarn check-fonts

# Check that every exported page has the theme script in <head> and that it runs on its own (runs after export)
yarn check-theme

# Check that each album page and its /photos/<album>.json list agree (runs after export)
yarn check-photo-lists

# Check each gallery cover's WebP and AVIF copy against its JPEG (runs after export)
yarn check-gallery
```

Images in posts need no manual step: `yarn images` (`scripts/optimize-images.ts`, with sharp) writes WebP copies 640, 1280 and 2000 px wide (never wider than the original, re-encoded at lower quality until under 300 KB) and a 1200 px JPEG social card for every image in `public/posts`, `public/tags` and `public/img` into the git-ignored `public/_img/`, and lists their sizes in `.cache/image-manifest.json`. The markdown renderer points `<img>` at those copies with `srcset`, `sizes`, `width`/`height` and `loading="lazy"` (except the first image), and links to an image (such as `route-full.png`) open the 2000 px copy. Only images whose content changed are encoded again; CI caches `public/_img`. It also writes a 160 px WebP of each ride video poster (`/_img/<poster>/marker-160.webp`) for the ride map markers, again whenever the poster is newer than its copy. Without the manifest (`next dev` alone) pages fall back to the originals.

Every page carries schema.org JSON-LD built in `libs/structuredData.ts`: `BlogPosting` on posts, `WebSite` and `Person` on the home page, `CollectionPage` on lists, `ImageGallery` on albums and bird pages, and a `BreadcrumbList` everywhere. The builders are typed with `schema-dts`, so `yarn typecheck` rejects properties or values schema.org does not define. `yarn check-structured-data` fails the export when a page lacks the node its type needs, or when an `image` or `primaryImageOfPage` of this site is not a file in `out/`.

`BLOG_OFFLINE=1 yarn export` builds without calling iCloud or Google Photos (albums render with no photos), for machines that cannot reach them.

`NEXT_PUBLIC_MAPBOX_PUBLIC_KEY` must be present in `.env.local` before starting the dev server. Without it the Mapbox token resolves to an empty string and every page with a map - the ride pages - throws `An API access token is required to use Mapbox GL` at runtime and fails to render. Next.js inlines `NEXT_PUBLIC_*` values at build time, so restart `yarn dev` after adding it.

## Translated posts

A post can have a version in another language. Its `index.md` is always the original, and its `lang` says which language that is. The languages are Thai (`th`), English (`en`) and Dutch (`nl`), listed in `libs/i18n.ts` with their switch labels and notice text. A translation is `index.<lang>.md` in the same folder, built at `/posts/<id>/<lang>/` (for example `contents/posts/dev/2021-08-08-DSM7-vhost/index.en.md` is `/posts/dev/2021-08-08-DSM7-vhost/en/`). It uses the original's images in `public/posts/<id>/`, written the same way (`![alt](photo.jpg)`).

```yaml
---
title: DSM7 vhost
description: Where DSM7 now keeps its vhost config
translated: '2026-12-12' # the day it last matched the original
translator: machine # author (default), machine or machine-reviewed
translatedWith: Claude Opus 5.5 # the AI or service that translated it
---
```

- Date, `updated`, tags, cover `image` and category come from the original; the translation sets none of them. Lists, tags, ride pages and feeds show each post once, as its original, with `+EN` or `+TH` in the tag box when there is another version.
- The post shows a language switch (ไทย | English | Nederlands, for the versions it has) at the end of the date line under the title. Each version is its own page with its own canonical URL, linked by `hreflang` (x-default is the original), listed in the sitemap, and marked as a translation of the original in its JSON-LD.
- When you edit an original after translating it, set `updated:` on the original. A translation whose `translated` date is older then shows "The original was updated on ..., after this translation", in its own language, until you update it and its `translated` date. A translation without a `translated` date never shows it. `yarn translations:status` lists translations whose original has newer commits.
- `translatedWith` names the AI or translation service. The page then says so under the title, in its own language: "Translated from Thai with Claude Opus 5.5, not written by the author." A translation with `translatedWith` and no `translator` counts as `machine`.
- `translator: machine` (or `translatedWith` alone) keeps the page out of search: noindex, no hreflang, not in the sitemap. Change it to `machine-reviewed` once you have read it. The note stays, as "checked but not written by the author"; without `translatedWith` it reads "Machine-translated from ...".
- `yarn export` starts with `yarn check-translations`, which fails on a translation the blog would drop or mis-link: no original, the original's own language, an unknown language, a missing title or description, or a field that belongs to the original.
- Removing a translation later: the deploy never deletes from S3, so also delete `posts/<id>/<lang>/` and its slashless redirect object there.

## Gallery

Each album is a markdown file in `contents/galleries/` whose front matter names the album `token` and the `image` base name in `public/gallery/`. Every album needs two images there:

- `<image>.jpg` - 512 x 512 square, shown on the gallery or birds list. For a bird album (`section: birds`) it is a drawing, also shown at the top of the bird's page
- `<image>.card.jpg` - 1200 x 630, the album page's social card (`og:image`). For a bird album it is a drawing too

Keep the source photo's embedded colour profile (often Display P3) when cropping or resizing; dropping it makes the image look darker or washed out.

An album page carries its first 48 photos. Those whose URLs are in the page (Google Photos albums) fade in as they load, before React starts (`components/photoScript.ts`, inline in the `(header)` layout); iCloud albums get their URLs from `next.llun.dev/api/apple/` once React has started. The grid fetches the rest from `/photos/<album>.json` (`/photos/ride-<country>.json` for the ride galleries) when it scrolls past them, and the viewer when it opens. `app/photos/[file]/route.ts` writes those files. `yarn albums` fetches every album once before the export and saves the lists in `.cache/albums/`; the export reads only those files, so a page and its list come from the same fetch. `next dev` and `yarn build` still fetch albums as the pages render.

`yarn check-photo-lists` fails the export when a page's list is missing, unreadable or holds a different number of photos than the page says; when the page's tiles are not the first photos of its list, in order (it compares the tiles' labels, which name a photo by its caption or alt text, so it cannot tell apart photos that have neither); or when a list with photos belongs to no page, or to more than one. An online export with no album grid at all also fails.

A bird's cover and card are each drawn from a photo in its album. Pick a photo that shows the whole bird, crop it to the image's shape with the whole bird inside the crop, and give it to an image model as the reference with the prompt below. For the card, add to the end of the prompt: "Output a wide landscape image in the same 1200 × 630 (approximately 1.9:1) aspect ratio as the reference. Preserve the full width of the reference frame, including both edges." Resize the result to the image's size, cropping it to that shape first if the model returns another. Compare the drawing with the photo before using it: the model can add scenery or change markings.

> A hand-drawn graphite pencil drawing on plain white paper of the whole scene in the reference photo. Same composition; the bird keeps the same pose, position and size in the frame. The background and the perch are drawn in loose graphite pencil with visible hatching, simplified the way a field sketcher would: leave out clutter, keep the main branches, grass or water. Only the bird is coloured, in coloured pencil, with its real plumage colours and markings kept accurate to the photo. Add nothing that is not in the photo; plain sky stays empty white paper. No text, no signature, no border, no frame. The background must be much simpler than the photo and pure white: draw only the perch the bird sits on (or a few light ripple lines for water, or a few grass strokes at its feet) and leave everything else as clean, empty, pure white paper. No background foliage, no leaves, no distant twigs or branches, no shading or tone behind the bird. The bird itself must clearly look hand-drawn, like a loose coloured-pencil field sketch and not like a photo or a photorealistic painting: a visible graphite outline, loose directional coloured-pencil strokes and hatching, white paper showing through between the strokes, feathers suggested with a few strokes rather than rendered one by one, no photographic texture, no smooth airbrushed shading.

The current drawings are by Nano Banana 3 through Antigravity (`agy -p`, telling it to attach the photo as the reference). Its paper comes out cream, so stretch each colour channel to white before resizing: `magick in.png -channel RGB -contrast-stretch 0x8% +channel -level 0%,93% ...`.

Run `yarn optimize-images` after adding or replacing a cover and commit the `.webp` and `.avif` copies it writes: the lists serve those first, so a stale copy keeps showing the old picture. It writes only the copies that are missing or no longer match their JPEG, and `yarn export` fails (`yarn check-gallery`) while one is missing, cannot be read, has another size or colour profile, or shows a different picture. Covers are RGB: both commands refuse a CMYK JPEG. The card has no copies: `og:image` takes the JPEG, so the script skips `*.card.jpg`. A card that is missing fails `yarn export` too (`yarn check-links` names the album page and the file). The token must also be in `ALLOW_TOKEN_IDS` in `libs/config.ts`, or `/api/apple/` refuses it.

Two kinds of iCloud shared album links work, told apart by the token's shape:

- Old links, `https://www.icloud.com/sharedalbum/#B2GGPCdxkGnUx1C`: the token is the part after `#`, 14-15 characters. Read through the sharedstreams API in `libs/apple/webstream.ts`.
- New links, `https://photos.icloud.com/shared/album/0a96jkMunB-gI9iQ-A54WJZKQ/`: the token is the 25-character key in the path. Read through CloudKit in `libs/apple/cloudkit.ts`: `public/records/resolve` exchanges the key for an anonymous 20-minute access token and the album's zone, then `shared/records/query` lists the photos at build time and `shared/records/lookup` returns fresh download URLs (they expire after about an hour) when `/api/apple/` is called. New albums carry no captions.

The viewer's information panel shows each photo's alt text, camera, lens, exposure and date from `contents/galleries-meta/<album>.json` (the ride galleries are `ride-<country>.json`). The deploy never reads this from the photos, so after adding photos run:

1. `yarn gallery:meta exif <album>` - reads the camera fields from each new photo. GPS position is never read or saved.
2. `yarn gallery:meta sheets <album>` - writes the photos with no alt text as numbered sheets in `.cache/gallery-meta/<album>/`. It stops if step 1 has not run for a photo.
3. Give a model that can see images `scripts/gallery-alt-prompt.md`, the album name and the photo numbers; it writes `alt-<first>-<last>.json` in that folder.
4. `yarn gallery:meta alt <album>` - saves that alt text, lists any photo still missing one and exits with 1 while one is.

Each step takes several albums, or `--all`. A photo with no entry keeps the alt "Photo 12" and shows only its date, and a caption written in iCloud wins over the saved alt text.

## Scripts

The `scripts/` directory contains utility scripts for data processing.

`yarn ride` runs this pipeline in order:

- `load-netherlands-activities.ts` - Fetches Strava activities from Netherlands
- `load-slovenia-activities.ts` - Fetches Strava activities from Slovenia
- `simplify-gps.ts` - Simplifies GPS coordinates for better performance
- `generate-rides-stats.ts` - Generates statistics from ride data

Run on demand, outside the pipeline:

- `load-singapore-activities.ts` - Fetches Strava activities from Singapore. Deliberately left out of `yarn ride`; the Singapore rides are historical and only need re-fetching by hand.
- `merge-gps.ts` - Experimental kd-tree matching of overlapping Netherlands ride tracks. Not wired into any script, writes scratch GeoJSON into `scripts/`, and is run directly when exploring route overlaps.
- `gallery-copies.ts` - Writes the WebP (quality 82) and AVIF (quality 50) copy of each cover in `public/gallery/` (not the `.card.jpg` share cards) with sharp, via `yarn optimize-images`. With `--check` (`yarn check-gallery`) it writes nothing and fails when a copy is missing or does not match its JPEG. `yarn check-gallery` first runs `gallery-copies.check.ts`, which tries the comparison on pictures it makes itself, so a change that stops it catching stale copies fails too.
- `gallery-meta.ts` - Saves camera data and alt text for the photo viewer, via `yarn gallery:meta` (see Gallery). `yarn tsx scripts/gallery-meta.check.ts` checks its EXIF reader and alt text rules.

Shared modules:

- `strava.ts` - Strava API integration utilities, including token refresh
- `ride-utils.ts` - Utility functions for processing ride data
- `country-utils.ts` - Country-specific utility functions
- `constTypes.ts` - Shared types and data paths used by the ride scripts

## Code Style

This project uses ESLint and Prettier for code formatting and quality.

### Import Organization

- Imports should be organized in the following order:
  1. Third-party library imports
  2. Local application imports
  3. CSS/style imports
- Each import section should be separated by a blank line
- Imports should be sorted alphabetically within each section

### Special Configurations

- SVG files are imported as React components using `@svgr/webpack`
- Turbopack is configured for faster development builds with SVG support

## Project Structure

- `app/` - Next.js 16 App Router pages and layouts
  - `(header)/` - Pages with header layout
  - `(noheader)/` - Pages without header layout
  - `(post)/` - Posts, each with its own root layout so `<html lang>` is the post's language and matches its hreflang code
  - `api/` - API routes. `api/apple/` proxies iCloud shared album asset URLs. It is not part of the static export - `yarn export` sets `output: 'export'`, which drops route handlers that answer each request - and is served by the Vercel deployment instead, so it is live code even though it never appears in `out/`.
  - `photos/[file]/` - writes each album's whole photo list as a static `/photos/<album>.json` in the export (see Gallery).
- `components/` - React components
- `contents/` - Blog posts and content in markdown format
- `libs/` - Shared utility libraries
- `public/` - Static assets
- `scripts/` - Data processing and build scripts

## Infrastructure

The project has two deployment targets and both are live.

**1. Static site on S3 + CloudFront** - the public website at https://www.llun.me. Deployed by `.github/workflows/deploy.yml` on every push to master, in four stages:

1. **Build**: Exports static site using Next.js (`yarn export`, which sets `BLOG_EXPORT=1` and turns on `output: 'export'`)
2. **Upload to S3**: Four parallel syncs, one per caching policy
   - HTML and other text assets (and the Atom feeds) with `public, max-age=0, s-maxage=86400, stale-while-revalidate=604800`: CloudFront keeps them a day and serves a stale copy while it refetches, browsers revalidate every time, and the invalidation below makes new posts show at once
   - Content-hashed build output under `_next/static/` with a one-year immutable cache - the filename changes whenever the bytes do
   - Images (jpg, jpeg, png, webp, avif, ico) with a 7-day cache
   - Atom feeds (`feeds/main`, `feeds/atom.xml`) with an `application/xml` content-type, which CloudFront compresses (`application/atom+xml` isn't on its list); the pages still link the feed as `application/atom+xml`
   - Then an empty object with a website redirect at every page folder without its slash (`posts/x` -> `/posts/x/`, listed by `scripts/list-page-dirs.mjs`), so the S3 website origin answers slashless URLs with a 301 instead of its default 302
3. **CDN Invalidation**: CloudFront cache invalidation for immediate updates, then a check that prints the home page's TTFB and cache headers
4. **IndexNow**: `scripts/indexnow.mjs` compares the new `sitemap.xml` with the one that was live before the deploy and submits the new or changed URLs (by `<lastmod>`) to `https://api.indexnow.org`. The key is `public/<key>.txt`; a post edited after publishing should set `updated:` in its front matter so its lastmod moves

**2. Vercel** - builds the same repository without `BLOG_EXPORT`, so `output: 'export'` stays off and `app/api/apple` is deployed as a real route handler. This is the only thing Vercel serves that the static site cannot do itself: the exported pages call it cross-origin at `https://next.llun.dev/api/apple/` (`libs/apple/media.ts`) to resolve iCloud shared album asset URLs, and the route restricts callers with the `ALLOW_ORIGINS` and `ALLOW_TOKEN_IDS` lists in `libs/config.ts`. In development the same code calls the local `/api/apple/` route instead. There is no `vercel.json` in the repository, so the Vercel side is configured in its dashboard rather than here.

Architecture:

- S3 buckets for storing all blog contents and images
- GitHub stores original content
- GitHub Actions builds and deploys on every push to master
- CloudFront in front of S3 buckets for global CDN
- Vercel hosting the API route the static site depends on
- Node.js 26 used in CI/CD pipeline and Vercel (`engines.node`)

### Continuous Integration

`.github/workflows/ci.yml` runs on pull requests (and can be dispatched manually) and checks the branch with `yarn lint`, `yarn typecheck` and `yarn export` - the same static export the deploy workflow builds. Run the same three commands locally before pushing.

### Required GitHub Secrets and Variables

For the deployment workflow to work, configure these in your repository:

- `NEXT_PUBLIC_MAPBOX_PUBLIC_KEY` (secret) - Mapbox public token, inlined into the site during the build step
- `AWS_S3_BUCKET` (secret) - S3 bucket name for hosting
- `AWS_DISTRIBUTION_ID` (secret) - CloudFront distribution ID
- `AWS_DEPLOY_ROLE_ARN` (variable) - the IAM role the upload and invalidation jobs assume through GitHub OIDC; there are no stored AWS keys. The role, its trust policy (this repo's `master` only) and its permissions live in llun/labs `infrastructure/aws/blog/github-deploy.*.json`.

The build job runs in the `production` environment, so `NEXT_PUBLIC_MAPBOX_PUBLIC_KEY` has to be reachable from that environment. The upload and invalidation jobs declare no environment, so their OIDC token's subject is `repo:llun/blog:ref:refs/heads/master`, which the role's trust policy requires, and they read the `AWS_*` secrets at repository level.

## Notes

- The CloudFront stack and edge functions for this site live in [llun/labs `infrastructure/aws/blog`](https://github.com/llun/labs/tree/main/infrastructure/aws/blog). Change the ActivityPub server domain there, in `functions/updateHost/index.js`.
- Most icons are from [favicon.io](https://favicon.io/emoji-favicons/) except the GitHub icon

## License

This project is unlicensed. All rights reserved.

## Author

Maythee Anegboonlap - [contact@llun.dev](mailto:contact@llun.dev)
