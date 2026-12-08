# Vellum

Visual editing for [Payload](https://payloadcms.com) 4 and 3.90+, inside the admin's live preview. Click text on the page and type right there; click anything else, rich text or an image or a select, and Payload's own field opens in a popover next to it. Move, duplicate, remove and add blocks from a toolbar on the page, or drag them by its grip; the page scrolls along with the form.

> **Status: proof of concept.** It works in the dev app and on a production site, and is ready to be tried in a project. Its automated tests run on Payload `4.0.0-beta.12` only. See [docs/plan.md](docs/plan.md) for the design and decisions, and [docs/status.md](docs/status.md) for where work stands.

## The idea

- **Inside Payload's admin.** Vellum replaces the document's live preview pane, using Payload's public extension point. Every edit goes through Payload's own form, so validation, field-level access, drafts, autosave, versions and document locking keep working.
- **Small integration.** Add the plugin and mount one overlay component on your preview route. The overlay finds your blocks and fields on the page by what they show; data attributes mark what it can't find.
- **Any database, any frontend.** No database-specific code. The page side is plain DOM, so it works on any origin and with any framework; React helpers are optional.

## Requirements

- **Payload `4.0.0-beta.12`**, with `@payloadcms/ui` of the same version. Vellum finds fields in Payload's form by the markup that version renders; other Payload 4 versions are untested.
- **Or Payload 3.90 or later**, with `@payloadcms/ui` of the same version: it works, tried by hand on 3.90 in one site, without automated tests. Payload 3 has no expanded preview, so neither has Vellum there.
- **Live preview** configured for each collection you enable: `admin.livePreview.url` on the collection, or the collection listed in the config's `admin.livePreview`.
- **Drafts with autosave** (`versions.drafts.autosave`) on those collections. Typing works without it, but the page shows moved, added and removed rows only after a save, and the row toolbar relies on autosave for that.
- **A preview route** that renders the draft: your page route in draft mode, or a route of its own. Vellum's overlay runs in it while Payload shows it in the live preview.
- **Payload's REST API** where the admin expects it (`serverURL` plus `routes.api`, `/api` by default), readable with the editor's session: Vellum reads the document there to find it on the page.
- React 19 for the React helpers. The dev app runs Next.js 16.

## Install

```sh
pnpm add payload-vellum
```

The package ships a guide for coding agents (below). pnpm may report "Agent skills awaiting approval: payload-vellum": approving it links the guide into the project's agent skills, `.agents/skills/vellum` and `.claude/skills/vellum`, each folder with a `.gitignore` pnpm keeps for the link. Approve it interactively with `pnpm approve`, or with `pnpm approve --all` when it's the only package waiting. pnpm records the approval in `pnpm-workspace.yaml` under `permissions`. Optional.

### Unreleased changes

To try changes that aren't on npm yet, build a package from this repository and install the file:

```sh
# In this repository
pnpm install
pnpm build
pnpm pack --pack-destination <folder>   # writes payload-vellum-<version>.tgz

# In your project: keep the file inside it (vendor/, say), so builds elsewhere find it
pnpm add ./vendor/payload-vellum-<version>.tgz
```

After every change to Vellum, build, pack, copy and run the same `pnpm add` again. Don't link the repository instead: its own `exports` point at the TypeScript sources, and only the packed package points at the build.

- A Docker build that installs dependencies in a stage of its own, from `package.json` and the lockfile only, needs the tarball's folder copied into that stage too (`COPY vendor ./vendor`).
- For a tarball, approving the agent guide by name (`pnpm approve payload-vellum`) leaves it waiting: use `pnpm approve --all` or `pnpm approve`. The approval is keyed `payload-vellum@file:vendor/payload-vellum-<version>.tgz`.

## Set up the admin

Add the plugin to your Payload config, naming the collections to edit visually:

```ts
import { vellumPlugin } from 'payload-vellum'

export default buildConfig({
  // ...
  plugins: [
    vellumPlugin({
      collections: { pages: true },
    }),
  ],
})
```

Then regenerate Payload's import map, which loads Vellum's preview pane:

```sh
pnpm payload generate:importmap
```

| Option | What it does |
|---|---|
| `collections` | `{ [slug]: true }` for each collection whose live preview becomes Vellum's |
| `globals` | The same for globals; untested so far |
| `appearance` | Colours and outline offsets of the overlay on the page (below) |
| `disabled` | Leaves the config untouched |

### Appearance

The outlines, labels and row toolbar on the page take their colours and offsets from `appearance`. Anything left out keeps the default:

```ts
vellumPlugin({
  collections: { pages: true },
  appearance: {
    color: '#2f6fed', // outlines, labels and the row toolbar
    contrastColor: '#ffffff', // text and icons on that colour
    errorColor: '#d93025', // fields with a validation error
    lockedColor: '#6b6b6b', // fields the editor may not change
    offset: { text: 4, other: 0 },
  },
})
```

Colours take any CSS colour. The offsets say how far an outline stands off its element, in pixels. `text` is for fields the page shows as text: text, textarea, rich text, numbers, dates, selects, a related document's title. The outline keeps clear of the letters, so they stay readable. `other` is for everything else: blocks and array rows (sections, cards), the row being dragged, images and groups. With `0` they're outlined where they end, and neighbouring sections share an edge instead of showing two lines.

The plugin also adds Vellum's own admin texts, in English and German, to Payload's translations; your config's own `i18n.translations` override them. Everything else Vellum shows, field labels and the row toolbar's names, comes from Payload and your config, in the editor's language.

## Set up the preview route

### 1. Mount the overlay

In React, render `<VellumOverlay />` on the preview route with your router's refresh. It replaces Payload's `RefreshRouteOnSave` (from `@payloadcms/live-preview-react`): render one of the two, not both.

```tsx
'use client'

import { useRouter } from 'next/navigation'
import { VellumOverlay } from 'payload-vellum/react'

export const PreviewOverlay = () => {
  const router = useRouter()
  return <VellumOverlay refresh={() => router.refresh()} />
}
```

The overlay refreshes the page after every save, as `RefreshRouteOnSave` does, but holds the refresh back while the editor types on the page, so the cursor doesn't jump. Outside Payload's live preview (no admin window around the page) it does nothing.

Without React, start it yourself: `createVellumOverlay({ refresh })` from `payload-vellum/overlay` returns a function that removes it again.

If the page runs on another origin than the admin, pass `adminOrigin` (`https://cms.example.com`); by default the overlay takes the origin of `document.referrer`.

### 2. Blocks and fields are found by their content

With the overlay mounted, open a document in the live preview: its blocks, array rows and fields are outlined already. Vellum's admin pane reads the document as the page renders it (the latest draft, the fallback locale's values where a localized field is empty) and tells the overlay what each field shows: a text's value, rich text's text and images, an upload's file names, a related document's title. The overlay finds those on the page and marks the elements with `data-vellum-match`:

