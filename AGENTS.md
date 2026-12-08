# payload-vellum

Open-source visual editor for Payload 4: a plugin that replaces the document's live preview pane with an editable preview linked to Payload's own form: a click on the page opens the field in the form. Payload `4.0.0-beta.12`, Next.js 16, React 19, pnpm.

## Start here

- `docs/status.md`: where work stands, the next step, how to run and check it. Update it when you stop.
- `docs/plan.md`: why Vellum exists, decisions, architecture, message protocol, package entries, phases and spike results. Update it when a decision changes.
- `README.md` (for developers) and `skills/vellum/SKILL.md` (for agents, shipped in the package): how to install and use Vellum in a project. Update both when the public API or the setup changes.
- Payload reference: the skill at `node_modules/payload/skills/payload/SKILL.md`, or https://payloadcms.com/llms-full.txt.

## Rules

- Public Payload APIs only: `payload` and the `@payloadcms/ui` entry points. Never deep-import `@payloadcms/ui/dist/...` or Payload's private server handlers. If something only works through an internal, write it up under Risks in `docs/plan.md` first.
- Admin components import nothing from `next/*`: Payload 4 can host its admin in TanStack Start.
- `bindings` and `overlay` import nothing, not even React or Payload: they run on any frontend. `react` may import React only.
- Every edit goes through Payload's document form (`useForm`, form actions). Vellum never writes documents itself.
- Field paths are data paths: groups and named tabs add a step, rows, collapsibles and unnamed tabs don't, and block and array rows add their index.
- Admin texts come in English and German, through the plugin's i18n translations.

## Commands

- `pnpm dev`: the dev app in `dev/`. Without a `DATABASE_URL` in `dev/.env` it runs on an in-memory MongoDB, seeded with a page and the user `dev@payloadcms.com` / `test`. The page's preview route is `dev/app/(frontend)/preview/pages/[id]/page.tsx`. `next dev` writes `dev/AGENTS.md`.
- `pnpm generate:importmap`, `pnpm generate:types`: after changing admin components or the dev schema.
- `pnpm lint`, `pnpm test:int` (vitest), `pnpm test:e2e` (Playwright).
