---
name: free-llm-api-frontend-guide
description: Use whenever you create or edit UI, components, pages, or styles in this project.
---

# FreeLLMAPI frontend guide

## 1. Project overview

Work in `client/`, the Vite frontend of this Node/TypeScript monorepo. It uses React 19, TypeScript 6, Vite 6, Tailwind CSS 4, and Base UI primitives wrapped in `client/src/components/ui/`. Shared libraries include React Router 7, TanStack Query 5, Lucide icons, and the Geist variable fonts. `client/src/lib/utils.ts` exports `cn()` for combining and merging Tailwind classes.

This is a compact, data-dense API dashboard. Keep the UI restrained and scannable: reuse the shared controls and theme variables, and put secondary controls behind the existing disclosure patterns instead of adding visual layers. The fallback page, for example, starts with secondary routing options collapsed.

## 2. Folder structure

`client/src/`

- `App.tsx` — app providers, sticky navigation, content shell, and all routes. Add routes here.
- `main.tsx` — React entry point; imports `index.css` and mounts `App`.
- `index.css` — the only frontend stylesheet; Tailwind imports, font setup, theme variables, and base styles.
- `theme.tsx`, `theme-context.ts` — persisted system/light/dark theme.
- `pages/` — route-level screens. Add pages here using names such as `NewPage.tsx`.
- `components/` — shared feature components. Put feature-specific components in existing subfolders where they fit: `keys/` or `playground/`. Put generic primitives in `ui/`.
- `hooks/` — shared React hooks.
- `i18n/` — localization provider, locale config, and `locales/*.json` dictionaries.
- `lib/` — API client and pure helpers used across pages/components.
- `data/` — static frontend data, currently agent tool metadata.
- `assets/` — imported app assets.
- `*.test.ts` and `*.test.tsx` files are colocated with the code; there is no separate frontend test directory.

Do not create a new styling system or a parallel routing tree. Keep new UI in `client/src`; update `App.tsx` when a new route is needed.

## 3. Naming and code conventions

- Route pages use PascalCase filenames and default exports, for example `client/src/pages/KeysPage.tsx`. Most reusable component filenames are kebab-case and use named exports, for example `page-header.tsx` and `PageHeader`.
- Use TypeScript and explicitly type component props. Use the `@/` alias for imports from `client/src`.
- Use `useState` for local interactive state. Fetch server data with `useQuery`/`useMutation` and `apiFetch`; invalidate the relevant query keys after successful mutations.
- Compose styles with Tailwind classes. Use `cn()` when classes need conditional merging.
- Render user-facing text through `useI18n()` and `t('namespace.key')`. Add new translation keys to `client/src/i18n/locales/en.json` and keep every locale dictionary's keys and interpolation placeholders in sync; `client/scripts/check-i18n.mjs` enforces parity.
- Use existing component variants and props before adding one-off styling.

## 4. Design tokens

All global design tokens are in `client/src/index.css`. Use these variables rather than inventing a general UI palette.

| Token group | Light | Dark |
| --- | --- | --- |
| Background / foreground | `--background: oklch(0.995 0 0)` / `--foreground: oklch(0.18 0 0)` | `oklch(0.135 0 0)` / `oklch(0.98 0 0)` |
| Card and popover / foreground | `oklch(1 0 0)` / `oklch(0.18 0 0)` | `oklch(0.175 0 0)` / `oklch(0.98 0 0)` |
| Primary / foreground | `oklch(0.22 0 0)` / `oklch(0.98 0 0)` | `oklch(0.93 0 0)` / `oklch(0.18 0 0)` |
| Secondary / foreground | `oklch(0.97 0 0)` / `oklch(0.22 0 0)` | `oklch(0.24 0 0)` / `oklch(0.98 0 0)` |
| Muted / foreground | `oklch(0.97 0 0)` / `oklch(0.52 0 0)` | `oklch(0.22 0 0)` / `oklch(0.68 0 0)` |
| Accent / foreground | `oklch(0.96 0 0)` / `oklch(0.22 0 0)` | `oklch(0.24 0 0)` / `oklch(0.98 0 0)` |
| Destructive | `oklch(0.577 0.245 27.325)` | `oklch(0.704 0.191 22.216)` |
| Border / input / ring | `oklch(0.92 0 0)` / `oklch(0.92 0 0)` / `oklch(0.55 0 0)` | `oklch(1 0 0 / 10%)` / `oklch(1 0 0 / 14%)` / `oklch(0.6 0 0)` |

