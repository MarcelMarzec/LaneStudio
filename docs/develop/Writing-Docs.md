---
title: Writing the docs
---

Every page in `docs/` is a page of [the wiki](Wiki.md), read by people who skim. `test/spec/lanes/docs.ts` checks what it can
of these rules.

## Few words

- **Cut every word that isn't needed.** Lead with what to do or what is drawn.
- **Prefer a table or a short list to a paragraph**, one fact per line. No history, repetition or asides.
- **Say it once**, and link to it from elsewhere.
- **Limits**, which the tests check: 1,300 words to a page, and 60 to a paragraph, list item or table cell. Only the Code map
  (2,500) and the pages scripts write are longer.

## Pages and links

- **Front matter first**: `title`, the page's heading (never a `# ` heading too), and `sidebar.label` for a shorter name in
  the sidebar.
- **A tree, three clicks deep**: front page, area, topic. A new page goes in `docs/guide/` or `docs/develop/` and is linked
  once from a table of its area's page (`LANES.md`, `DEVELOPERS.md`), which also puts it in the sidebar.
- **Links go down or across, never up**: the wiki shows the way back. No two pages link to each other, and **See also**
  has three links at most.
- **One page per area.** Split a page that covers more than one thing.

## A guide page

In this order, leaving out a heading only where there is nothing to say under it:

1. One sentence: what it is.
2. A picture.
3. `## How to use`: numbered steps, naming the tool and its key.
4. `## What's drawn`: each thing drawn, and the tag that draws it.
5. `## Tags`: a table of the tags, the status of each (Documented, Proposed or Deprecated), and what Lane Studio does with it.
6. `## Not drawn yet`.
7. `## See also`.

Front matter makes the box at the top of the page: `mode` (its mode and key), `zoom` (where it is drawn from), and the
lists `keys` and `wiki` (its pages on the OpenStreetMap wiki).

A warning or an aside goes between `:::note` and `:::` (or `:::tip`, `:::caution`), rarely more than one to a page.

## Tags

- Write a tag as code (`` `lanes=2` ``); the wiki links it to its page on the OpenStreetMap wiki.
- Use tags as that wiki documents them. Mark a proposed one **Proposed**. A deprecated one is listed as read, never
  written.
- An example is a block fenced as `tags`, one tag to a line, complete enough to copy. The wiki draws the road it makes,
  and the tests check that Lane Studio reads it without a warning and that every key in it is in Tag coverage.

  ````
  ```tags
  highway=primary
  lanes=3
  lanes:forward=2
  lanes:backward=1
  ```
  ````

## Pictures

- Pictures of the editor are taken by `npm run wiki:pictures`, never by hand: add one to `scripts/wiki_pictures.json`.
- They go in `docs/img/guide/`: `name.webp` for the map alone, or `name-light.webp` and `name-dark.webp` with the sidebar
  (`"themes": true`). Link the light one; the wiki swaps in the other.
- Every picture has alt text that says what it shows.
- A flow or a structure is a `mermaid` block, whose first line is `%% alt: ` and what it shows.

## The changelog

[Every commit adds a section](../RELEASING.md#every-commit). The what's new menu, the website and the wiki all read it, so keep to its
form: `# YY.MM.DDr#`, `##### 2026-Oct-21`, `#### Group`, then `* ` lines, each on one line, with only `code`, **bold** and
full `https://` links in them.