- a block or array row is the largest element around its own content that holds no other row's;
- a field is the element that shows its text or file, within its row; rich text is the element around its text;
- rows with no content of their own (a spacer) are found between the rows around them.

It finds them again after every save and whenever the page changes. To turn it off, `<VellumOverlay matchContent={false} />` (`createVellumOverlay({ matchContent: false })`): then only marked elements count.

What it can't find: a value the page formats (a date, a select's label, a number), a block with no content of its own at the start or end of a list, a page title shown only in the site's menu, and two fields with the same text in one block. Mark those (step 3).

### 3. Mark what isn't found

An attribute carries the **data path** of a field or row, and wins over what the overlay found:

```tsx
import { blockAttributes, fieldAttributes } from 'payload-vellum/bindings'

{page.layout?.map((block, index) => (
  <section key={block.id} {...blockAttributes('layout', index, draft)}>
    <h2 {...fieldAttributes(`layout.${index}.heading`, draft)}>{block.heading}</h2>
  </section>
))}
```

- `blockAttributes(listPath, index, enabled)` marks the element that renders row `index` of a blocks or array field. A click selects the row and shows the row toolbar.
- `fieldAttributes(path, enabled)` marks the element that renders one field.
- `enabled` (default `true`): whether the page renders a draft preview. Pass it so public pages stay unmarked: the helpers then return no attributes. Both are plain functions, usable in server components.