The light chart tokens are `--chart-1..5: oklch(0.28 0 0), (0.45 0 0), (0.6 0 0), (0.75 0 0), (0.87 0 0)`; dark chart tokens are `0.92, 0.78, 0.6, 0.45, 0.32` with zero chroma and hue. Sidebar tokens follow the corresponding surface groups: light sidebar `0.98`, foreground `0.18`, primary `0.22`, accent `0.96`, border `0.92`, ring `0.55`; dark sidebar `0.175`, foreground `0.98`, primary `0.93`, accent `0.24`, border `oklch(1 0 0 / 10%)`, ring `0.6`. Sidebar primary/accent foregrounds match the main primary/accent foregrounds.

- Fonts: `'Geist Variable'` is sans/heading; `'Geist Mono Variable'` is monospace. Both are imported from `@fontsource-variable`. Code uses the mono stack.
- There are no project-specific font-size or spacing token files. Existing UI uses Tailwind sizes such as `text-xs`, `text-sm`, `text-base`, `text-lg`, `text-2xl`, plus explicit `text-[11px]` and `text-[10px]` in dense controls. Follow nearby components.
- `--radius: 0.5rem`. Derived radii are sm 4px, md 6px, lg 8px, xl 12px, 2xl 16px, 3xl 24px, and 4xl 32px.
- The standard page column is `max-w-6xl` (72rem) with `px-6 py-8`. Common primitives use 8px controls (`h-8`, `rounded-lg`), cards with `rounded-3xl`, and dialog padding `p-6`.
- No custom shadow variables are defined. Existing components use Tailwind shadow utilities; use the shared component instead of inventing a new shadow recipe.
- `client/src/lib/routing.ts` contains provider-brand colors for provider-specific display. Do not reuse those as the general UI palette.

## 5. Layout and navigation

`App.tsx` wraps the app in React Query, theme, i18n, BrowserRouter, and the auth gate. The header is sticky with a border and a centered `max-w-6xl` inner row. At `md` and wider it shows the full navigation; below `md` it uses a menu. There is no global sidebar or footer in the current shell.

Normal pages render in `mx-auto w-full max-w-6xl px-6 py-8`. `/playground` is the only full-bleed route: it fills the area below the header and owns its internal scrolling. Preserve that exception. Existing route families include models and model details, keys, agents, analytics/logs, premium, and playground; unknown paths use `NotFoundPage`. Use React Router links/navigation and add any new route in `App.tsx`. The project uses Tailwind `sm/md/lg/xl` responsive modifiers and has no custom breakpoint configuration.

## 6. Component patterns

- **Buttons:** use `Button` from `components/ui/button` with `default`, `outline`, `secondary`, `ghost`, `destructive`, or `link` variants and its existing sizes. Icon-only buttons need an accessible name.
  
  From `client/src/pages/KeysPage.tsx`:
  
  ```tsx
  <Button variant="outline" size="sm" onClick={() => setExportOpen(true)}>
    <Download className="size-3.5" />
    {t('keys.export')}
  </Button>
  ```

- **Inputs and forms:** use `Label`, `Input`/`Textarea`, and `FieldError`. Keep controlled values in local state. Mark invalid fields with `aria-invalid` and show errors after a submit attempt, as in `client/src/components/keys/add-key-form.tsx`.
  
  ```tsx
  <Label className="text-xs">{t('keys.accountId')}</Label>
  <Input
    value={accountId}
    onChange={e => setAccountId(e.target.value)}
    className="w-[200px] font-mono text-xs"
    aria-invalid={addAttempted && !!accountIdError}
  />
  {addAttempted && <FieldError error={accountIdError} />}
  ```

