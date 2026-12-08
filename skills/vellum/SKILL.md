---
name: vellum
description: Use when adding Vellum (payload-vellum), visual editing in Payload's live preview, to a Payload 4 (or 3.90+) project, or when a site's blocks or fields aren't found on the page and need marking with blockAttributes and fieldAttributes. Covers installing the plugin, mounting the overlay on the preview route, checking what the overlay finds by content, data paths, and marking what it misses.
---

# Integrating Vellum into a Payload project

Vellum replaces a collection's live preview pane in Payload's admin. In the preview, editors click the page: text is typed in place, other fields open in a popover with Payload's own field, block and array rows get a toolbar (move, add after, duplicate, remove, drag). Every edit goes through Payload's document form; Vellum never writes documents.

An integration has two parts: the **plugin** in the Payload config and the **overlay** on the preview route. The overlay then finds the document's blocks and fields on the page by their content. A third part only where it doesn't: **data attributes** on the elements it misses. Do them in this order, and check each before going on.

## Before you start

Find out, and tell the user if anything is missing:

1. **Payload version.** `payload` and `@payloadcms/ui` must be `4.0.0-beta.12`, or 3.90 or later; Vellum reads the form markup of those versions. Payload 3 works but has no automated tests: say so. On Payload 3, suggest `reactStrictMode: false` in `next.config`. In `next dev`, StrictMode makes Payload 3's form undo block moves and can leave the preview behind its loader (see the README's Limits). With another version, stop and ask.
2. **Collections.** Which collections should be edited visually? Each needs live preview (`admin.livePreview.url` on the collection, or listed in the config's `admin.livePreview`) and should have drafts with autosave (`versions.drafts.autosave`). Without autosave the row toolbar shows moved rows only after a manual save; suggest starting with a collection that has it.
3. **Preview route.** Which frontend route does the live preview URL load, and how does it know it renders a draft (`draftMode()`, a `draft` flag, a separate route)? You need that boolean in step 4.
4. **Existing listener.** Search for `RefreshRouteOnSave` and `useLivePreview` (`@payloadcms/live-preview-react`). Note which routes mount it, and for which collections.
5. **Block rendering.** Find the component that maps a blocks field to components (often `RenderBlocks`), and any blocks that render blocks or arrays of their own. You need it only for blocks the overlay doesn't find.
6. **REST API.** Vellum's admin pane reads the document from Payload's REST API (`serverURL` plus `routes.api`, `/api` by default) with the editor's session. If the project moved it, disabled it or restricts reads beyond the admin's, tell the user: content matching then finds nothing.
7. **The project's own rules:** its `AGENTS.md`, lint and type checks, how it imports (path aliases, `.js` extensions).

## Step 1: install the package

```sh
pnpm add payload-vellum
```

Use the project's package manager.

- pnpm may report "Agent skills awaiting approval: payload-vellum". Approving is the user's decision; this guide is readable in `node_modules/payload-vellum/skills/vellum/SKILL.md` either way. If they want it: `pnpm approve --all` when it's the only package waiting (`pnpm permissions list` shows), else the user runs `pnpm approve` and picks it. pnpm records it under `permissions` in `pnpm-workspace.yaml` and links the skill into `.agents/skills/vellum` and `.claude/skills/vellum`; commit the `.gitignore` it writes in each folder, not the links.

**Unreleased changes,** only when the user asks for a version not on npm: build and pack it from its repository, keep the tarball inside the project, and install it from there.

```sh
# In the payload-vellum repository
pnpm install && pnpm build && pnpm pack --pack-destination <project>/vendor

# In the project
pnpm add ./vendor/payload-vellum-<version>.tgz
```

Don't `link:` the repository: its `exports` point at TypeScript sources. After a change to Vellum, repeat both commands. If the project's Dockerfile installs dependencies in a separate stage from `package.json` and the lockfile only, add `COPY vendor ./vendor` before its `pnpm install`. A tarball's skill approval doesn't match by name (`pnpm approve payload-vellum`): use `--all`.

## Step 2: the plugin

```ts
import { vellumPlugin } from 'payload-vellum'

plugins: [
  // ...the project's other plugins
  vellumPlugin({ collections: { pages: true } }),
],
```

Then regenerate the import map: `pnpm payload generate:importmap` (or the project's script for it). Check that the import map now contains `payload-vellum/client#VellumPreview`.

The plugin also merges Vellum's English and German admin texts into `i18n.translations`.

Only if the user asks for other colours or outline offsets: `appearance: { color, contrastColor, errorColor, lockedColor, offset: { text, other } }`, each optional (CSS colours; offsets in pixels, `text` for fields shown as text, `other` for blocks, rows, images and groups; defaults `4` and `0`). See the README's Appearance section.

## Step 3: the overlay

On the preview route of each enabled collection, in draft mode only, render the overlay **instead of** `RefreshRouteOnSave`:

```tsx
'use client'

import { useRouter } from 'next/navigation'
import { VellumOverlay } from 'payload-vellum/react'

export const VellumPreviewOverlay = () => {
  const router = useRouter()
  return <VellumOverlay refresh={() => router.refresh()} />
}
```

- Never mount both on one page. `RefreshRouteOnSave` refreshes on every autosave, also while the editor types on the page, and the cursor jumps; the overlay refreshes itself and holds back while typing.
- Keep `RefreshRouteOnSave` on routes of collections that aren't enabled: the overlay intercepts clicks and links, which Payload's own preview pane doesn't expect.
- Outside the admin's live preview the overlay does nothing, so a draft opened in a plain tab behaves as before.
- Frontend on another origin than the admin: pass `adminOrigin`.
- Not React: `createVellumOverlay({ refresh })` from `payload-vellum/overlay`; it returns a cleanup function.
- `matchContent={false}` turns content matching off: then only marked elements count. Leave it on unless the user asks.

## Step 4: see what the overlay finds

Open a document in the live preview (see step 6 for how) and list what the page has, in the preview frame's console:

```js
[...document.querySelectorAll('[data-vellum],[data-vellum-match]')].map((e) => `${e.dataset.vellum ?? e.dataset.vellumMatch} ${e.tagName}`)
```

`data-vellum-match` marks what the overlay found by content: each block and array row, and each field whose text, image, related title or rich text the page shows. Compare with the draft's data (`GET /api/<collection>/<id>?draft=true&depth=0`) and the page:

- **Expect misses** for values the page formats (dates, select labels, numbers), blocks without content of their own at the start or end of a list, a title shown only in the site's menu, two fields with the same text in one block, and content from other documents (leave that unmarked).
- **Check each block type at least once,** on a page that uses it. A block found one wrapper up on a page with a single block (`main`) is expected and harmless.
- **Found on the wrong element:** mark the right one (step 5). An attribute wins over a match.

If everything the user cares about is found, stop here and go to step 6.

## Step 5: mark what isn't found

```ts
import { blockAttributes, fieldAttributes } from 'payload-vellum/bindings'

blockAttributes(listPath, index, draft) // row `index` of a blocks or array field
fieldAttributes(path, draft)            // one field
```

Both return `{ 'data-vellum': path }`, or `{}` when the last argument is false. Spread them onto the element that already renders the row or field. They are plain functions, fine in server components.

### Data paths

The path is the field's place in the document's data, exactly as in its JSON:

- block and array rows add their index: `layout.2`, `layout.2.items.0`;
- groups and named tabs add their name: `hero.title`, `seo.description`;
- rows, collapsibles and unnamed tabs add nothing.

Check paths against the field config, not the UI: a field inside an unnamed tab of a block is `layout.2.heading`, not `layout.2.content.heading`.

### How to apply them

Mark only what step 4 showed missing or wrong; don't mark what the overlay already finds.

1. **Blocks.** A block that isn't found: if most aren't, mark them all in the block renderer with `blockAttributes('layout', index, draft)` (each block's outer element), and pass the row's path (`layout.${index}`) and `draft` down to the block components as props. Marked rows are taken as they are; the overlay still finds the fields inside them.
2. **Nested rows.** A block that renders blocks or an array marks those rows from its own path: ``blockAttributes(`${path}.items`, index, draft)``. Pass the nested row's path on in turn. A recursive renderer takes the list path as a prop instead of hard-coding `'layout'`.
3. **Fields.** Mark the elements that render a single field the overlay misses: ``fieldAttributes(`${path}.publishedOn`, draft)``. Typical: a formatted date, a badge that shows a select, a number. Inside a marked field the overlay finds nothing else, so mark the field's own element, not a wrapper around other fields.

### Rules for marking

- **Don't change the markup.** Spread the attributes onto existing elements. Add no wrappers, classes or styles; the site must render as before. Where a row or field has no element of its own in the component at hand (a nested block rendered straight into its parent's list), pass the attributes to its component as a prop (`vellum?: VellumAttributes`) and spread them onto its root element.
- **Public pages stay unmarked.** Always pass the draft boolean as `enabled`.
- **Typing on the page** works for text and textarea fields when one of the element's own text nodes shows exactly the field's value: `<h2>{heading}</h2>`, or `<a>{label} <Icon /></a>` (the value beside decoration). A value inside a template string (`` {`${label} →`} ``), a transformed value (upper-cased, truncated, formatted) or a value split across elements opens in a popover instead. That's fine; don't restructure components only to allow typing.
- **Rich text:** mark the element around the rendered rich text with the rich text field's path. Lexical opens in a popover. Payload's `RichText` component (`@payloadcms/richtext-lexical/react`) drops extra props, so a project's wrapper that forwards props to it doesn't help: the mark needs an element of the project's own around it, which only exists if it's already there or the user agrees to add one.
- **Keep indexes from the data.** A component that filters its rows before rendering them (unknown block types, hidden items) must still mark each row with its index in the data, not its position in the filtered list.
- **Accordions, tabs and stretched links** need nothing extra: a title under its button's `::after` or under a card's stretched link is clicked and typed into as if uncovered, and a click on the toggle beside it opens the item. A closed item's content isn't on the page until it's opened (Base UI's `keepMounted` renders it closed too).
- **Uploads, relationships, selects, dates, numbers:** mark the element that shows them (the `<img>`, the author's name, the badge, the `<time>`); a click opens the field in a popover.
- **Only the document's own data.** Content from another document (a related document's card, a header or footer global) can't be edited yet: leave it unmarked.

## Step 6: check

1. The project's type check, lint and build pass.
2. Start the app, log into the admin, open a document of an enabled collection and turn on live preview. Vellum's pane looks like Payload's; with breakpoints and zoom.
3. Hover blocks and fields: each gets an outline **labelled like the form**, such as `Hero › Heading`. **A label that stays a raw path (`layout.2.headline`) on a marked element means the path doesn't exist**: fix it.
4. Click a block: it's outlined with the row toolbar at its top right, and the form scrolls to its row.
5. Click a heading's text: the cursor is in the page; type a character, and it shows in the form field, then is autosaved. Escape ends typing.
6. Click an image or rich text: Payload's field opens in a popover next to it.
7. No errors in the browser console of the admin or the preview.

Every path the step 4 snippet lists must lead to a value or row in the draft's data.

## When something doesn't work

| Symptom | Likely cause |
|---|---|
| Payload's normal preview pane, or an import map error | Import map not regenerated, or the plugin doesn't name the collection |
| No outlines at all | Overlay not mounted on that route, or the page isn't in the admin's live preview; with attributes, `enabled` false (draft not detected) |
| Marked elements outlined, nothing found by content | The admin can't read the document from the REST API (moved, disabled, access), or `matchContent={false}` |
| A block or field isn't outlined | Not found by its content (see step 4): mark it |
| Outline on the wrong element | Found by content in the wrong place: mark the right element, the attribute wins |
| Outline labelled with a raw path | The path doesn't match the data: a missing or extra step (group, named tab, row index) |
| Click on text opens a popover instead of typing | The value isn't one of the element's own text nodes (template string, formatting), or the field isn't a text or textarea field, or the editor may not change it |
| Cursor jumps while typing | `RefreshRouteOnSave` still mounted next to the overlay |
| No row toolbar on a block | It's marked with `fieldAttributes` instead of `blockAttributes`, the path isn't a blocks or array row, or the field is read-only for the editor |
| Moved rows show late, or clicks wait for a few seconds after a row action | The collection has no autosave |