Mark only what the overlay doesn't find, or finds on the wrong element. Inside a field you mark, the overlay finds nothing else.

**Paths are data paths**, as in the document's JSON and Payload's form:

- groups and named tabs add a step: `hero.title`, `seo.description`;
- rows, collapsibles and unnamed tabs add nothing;
- block and array rows add their index: `layout.2.items.0.title`.

So pass the row's path down to block components (`layout.2`) and build paths from it. A section block that holds blocks marks its own rows with `blockAttributes('layout.2.content', index, draft)`.

### 4. What a click does

| Element found or marked | A click |
|---|---|
| A text or textarea field whose element shows the value as its own text | Puts the cursor right there: the editor types on the page, into Payload's form |
| Any other field: rich text, upload, relationship, select, date, number, group… | Opens Payload's own field in a popover next to the element, with the cursor at the letter clicked where the field shows that text (rich text, a block's field inside it), or the text selected on the page selected |
| A block or array row | Selects it: outline and row toolbar (move, add after, duplicate, remove, drag) |

The form scrolls to the field either way. A field under a link or button that covers it counts as clicked, such as an accordion's title under its button's `::after` or a card's title under a stretched link. A click on a toggle (an accordion's button, a `<summary>`, a tab) beside such a field still opens and closes it, so a closed item's content can be reached. Typing on the page needs one of the element's own text nodes to show exactly the field's value: `<h2>{heading}</h2>`, or the value beside decoration, `<strong>{label} →</strong>` (React renders two text nodes). A value built into one string (`` {`${label} →`} ``), a formatted value or an empty element opens in a popover instead.

For rich text, mark the element around the rendered rich text: `fieldAttributes('layout.1.richText', draft)`. Lexical opens in the popover, with the blocks and images inside it. Payload's `RichText` component (`@payloadcms/richtext-lexical/react`) doesn't pass extra props on to its element, so the mark goes on an element of your own around it.

A component without an element of its own to mark, such as a nested block rendered straight into its parent's list, can take the attributes as a prop and spread them onto its root element.

### 5. Check it

Open a document in the admin and turn on live preview:

- hovering a block or field outlines it, labelled like the form: `Hero › Heading`;
- a click on its text puts the cursor there; a click on its image opens its upload field next to it;
- a click on a block shows the row toolbar;
- links don't navigate (Alt-click does).

To list what the page has, found and marked, run in the preview frame's console:

```js
[...document.querySelectorAll('[data-vellum],[data-vellum-match]')].map((e) => e.dataset.vellum ?? e.dataset.vellumMatch)
```

Fields the editor may not change get a grey outline with a lock. After a failed publish, fields with errors get a red outline with the message.

## Limits

- Tested with Payload `4.0.0-beta.12`, in Chrome only. Payload 3.90 tried by hand, not tested automatically.
- On Payload 3, set `reactStrictMode: false` in `next.config` while you develop. Otherwise, in `next dev`, a moved block can jump back in the form, saved or not, and the preview can stay behind Payload's loader. The same happens with Payload's own Move Up. StrictMode runs the admin's effects again when the admin shows again after it suspended, and Payload 3's form and preview don't survive that. Production builds don't run them again, and Payload 4 isn't affected.
- Content matching was measured on one real site (23 block types, 4 locales: 444 of 448 blocks found, none on another block's element) and runs in the dev app's tests; inside Vellum it is new.
- Content from other documents (a related document's card, a header global) can't be edited from the page yet.
- In Payload's pop-out preview window a click opens the field in the form, without popovers.
- Rows move only within their list.

## For coding agents

[skills/vellum/SKILL.md](skills/vellum/SKILL.md) guides an agent through integrating Vellum into a project: the steps above as tasks, the rules for paths, the mistakes to avoid and how to check the result. It ships in the package, at `node_modules/payload-vellum/skills/vellum/SKILL.md`.

## Developing Vellum

`pnpm dev` runs the dev app in `dev/`. See [AGENTS.md](AGENTS.md) and [docs/status.md](docs/status.md) for commands, tests and the state of the work.

## License

MIT. Vellum is an independent project and is not affiliated with Payload CMS.