- **Cards and lists:** use `Card`, `CardHeader`, `CardTitle`, `CardDescription`, and `CardContent` from `components/ui/card`. `AgentsPage.tsx` is the real compact-card grid example (`sm:grid-cols-2 lg:grid-cols-3`); list items are mapped with stable React keys. There is no separate generic list primitive.
- **Cards and lists:** use `Card`, `CardHeader`, `CardTitle`, `CardDescription`, and `CardContent` from `components/ui/card`. `AgentsPage.tsx` maps the catalog into a responsive compact-card grid with stable keys:
  
  ```tsx
  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
    {toolCatalog.map(tool => {
      ...
      return (
        <Card key={tool.id} size="sm">
          <CardHeader>
            <CardTitle>{tool.name}</CardTitle>
            ...
          </CardHeader>
        </Card>
      )
    })}
  </div>
  ```
  
  There is no separate generic list primitive; map rows/cards with stable React keys.
- **Dialogs:** use `Dialog`/`DialogPopup` and `DialogTitle` from `components/ui/dialog`. The wrapper provides a centered, scrollable card, backdrop, focus management, Escape/outside close, and focus trapping for modal use. Keep dialog actions and close controls accessible. Example from `client/src/components/keys/add-key-dialog.tsx`:
  
  ```tsx
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogPopup maxWidth="max-w-3xl">
      <DialogTitle>{t('keys.addKey')}</DialogTitle>
      ...
    </DialogPopup>
  </Dialog>
  ```

- **Tables:** use the semantic `Table`, `TableHeader`, `TableBody`, `TableRow`, `TableHead`, and `TableCell` wrappers. `Table` supplies horizontal overflow; long lists commonly add a max-height vertical scroller. Excerpt from `client/src/pages/AnalyticsPage.tsx`:
  
  ```tsx
  <Table>
    <TableHeader>
      <TableRow>
        <TableHead className="pl-4">{t('common.provider')}</TableHead>
        ...
      </TableRow>
    </TableHeader>
    <TableBody>
      {errors.slice(0, 20).map((e) => (
        <TableRow key={e.id}>
          <TableCell className="pl-4 text-xs">{e.endpoint ?? e.platform}</TableCell>
          ...
        </TableRow>
      ))}
    </TableBody>
  </Table>
  ```
- **Empty/loading UI:** use `EmptyState` with a clear next action where possible; use `TableSkeleton` or `CardSkeleton` while loading. These patterns are used in `client/src/pages/FallbackPage.tsx` and `client/src/pages/EmbeddingsPage.tsx`.
- **Icons:** use Lucide icons at the small sizes used nearby (commonly `size-3.5` or `size-4`).

## 7. UX rules

- Keep loading, empty, and error states explicit. Some pages use skeletons; there is no universal page-level query-state component, so follow the neighboring page.
- `App.tsx` sends failed mutations to the global toast by default. Suppress that only when the same mutation displays its own error inline. Use `toast.success/error/info` for user feedback; success and info dismiss after five seconds, errors remain until dismissed.
- Use `EmptyState` for empty results, ideally with a next step. For route render crashes, the route error boundary shows retry/home actions.
- Validate client-side for quick feedback but leave server validation authoritative. Show field errors after touch/submit, pair invalid inputs with `aria-invalid` and, when useful, `aria-describedby`. Keep submit pending states visible and prevent duplicate submission.
- Use `useI18n` for interface copy. Preserve keyboard/focus behavior: shared buttons expose focus rings, dialogs manage focus, icon-only controls need `aria-label`, tabs expose tab roles/selection, and tables use semantic elements.

## 8. Do and don't

**Do**
- Reuse the existing UI primitives, theme variables, Tailwind classes, and nearby page composition.
- Use theme colors for general surfaces/status; keep provider-specific colors confined to their existing data-driven use.
- Keep secondary controls concise and progressively disclosed, matching the existing compact dashboard.
- Keep forms, dialogs, and tables keyboard accessible and localized.

**Don't**
- Add a UI, styling, icon, router, or state library for a pattern already covered by current dependencies.
- Add ad hoc general-purpose colors, type scales, spacing scales, radii, or shadows.
- Add complex animation or a new global navigation surface without a clear existing pattern to extend.
- Hard-code new user-visible strings in English or bypass the shared controls for one-off lookalikes.

## 9. Checklist

Before finishing UI work, verify:

- New files are in the right `client/src` folder and routes are registered in `App.tsx`.
- Existing primitives and theme tokens are used; the page fits the shared shell or the documented Playground exception.
- Light and dark themes, small screens, keyboard focus, and accessible names still work.
- Loading, empty, error, success, and validation feedback fit the interaction being added.
- Visible strings use translation keys and locale dictionaries retain key/placeholder parity.

