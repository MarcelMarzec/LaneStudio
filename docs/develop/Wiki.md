---
title: The wiki
---

Lane Studio's wiki, at [lanestudio.marcelmarzec.com/wiki](https://lanestudio.marcelmarzec.com/wiki/), is `docs/` as a
[Starlight](https://starlight.astro.build) site. Edit the documents, and it follows.

## How a page gets there

```mermaid
%% alt: A change to docs/ is checked by the tests and a trial build, merged into the main branch, built into plain pages by Starlight, and uploaded to the website's wiki folder
flowchart LR
  A[Change in docs/] --> B[Tests and trial build]
  B --> C[Merged into main]
  C --> D[Starlight builds the pages]
  D --> E[Uploaded to /wiki/]
```

| Part | Where |
| --- | --- |
| Which page each document is, and its address | `scripts/wiki_tree.js` |
| The site's settings | `wiki/astro.config.mjs` |
| The documents and the changelog's months, read as pages | `wiki/src/content.config.ts`, `wiki/changelog.js` |
| Links between documents, tags linked to the OpenStreetMap wiki, light and dark pictures | `wiki/markdown.js`, `scripts/wiki_tags.js` |
| The keys a page names, as the reader's computer has them | `wiki/keys.js` |
| The sidebar, from the tables of `LANES.md`, `TAGS.md` and `DEVELOPERS.md` | `wiki/sidebar.js` |
| The look, from the editor's (`css-lanes/05_theme.css`) | `wiki/src/styles/lane-studio.css` |
| The top of a page, and the header's links | `wiki/src/components/` |
| The check of every link, and the server's settings (`.htaccess`) | `wiki/finish.js` |
| Pictures of the editor | `scripts/wiki_pictures.js`, from the list in `scripts/wiki_pictures.json` |
| Mermaid diagrams, and roads drawn from `tags` blocks | `scripts/wiki_diagrams.js`, `scripts/tag_diagrams.js` |
| Publishing | The **Publish the wiki** workflow: on changes to `docs/` or `wiki/` on main, by hand, or from the deploy |

Publishing uses the website's FTP account and touches only the files it uploaded itself (`.ftp-deploy-wiki-state.json`).

## Try it

```sh
npm ci && npm ci --prefix wiki    # once, and again when the packages change
npx playwright-core install chromium    # once: it draws the diagrams
npm run wiki                      # at http://localhost:4321/wiki/, following each change
npm run wiki:build                # into wiki/dist/, as it is published
```

- The build stops at a broken link, heading or picture, and at an example with a tag the OpenStreetMap wiki doesn't have.
- Started by Claude Code, the preview stays on in the background: `npm run wiki -- stop` ends it.
- The search works only in the built site: `npm --prefix wiki run preview` shows that.
- Start it again to see a new Mermaid diagram.
- `npm run wiki:pictures` takes the guide's pictures again on a built checkout; `-- --only lanes,signs` takes some.

## The pictures stay as the editor is

Each deploy of the editor takes the guide's pictures again, and opens a pull request with those that changed. Look at them and
merge it.

## The monthly check of the OpenStreetMap wiki

The **Check the OpenStreetMap wiki** workflow runs early on the 1st of each month, or by hand (`scripts/wiki_check.js`):

| Reads | For |
| --- | --- |
| The pages of every tag Lane Studio draws, and the lane pages | The tags, values, statuses and examples that changed since the last check (`docs/tags/wiki-revisions.json`) |
| The proposals whose tags it offers | A change of status |
| taginfo's counts for the lane keys | A value mapped 1,000 times that isn't drawn, a documented one going out of use |
| The lane pages' examples | Test cases (`test/spec/lanes/fixtures/tags/wiki_lanes.json`) |

It opens an issue labelled `tagging change` for each lane page whose tags changed, and one pull request with the
[report](../tags/Wiki-Check.md), Tag coverage read afresh and the examples. To finish it:

1. In the report, replace each **To look at** with what Lane Studio did about it, and close its issue.
2. If the examples' test fails, see that Lane Studio reads the new ones as their pages say, then run
   `LANES_WRITE_FIXTURES=1 npx vitest run test/spec/lanes/model/wiki_examples.ts`.
3. Merge it.

Both pull requests need **Settings → Actions → General → Allow GitHub Actions to create and approve pull requests**.

## Updating Starlight

In `wiki/`, run `npx @astrojs/upgrade`, then build it and look at a guide page, a tag page and the search, in both themes.
Its styles change between versions, and `lane-studio.css` sits on top of them.
