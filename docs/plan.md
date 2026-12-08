# Vellum: plan

Vellum is an open-source visual editor for Payload 4. Editors click something on the page and edit it in Payload's own form next to it, or type straight into the page. They move, duplicate, delete or add blocks without leaving the preview.

Status: phases 0 to 4 work in the dev app (2026-12-04). Text is typed on the page, any other field (rich text, select, upload, relationship, date) opens in a popover with Payload's own field, the form scrolls to it, and the page follows the form as the editor scrolls it; errors and locks show on the page; blocks and array rows are moved, duplicated, removed and added from a toolbar on the page, and dragged by its grip. An e2e test covers it. Not ready for projects yet. Verified against Payload `4.0.0-beta.12`, Next.js 16.4.6 and React 19.3.1.

## Why

Payload announced a Visual Editor in 2024 ([payloadcms.com/enterprise/visual-editor](https://payloadcms.com/enterprise/visual-editor)). Its page still says "Coming Soon" and promises four things:

- point, click and edit text, styles and images;
- reorder page components;
- field-level access control;
- version control and an audit trail.

It will be enterprise only: Payload 4 lists `@payloadcms/plugin-visual-editing` and `@payloadcms/visual-editing` in `enterprisePackageNames` (`payload/dist/utilities/telemetry/getProjectContext.js`).

### Other projects

- **[payload-inplace](https://github.com/MiguelFranken/payload-inplace)** (MIT, 0.2.x) edits on the public website itself, and is polished: inline Lexical, a section catalogue with previews, reviewed publishing. The price is a heavy integration and a narrow runtime:
  - The host builds a protected route, a proxy rewrite, signed sessions and a separate import map, and bridges into Payload's private server-function handler.
  - It is pinned to exact Payload 3.94 versions and to Turbopack.
  - It needs Postgres for safe concurrent writes; MongoDB is a single-writer demo fallback.
  - Its frontend has to run on the same origin as the admin.
- **[payload-canvas](https://github.com/jon8800/payload-canvas)** is a page builder with its own layout model and Tailwind styling. It solves a different problem.
- **payload-puck** replaces Payload's blocks with Puck's data model.

### Where Vellum stands

Vellum lives inside Payload's own admin, in the document's live preview, and uses only Payload's public extension points. That gives it:

- **A small integration:** add the plugin and mount one overlay component in preview mode. The overlay finds the blocks and fields by their content; data attributes mark what it can't find.
- **Any database** Payload supports. Payload's document locking prevents conflicting edits.
- **Any frontend:** any origin and any framework. The page side is plain DOM, and the React helpers only make it shorter to write.
- **No version-pinned internals.** It follows Payload's public API from release to release.

The trade-off: editing happens in the admin's preview pane, not at the page's public URL.

## Decisions

| Decision | Choice |
|---|---|
| Distribution | Separate package, `payload-vellum`, MIT |
| Where editing happens | Payload's admin, in the live preview of the document's edit view |
| Editing surface | On the page. A click on a text or textarea field puts the cursor in the page (decided 2026-12-03). A click on any other field opens Payload's own field in a popover next to the element (decided 2026-12-04, ahead of phase 3). The form next to the page scrolls to the field either way; a click on a whole block opens its row there |
| Structure on the page | A toolbar on the selected row, or on the row around the selected field: move up, move down, add after, duplicate, remove, as Payload's row menu offers them and in its words, except "Add After" for Payload's "Add Below": the next row may come to the right (2026-12-04). Adding a block opens Payload's `BlocksDrawer` (decided 2026-12-04). The toolbar's grip drags the row to another place in its list (2026-12-04): the row follows the pointer and the other rows make room, as in a sortable list, with no library (2026-12-07) |
| First target | Collections with a blocks field (pages). Globals and other collections later |
| Linking page to field | Content matching: the overlay finds rows and fields by what they show, from what the admin says each field shows (decided 2026-12-07, after a spike; before, explicit data attributes only). The project's own data attributes win where both exist, and mark what matching can't find. Hidden markers in text ("stega") only as a later opt-in |
| Rendering | The frontend keeps rendering on the server: autosave, then refresh. Client-side `useLivePreview` frontends are supported too |
| Admin code | `payload` and `@payloadcms/ui` only, never `next/*`: Payload 4 can also host the admin in TanStack Start |
| Appearance | Set in the plugin (`appearance`): the overlay's colours, and how far outlines stand off their element, apart for fields shown as text (`offset.text`, default 4px: the outline keeps clear of the letters) and for everything else (`offset.other`, default 0: blocks, rows and images are outlined where they end, no double lines between neighbours). Decided 2026-12-08. The plugin hands it to the pane as `clientProps`, a public Payload API in 3.90 and 4 |

**Why no separate side column:** the spike also showed the selected field in a column between the form and the page. Next to the form it only repeated what the form already showed, so it was dropped on 2026-12-02. In Payload's expanded preview, where the form is hidden, a click on the page brings the form back.

**Why no drag-and-drop library:** dnd-kit (`@dnd-kit/core`, `/sortable`, `/modifiers`), which Payload's form uses for its rows, was considered on 2026-12-07 and turned down. Its sortable lists are React hooks inside the components that render each item, but the page's rows are rendered by the site, not by Vellum. The overlay must also run on any frontend without dependencies. Vellum does what its sortable strategies do instead: it measures the rows when the drag starts and shifts them with CSS `translate`, and it keeps the dragged row within its list, as `restrictToParentElement` does.

**Why content matching:** marking every component was most of an integration, and every new block needed it again. Codemods were considered and turned down: they would edit the project's components, which differ from site to site. A spike on 2026-12-07 found a real site's blocks and fields by their content alone, none in the wrong block (see [Content matching](#content-matching-2026-12-07)). What it can't find, attributes mark: a block with no content of its own that isn't between two found ones, a value the page formats (a date, a select's label), content from other documents.

**Why not stega:** stega hides invisible characters in strings, as Vercel Content Link, DatoCMS and Sanity do. They break string comparisons, slugs, URLs and select values. They also can't mark images, blocks or rich text. Content matching finds those without touching the content, and attributes are predictable where it doesn't.

## How it works

```
Admin: document edit view                        Frontend: iframe in preview mode
┌───────────────────────────────────┐ postMessage ┌───────────────────────────────┐
│ Payload <Form>                    │◄───────────►│ Vellum overlay                │
│  ├ Payload's fields: opened and   │ select,edit │  outlines, labels, toolbar    │
│  │ focused from the page          │ move,insert │  inline text editing          │
│  └ Vellum preview pane            │────────────►│  elements found by content,   │
│     ├ Payload's LivePreviewWindow │ show,content│  or marked with data-vellum   │
│     └ message bridge              │ text patches└───────────────────────────────┘
└───────────────────────────────────┘
   autosave (draft) ──► revalidate ──► refresh in the iframe
```

### Payload extension points (verified on 4.0.0-beta.12)

- **Our preview pane:** `admin.components.views.edit.livePreview.Component` on a collection or global. It replaces Payload's preview pane (`@payloadcms/ui/dist/views/Document/renderDocumentSlots.js`) and renders inside the document's `<Form>` (`@payloadcms/ui/dist/views/Edit/index.js`). So the pane can read all form state and dispatch form actions.
- **Public exports from `@payloadcms/ui`:**
  - `LivePreviewWindow`, `useLivePreviewContext` (gives the iframe ref and the breakpoint)
  - `RenderFields`, `BlocksDrawer`, `useDocumentDrawer`
  - `useForm`, `useFormFields`, `useAllFormFields`, `FieldPathContext`
- **Form actions** for structure edits: `ADD_ROW`, `DUPLICATE_ROW`, `MOVE_ROW`, `REMOVE_ROW`, `REPLACE_ROW`, `SET_ROW_COLLAPSED`, `SET_ALL_ROWS_COLLAPSED`, `UPDATE`. Through `useForm()` these are `addFieldRow`, `moveFieldRow`, `removeFieldRow` and `dispatchFields`.
- **How Payload renders a block's fields:** `RenderFields({ fields, parentPath: 'layout.2', parentSchemaPath, parentIndexPath: '', permissions, readOnly })`. Vellum's `resolvePath` computes the same props, so a later popover could render any field the way the form does.
- **Shared blocks:** a block can be defined inline or referenced by slug from `config.blocksMap`.
- **What Payload's preview window already sends the iframe:** `payload-live-preview` with the form data on every change, and `payload-document-event` after a save.

### Admin side

The plugin installs Vellum's preview pane on each enabled collection or global. The pane does two things:

1. **Wraps Payload's `LivePreviewWindow`.** Breakpoints, zoom and the pop-out window keep working.
2. **Runs the message bridge** with the overlay in the iframe.
   - A click on the page opens the field in a popover next to the element (`src/admin/FieldPopover.tsx`), unless it is typed on the page. The popover renders Payload's `RenderFields` with the props the form passes (`resolvePath`), so the field shows with everything the project configured: custom field components, conditions, validation, access, localisation. It writes to the same form state as the form's copy.
   - The form scrolls to the field too: it switches tabs, expands collapsed rows and highlights the field. A click on a whole block, or in Payload's pop-out window, puts the cursor in the form instead.
   - Focusing a field in the form outlines it on the page.
   - The page follows the form as the editor scrolls it (`src/admin/useScrollSync.ts`). Of the fields and rows the page marks, the innermost one across the line a third of the way down the form's view is shown at the same height of the page's view, at the same point within it: a third of the way through the field in the form, a third of the way through its element on the page. Only the editor's own scrolling counts (wheel, touch, scroll keys, the scrollbar): the form scrolling to a field after a click on the page leaves the page where it is.
   - It tells the page what the document shows, when the overlay asks for it in `vellum:ready` (`src/admin/content.ts`, `src/admin/usePageContent.ts`): every block and array row's path, and for each field the page may show what to look for. A text's value, a rich text's text runs, its blocks' labels and its images' file names, an upload's file names (its image sizes' too), a related document's title (its collection's `useAsTitle`). It reads the document as the page renders it, through Payload's REST API with the editor's session: the latest draft, depth 1, and the fallback locale's values where a localized field is empty. Payload's form has neither the related documents nor the fallbacks, and without the fallbacks the spike's German, French and Dutch pages lost half their blocks. It reads again after every save (`useDocumentEvents`), also another document's, whose title the page may show. Fields the form hides (a failing condition, `admin.hidden`, `admin.disabled`) are left out.
   - Row actions from the page's toolbar go through the form as Payload's row menu does them (`src/admin/useRowActions.tsx`): `moveFieldRow`, `DUPLICATE_ROW` with `setModified`, `removeFieldRow`, `addFieldRow`. Adding a block opens Payload's `BlocksDrawer`, with the project's block images, groups and `filterOptions`; Payload builds the new row, defaults included. Which actions a row offers is decided as the row menu decides it (`src/admin/rows.ts`): moving when the field is sortable and the row isn't at that end, adding and duplicating below `maxRows`, nothing when the field is read-only, and nothing while one of its rows is loading (Payload builds a new row's fields on the server; their arrival would undo an action taken meanwhile). Afterwards the form scrolls to the moved, copied or new row. A row dragged on the page is moved with `moveFieldRow` too, if the row menu would move it and the new index is another row's.

Everything is saved through Payload's form, so the following come with it: validation, field-level access, autosave drafts, versions, scheduled publishing, document locking and localisation. Payload 4's `authorship` option records who saved each version.

### Frontend side

What a project does, in levels:

| Level | What the project does | What it gets |
|---|---|---|
| 0 | Nothing beyond mounting the overlay | Blocks, array rows and the fields that show text, images, a related title or rich text are found by their content: outlines, typing in place, popovers, the row toolbar |
| 1 | Where a block isn't found: `blockAttributes(path, index)` | That block can be clicked too, whatever its component renders inside, with the row toolbar |
| 2 | Where a field isn't found, or found on the wrong element: `fieldAttributes(path)` | Clicking straight to it: a formatted date, a select's badge |

The helpers return nothing outside preview mode, so public HTML stays clean. The overlay behaves as follows:

- **Preview mode only.** It mounts only there, and replaces Payload's `RefreshRouteOnSave` / `useLivePreview` listener, or wraps it.
- **Blocks and fields are found by their content** (`src/overlay/match.ts`), from what the admin sends (`vellum:content`), and marked with `data-vellum-match` (`src/overlay/marks.ts`). First the hits: text nodes that show a field's text exactly, else that contain it (a value with a space, or ten characters long), and elements whose `src`, `srcset`, `href`, `poster` or `style` name one of its files. Then the rows, list by list from the outside in, each within its parent row: a hit supports a row if, of the parent row's fields, only the row's own show it, and opposes it if none of them do; a row is the largest element around most of its supporting hits that holds no opposing one. Rows without hits between two found ones take the elements between them, if their number fits. Then the fields: their hits inside their outermost row and in no other row; fields outside any row only where the document's rows are, not in the site's menu. Where two fields claim an element, the one whose rows hold it more closely wins; rich text is the element around its text runs. A field wins over a row on the same element, and the project's `data-vellum` wins over both: marked rows are taken as they are, marked fields aren't searched for, and nothing else is found inside a marked field. Matching runs again when new content arrives and after the page changes, 50 ms after a change and at most every 200 ms, but not while text is typed on the page or a row is dragged. A mark stays where its path is no longer found while its element is still there and not another path's: text typed in the form shows on the page before the save sends the new content, and a value built into a longer text not even then. `matchContent: false` turns it off; the overlay then tells the admin so in `vellum:ready`, and the admin reads nothing.
- **Clicks select, links don't navigate.** An edit/interact switch keeps forms, filters and maps usable. A click on a link or button that covers a field (an accordion's title under its button's `::after`, a card's stretched link) selects the field under the pointer (`elementsFromPoint`), within the clicked row; only under links and buttons, so a section's content doesn't make its background image the only thing a click can reach. A toggle (`aria-expanded`, `<summary>`, a tab) whose click selects its row, not a field in it, still toggles: an accordion's items open beside their titles, so their text can be edited.
- **Plain-text fields are edited in place.** A click on a text or textarea field puts the cursor right there, when exactly one of the element's own text nodes shows the field's value. That node may stand alone or beside decoration: React renders `{label} →` as two text nodes and `{title}{badge}` as a text node and the badge. Alone, the element itself becomes editable; beside decoration, the value's node is wrapped in a `<vellum-text>` element while it is typed into and handed back afterwards, so the decoration stays put. Anything else (a value built into one string, `` `${label} →` ``, a value shown twice, an empty element) opens in the form. Each keystroke goes into Payload's form, so autosave saves it. While an element is being edited, and until its last edit is saved, the page's refresh is held back so the cursor doesn't jump. Enter ends typing in a text field; a textarea takes line breaks. Escape or a click elsewhere ends typing. A word double-clicked or a range dragged across before typing starts stays selected. Keys stay in the text: the overlay stops them there, so the page doesn't act on them (an accordion button's arrows, Home and End; a site's shortcuts). While the text is typed into, links and buttons over it (`elementsFromPoint` at its lines) let the pointer through, with `pointer-events: none`, and the text takes it again (`auto`), so clicks and drags reach it; their inline styles come back afterwards.
- **Typing in the form shows on the page at once.** Payload's preview window already sends the form's data with every change (`payload-live-preview`). An element with exactly one text node of its own showing a field's previous value gets the new value written into that node, decorated or not; the refresh after the next save confirms it. A refresh that renders an older save gets the newer value written back before the browser paints. Values built into one string wait for the refresh, and so do values in rows that moved or were added or removed: the row ids on the way to a value must be the same in both data. Vellum never adds text nodes: React renders none for an empty string beside siblings, and would add its own.
- **Rows are changed from a toolbar.** The selected row, or the row around the selected field, gets a toolbar at the top right of its outline: move up, move down, add after, duplicate, remove, named in the editor's language. Buttons the row menu wouldn't offer are disabled. Its grip drags the row within its list, as Payload's form drags rows (`src/overlay/rowDrag.ts`). The page shows the result before the drop: the row follows the pointer within its list's bounds, lifted (above the other rows, with an outline and a shadow, and the colour behind it if it has no background of its own), and the other rows glide aside to where the drop would put them. Down a list, the row passes another once its leading edge passes that row's middle, and the rows are stacked again with the list's gaps. Across (a grid of cards), it takes the place whose middle is nearest its own, and each row takes the box of its new place. The rows are measured when the drag starts and shifted with CSS `translate`, added to the site's own `translate`. The site's own inline styles come back afterwards. Let go, the row glides into its place, and the rows stay there until the refreshed page shows them so: their shift goes in the same frame, so nothing jumps. If the admin doesn't move the row, they glide back after a second. The toolbar fades out while dragging; the selection's outline and label follow the row. Near the top or bottom of the view the page scrolls along. Escape cancels. The grip works where the row may move up or down. The page shows the new rows only after the save and the refresh; until then its paths name other rows than the form's, so clicks wait and the selection shows nothing, at most five seconds. Then the moved, copied or new row is selected.
- **Errors and locks show on the page.** Once the form has been submitted, as Payload's form shows errors then, every element of a field with a validation error gets a red outline, and its label carries the error in the editor's language: `Hero › Heading · This field is required.` A field the editor may not change gets a grey outline with a lock in its label, so it's clear why a click opens it in the form instead of typing.
- **It re-reads the page on every DOM change,** and finds the rows and fields again, so frontends that render on the client work too.

Content that comes from another document (related-document cards, header, footer) carries that document's identity. Clicking it opens the document in Payload's document drawer.

### Paths

A field's path is its position in the document's data, which is also its path in Payload's form:
- groups and named tabs add a step to the path;
- rows, collapsibles and unnamed tabs don't;
- blocks and array rows add their index.

So any nesting works without special cases, for example blocks inside blocks or arrays inside groups.

Attributes carry the path relative to the document. Content from another document is prefixed with that document: `collection:id:` or `global:slug:`.

Rich text is selected as one field. Blocks inside Lexical aren't form fields; opening them directly is later work.

### Message protocol (draft)

The iframe sends to the admin:
- `vellum:ready { version, matchContent }`: with `matchContent`, the overlay finds rows and fields by their content and needs `vellum:content`
- `vellum:paths { paths }`: every path marked on the page, when they change and after each save
- `vellum:hover { path }`, `vellum:select { doc, path, rect, texts?, caret? }`: `rect` is where the element is in the page; `texts` are the element's own text nodes, in order; `caret` is the text around the click in the element, 40 characters either side, whitespace left out, and with `selected` the text the editor selected there
- `vellum:rect { path, rect }`: the selected element moved (scrolling, a refresh), or is gone; a popover follows it
- `vellum:deselect`: a click on the page outside any marked element
- `vellum:input { path, value }`: text typed on the page
- `vellum:row { path, action }`: a row action chosen on the page's toolbar: `moveUp`, `moveDown`, `add`, `duplicate` or `remove`
- `vellum:move { path, to }`: a row dragged on the page to index `to` of its list

The admin sends to the iframe:
- `vellum:init { doc }`
- `vellum:content { content }`: what the document shows, `{ rows, fields }`, as the page renders it (see the admin side); after each save, and again when an overlay is ready
- `vellum:state { errors, readOnly, rows }`: for the page's paths, validation errors by path (once the form is submitted), the paths the editor may not change, and the actions each row offers; sent when any changes (row counts included) and after each `vellum:paths`
- `vellum:labels { labels, actions, text }`: a label for each path, a name for each row action and the toolbar's grip, in the editor's language, and the paths of fields the page shows as text (their outlines stand `offset.text` off)
- `vellum:appearance { appearance }`: the plugin's colours and offsets, defaults filled in; sent when the overlay is ready and with every `vellum:labels`, in case the overlay started before the pane listened
- `vellum:edit { path, multiline, text }`: the clicked element may be typed into; `text` is the index of the value's node in `texts`
- `vellum:stop { path, value }`: stop typing and show `value` again; the form refused the edit
- `vellum:show { path, scroll?, afterRefresh? }`: outline a field, or nothing. Sent when a field is focused in the form, and after a row action with `afterRefresh`: the page shows the row there only once it has refreshed after the next save.
- `vellum:scroll { path, fraction }`: the editor scrolled the form; scroll the page so that `fraction` of the way through the path's element lies a third of the way down the view

Built so far: `vellum:ready`, `vellum:paths`, `vellum:select`, `vellum:rect`, `vellum:deselect`, `vellum:input`, `vellum:row`, `vellum:move`, `vellum:content`, `vellum:labels`, `vellum:appearance`, `vellum:state`, `vellum:edit`, `vellum:stop`, `vellum:show` and `vellum:scroll` (`src/protocol.ts`).

**Popovers** render into the admin's `document.body`, inside the form's React context, at the element's place: the iframe's position plus the element's `rect`, times Payload's zoom. Below the element when there is room in the preview, else above, always within it; it follows the page's `vellum:rect` and the admin's scrolling. The cursor goes into the field, at the letter clicked: the page sends the text around the click (`caret`, from `caretPositionFromPoint`), and the popover looks it up in what the field lets the editor type into, Lexical's editable text and the field's text inputs (a text field's, a Lexical block's), by the most characters matching before and after it (`src/admin/caret.ts`). Whitespace doesn't count: the page and Lexical space paragraphs differently. Lexical reads the browser's selection, as after a click. Text selected on the page (a double-clicked word, a range dragged across) is selected in the field where it shows the same text; elsewhere the cursor goes to where it starts. Where too little matches (the page shows something else there), the cursor goes to the field's start. Until the field has rendered the popover holds the cursor, so Escape works; Payload loads Lexical lazily, which takes seconds the first time on a dev server. A click in Payload's pop-out window puts the cursor at the letter clicked in the form's field the same way. Escape closes it, after the field's own menus take theirs: Lexical takes the first Escape, as in Payload's drawers. A click in the form, or on nothing in particular on the page, closes it too; Payload's menus and drawers, which open outside the form, leave it open. A drawer opened from the popover (an upload's, a relationship's) lies above it and takes its own Escape, and focusing a field in it doesn't outline anything on the page: its fields aren't the document's.

A popover is as wide as its field needs, within the preview: 760 px for rich text, 640 px for fields that hold a document card or other fields (upload, relationship, array, blocks, group, JSON, code), 480 px for the rest. It grows with its field and scrolls only when the field is taller than the preview; otherwise the field's menus (Lexical's slash menu, a select's options) hang out of it instead of being cut off. A rich text editor starts 14rem tall.

**Read-only** is decided as Payload's form decides it, from config and permissions, so it holds for fields the form hasn't rendered (a collapsed row, another tab, the expanded preview). `resolvePath` carries it down the path: a container's `admin.readOnly` holds for its fields unless one says `readOnly: false`, and a named field without access for the operation (`getFieldPermissions` from `payload/shared`, on `docPermissions.fields`) is read-only. Groups, arrays and named tabs hand their `fields` permissions on, block rows their block's. A locked or read-only document, or no permission to save, makes every field read-only.

**Instant patches** need no message of their own: the overlay reads Payload's `payload-live-preview` data, which Payload sends the iframe and the pop-out window on every form change.

**Typing on the page** is allowed in two steps. On the click, the admin checks the field config and value: a text field with one value or a textarea, not read-only (see above), whose form value equals one of the element's own texts; the form isn't disabled and the user may save. Then it reveals the field in the form and checks Payload's own input: field access, read-only and locks all show there as a disabled or read-only input. Only then does it send `vellum:edit`, and only if the cursor is still in the preview: an editor who clicked into the form meanwhile keeps it there. Each `vellum:input` is checked the same way before it goes into the form (`UPDATE` and `setModified`, as a field's own `setValue` does).

**Labels on the page** come from the admin, because only the admin has the field config, the form state (which block is at `layout.2`) and the editor's language. They are worded as Payload's form words them, the last three steps at most: `Card › Item 02 › Title`. Block rows, array rows, groups and named tabs are steps; rows, collapsibles and unnamed tabs aren't, as in paths. The overlay shows the path until the label arrives.

Each side accepts messages only from the other's origin. The admin knows the preview URL; the overlay is told the admin origin, or reads it from `document.referrer` and then checks it.

## Package layout

| Entry | Contents | May import |
|---|---|---|
| `payload-vellum` | The plugin: config, options, translations | `payload` |
| `payload-vellum/client` | Admin client components (preview pane, bridge), loaded through Payload's import map | `payload`, `@payloadcms/ui`, React |
| `payload-vellum/rsc` | Admin server components, if any | `payload`, `@payloadcms/ui` |
| `payload-vellum/bindings` | `blockAttributes`, `fieldAttributes`; plain functions, usable in server components | nothing |
| `payload-vellum/overlay` | The overlay in the iframe, without a framework | nothing |
| `payload-vellum/react` | `<VellumOverlay />` and helpers for React sites | React |

The dev app (`dev/`) is Payload's plugin-template app. It gets a test schema built to differ from a typical site:
- blocks inside blocks;
- arrays inside groups and named tabs;
- localised fields;
- shared blocks (`blocksMap`);
- custom field components;
- conditions;
- upload and relationship fields.

A real site (MongoDB, Next.js 16, server components) is the first outside user.

## Phases

0. **Spike: done 2026-12-02, go.** See [Spike results](#spike-results).
1. **Select and sync.** Working: block bindings, outlines labelled like the form in the editor's language, opening the field in the form with the cursor in it (rich text, collapsibles and tabs inside blocks included), outlining focused fields on the page, the Playwright e2e test (2026-12-03). The page scrolls along with the form: done 2026-12-04. Blocks and fields found by their content, attributes optional: done 2026-12-07.
2. **Text editing on the page**, for text and textarea fields. Rich text later.
   - Typing on the page: done 2026-12-03, see the frontend side above.
   - Instant patches: typing in the form shows on the page at once, before autosave and refresh: done 2026-12-03.
   - Validation errors and read-only fields (from `docPermissions`) shown on the page: done 2026-12-04.
   - Decorated text (`{label} →`, `{title}{badge}`) typed on the page and patched from the form: the value's own text node inside the marked element: done 2026-12-04.
3. **Structure**
   - Move, duplicate, remove and add after from a toolbar on the page, for block and array rows; adding a block through Payload's `BlocksDrawer`: done 2026-12-04.
   - Drag and drop of rows on the page, by the toolbar's grip: done 2026-12-04.
4. **Fields that can't be typed on the page** (images, styles, links, relationships, rich text): popovers next to the element, with Payload's own field: done 2026-12-04, brought ahead of phase 3. Uploads and relationships, with their drawers above the popover; a date, whose calendar hangs out of the popover; Lexical with an image and a block inside: done 2026-12-04.
5. **Beyond the open document**
   - Globals.
   - Content from other documents, through the document drawer.
   - Other collections.
6. **Hardening and release**
   - Unit tests (paths, protocol) and Playwright end-to-end tests.
   - English and German texts; keyboard use of the overlay.
   - Docs, then a 0.1 release.

## Spike results

Phase 0, 2026-12-02, in the dev app, driven with Playwright in Chrome. No console errors.

The spike also showed the selected field in a separate side column. That column was dropped afterwards (see [Decisions](#decisions)); what it showed about a second editor still applies to popovers.

### What works

- **The pane slot.** `views.edit.livePreview.Component` renders inside the document form. It is the only place Payload 4 reads that key. The `/preview` URL in its type comment is left over from Payload 3, and is a 404 with or without Vellum.
- **Page to admin.** A click on the page opens the field in the form. It switched from the SEO tab back to Content, expanded the collapsed block row, scrolled to the field, highlighted it and put the cursor in it. Rich text included. The page doesn't jump.
- **Admin to page.** Focusing a field in the form outlines it on the page.
- **Links stay put.** Link clicks in the page don't navigate; Alt-click does.
- **Payload's expanded preview.** A click on the page brings the form back and focuses the field.

### Answers to the open questions

1. **A second editor for a field is safe.** Two Lexical editors on one field stay in sync through the form state. Text typed in either shows in the other, on the page and in the saved draft. It stays contiguous both at typing speed and at zero delay, in every setup tested. Not yet tested:
   - undo history after the other editor changed the value.

   Lexical blocks and images mounted twice work (2026-12-04): a block's field edited in the popover shows in the form's copy and on the page, and an image swapped there through its drawer too.

   A second copy of a field also repeats its element ids (`field-…`), so id lookups must stay scoped to the form column, and labels' `for` attributes point at the first match.
2. **Opening a field's parents.**
   - Rows open through `SET_ROW_COLLAPSED`.
   - Tabs only by clicking their button: the active tab is local state, and button ids come from `useId`. Worth asking Payload for a public way.
   - Collapsibles only by clicking their toggle, too: the open state is local state, saved as the user's preference. Payload renders a collapsible only after reading that preference, so Vellum waits for it (2026-12-03).
3. **Speed.** 340–350 ms from typing to the updated page, the same from either editor. The first edit after loading takes about 800 ms. Measured on the dev server (Turbopack, autosave interval 100 ms, in-memory MongoDB). That's fine for editing in the form. Typing on the page (phase 2) needs text patches in the page.
4. **Origins.**
   - The overlay takes the admin's origin from `document.referrer`; the pane takes the page's origin from Payload's preview URL, which Payload makes absolute.
   - Tested on one origin only.
   - Document identity isn't needed while there is one document; phase 5 needs it.

### Content matching (2026-12-07)

A second spike, before the decision to find blocks and fields by their content. The matcher (`src/overlay/match.ts`, as the overlay now runs it) ran on a production site (Payload 3.90, Next.js 16, 23 block types): 16 seeded pages in 4 locales, in Chrome, checked against the blocks the site's dev tools mark. A script in the site stood in for the admin's content; the spike's scripts need that site and aren't in this repository.

- **Blocks:** 444 of 448 right, 412 exactly and 32 one wrapper up (a page's single block grows to `main`); 2 found inside, 2 not found, none wrong. 158 rows without content of their own (spacers, grids filled on the client) were placed by order. Every nested row (532) was found.
- **Fields:** 1,584 of the 1,700 the pages show (93%), none in the wrong block; all rich text and images. Not found: page titles shown only in menus, slugs, related titles shown in several places.
- **Speed:** 2.4 ms per page (median), at most 10 ms.
- **Fallback values are needed.** Without the values localized pages fall back to, the German, French and Dutch pages lost half their blocks, and a lone block grew over the whole page (6 wrong).
- **Weak evidence must not decide.** A slug (`about`) is a word in running text too: a text found inside a longer one may support a row but never keep one out.

Built into the overlay the same day, and run again on the site with the result unchanged. The dev app has a second page rendered without attributes (`found-by-content`), covered by the e2e test.

### Details learned

- Payload 4 builds a block row's schema path as `schemaPath + slug`, without a dot (`…layoutcontent`). `resolvePath` copies this, and a second Lexical editor inside a block worked with it.
- Most fields carry `id="field-<path>"`, but the Lexical field carries `data-field-path` instead. `formDom.ts` reads both.
- Unnamed containers get synthetic path segments (`_index-1-0`) that named children strip. Resolving uses Payload's `getFieldPaths`, so `RenderFields` gets exactly the props Payload's own form passes.
- Fields render once they come near the viewport (`RenderIfInViewport`), and then stay mounted.
- Payload's autosave sends its PATCHes without waiting for the last one, and retries a request the form has moved past. A publish right after typing can have its validation errors dropped as a stale request; the e2e test waits for the autosave before publishing.
- The in-memory MongoDB runs as a one-member replica set. With three members, an election right after the start interrupted Payload's index builds ("operation was interrupted") in most vitest runs.
- In Chrome, a `plaintext-only` element with `white-space: pre-wrap` types Enter as a `\n` in the text. `execCommand('insertText', false, '\n')` inserts a `<div>` instead, and a `\n` inserted by hand at the end loses the caret.

## Risks

- **Payload 4 is beta.** Form internals and the pane slot can still change. Keep to public exports and test every Payload upgrade.
- **Payload 3 has no automated tests.** Vellum's peer range takes 3.90 and later (2026-12-08): every API it imports exists there, and what differs is handled (`blockReferences`, the admin CSS's variables, `general:dragToMove`, no expanded preview). It's only tried by hand, on one site; a Payload 3 test app was decided against for now. A change that touches Payload's form markup (`formDom.ts`) or a new import from Payload can break Payload 3 unnoticed.
- **Payload's enterprise editor could use the same slot.** That doesn't block Vellum; Payload's core is MIT.
- **React and in-place editing.** Server refreshes can reset what the user is typing, so they are held back while typing. React also keeps a reference to the text node it rendered when the text has siblings (`{title}{badge}`); clearing the text in Chrome replaces that node, and React would then update a detached one. Typing hands the original node back when it ends; the e2e test covers it. Decorated text is typed in a wrapper around React's node: React mustn't insert next to that node meanwhile, which it would only do in a refresh, and refreshes are held while typing.
- **Read-only mirrors Payload's form.** How permissions and `admin.readOnly` pass from a container to its fields is copied from Payload's `RenderFields`, `Group`, `Array`, `BlockRow` and `Tabs` (`src/admin/resolvePath.ts`); only `getFieldPermissions` is a public API. If Payload changes that cascade, the page could show a lock the form doesn't, or the reverse. The form still has the last word on typing: Vellum checks Payload's own input too, when it is rendered. Unit tests cover the cascade, the e2e test the slug.
- **Instant patches read Payload's live preview message** (`payload-live-preview` with `data`, from `LivePreviewWindow`). It is the protocol of Payload's client-side live preview, so it should stay, but its shape isn't promised. The e2e test covers it.
- **Typing on the page uses browser features:** `contenteditable="plaintext-only"` (Chrome, Safari, Firefox 136+) and the deprecated `execCommand('insertText')`, which only replaces line breaks pasted into a text field. Tested in Chrome only.
- **A second copy of a field.** A popover renders the field a second time beside the form's copy. Both write the same form state; the spike showed two Lexical editors stay in sync. The copy repeats element ids (`field-…`), so Vellum's lookups stay scoped to the form column. Lexical blocks and images inside both copies work; undo history across them is untested.
- **Row actions need autosave.** The page shows a row action after the save and the refresh. Without autosave it doesn't refresh until the editor saves, and its paths name the rows before the action while the form has the new ones: after five seconds clicks work again and may reach the wrong row. Payload's own live preview has the same lag without autosave.
- **Content matching can mark the wrong element.** It found none wrong on the spike's site, but that is one site. Where it does, the project marks the element with an attribute, which wins, or turns matching off (`matchContent: false`). Two fields with the same text in one row can't be told apart: neither is marked there. Between a save and the content read after it, the page's paths follow the last content. After a row action the REST read should mostly arrive before the refreshed page, a read being quicker than a render, but that isn't measured.
- **Content matching reads the REST API** at `serverURL` plus `routes.api`, with the editor's cookies. A project that moves or locks down its REST API gets no matches; attributes still work.
- **Interactive blocks** (forms, filters, maps) need the edit/interact switch.
- **Reading Payload's DOM.** Revealing fields relies on element ids and class names Payload doesn't promise (`src/admin/formDom.ts`): `field-<path>`, `<path>-row-<index>`, `tabs-field__tab-button`, `field-collapsible-<path>` with `collapsible__toggle`. Keep all such reads in that file; the e2e test (`dev/e2e.spec.ts`) covers them.
- **The document drawer (phase 5).** In 4.0.0-beta.12, `useDocumentDrawer` doesn't report when its drawer closes. A project using it patches `@payloadcms/ui` for it. Check whether it's fixed before building on it.
- **Naming.** Don't use Payload's name, logo or the `@payloadcms` scope as Vellum's brand. Describing it as "for Payload" is fine.
