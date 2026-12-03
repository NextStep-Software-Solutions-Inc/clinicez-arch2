# Clinic App Canonical UI Primitives (`@ui`)

All screens, modals, drawers, and feature components in `apps/clinic-app` MUST compose these cross-platform (iOS, Android, Web) primitives imported from `@ui` (`apps/clinic-app/components/ui/index.ts`) rather than building bespoke `<Pressable>` buttons, tabs, filter chips, or search inputs.

---

## Core Cross-Platform Design Rules

1. **Single-Line No-Wrap Controls**:
   - `Button`, `Chip`, `Badge`, and `Tabs` enforce single-line labels (`numberOfLines={1}`, `ellipsizeMode="tail"`) by default so controls never wrap into bulky multi-line shapes on narrow viewports or tight grids.
   - Always keep labels concise (1–3 words where possible) and wrap button/chip *containers* (`flexWrap: 'wrap'`) or scroll tab rails horizontally (`<ScrollView horizontal>`).
2. **Automatic Hover Tooltips on Truncation (`GlobalUiTooltip`)**:
   - `<GlobalUiTooltip />` is mounted once at the root in `App.tsx` (Web only; no-op on native).
   - Every canonical primitive registers `data-ui-tooltip` + `data-tooltip-trigger`.
   - Standard labeled controls use `trigger="auto"` (tooltip displays only when text actually clips horizontally, or adds context beyond visible text).
   - Icon-only controls and explicit `tooltip="..."` overrides use `trigger="always"`.
   - Native HTML `title` attributes are stashed during hover to avoid duplicate OS tooltips.
3. **Isolated Per-Button Loading & Disabled States (`useIsolatedActionState`)**:
   - Every async button (Export PDF, Export Excel, Print, row/card actions, modal action buttons) MUST maintain its own isolated busy key via `useIsolatedActionState()` (`hooks/useIsolatedActionState.ts`).
   - Clicking one button (e.g. `Export PDF`) must NEVER cause sibling buttons (`Print`, `Export Excel`, card exports, or other row actions) to enter loading or disabled state.
   ```tsx
   const { isBusy, runAction } = useIsolatedActionState();
   <Button
     title={isBusy('export-pdf') ? 'Exporting...' : 'Export PDF'}
     loading={isBusy('export-pdf')}
     disabled={isBusy('export-pdf')}
     onPress={() => runAction('export-pdf', () => handleExportPdf())}
   />
   ```
4. **Design Tokens, Dynamic Branding, Dark Mode & UI Density**:
   - Never hardcode hex/rgba colors, numeric `fontSize`, or numeric `borderRadius` outside `constants/` (enforced by `bun run lint:tokens`).
   - All primitives consume semantic `theme.colors.*` tokens and react automatically to Clinic Brand Color, Personal Accent Override, Dark Mode, and `useUiDensity()` (`100% / 85% / 70%`).

---

## Component Signatures, Variants & Sizes

### 1. `<Button />` (`components/ui/Button.tsx`)

> Single source of truth for all actionable triggers (`components/common/Button.tsx` is a compatibility re-export only).

```tsx
import { Button } from '@ui';

<Button
  title="Save vitals"
  variant="primary"   // Preferred core: 'primary' | 'secondary' | 'ghost' | 'danger' | 'success'
  size="sm"           // 'xs' | 'sm' | 'md' | 'lg'
  icon="check"
  rightIcon="chevronRight"
  iconOnly={false}
  loading={false}
  disabled={false}
  tooltip="Save patient vitals" // string | false (auto truncation tooltip by default)
  multiline={false}             // strictly opt-in for multi-line tiles
  onPress={handleSave}
/>
```

| Variant | Recommended Usage | Status |
|---|---|---|
| `primary` | Single focal call-to-action per section/modal | **Core** |
| `secondary` | Default neutral hairline surface (Export, Edit, Filter, Cancel) | **Core** |
| `ghost` | Borderless inline, toolbar, or `iconOnly` actions | **Core** |
| `danger` | High-stakes destructive / emergency actions (`Divert to ER`, `Void`) | **Core** |
| `success` | Explicit positive confirmation (`Mark Paid`, `Approve`) | **Core** |
| `dangerGhost` | Low-emphasis remove/cancel text action | **Core (quiet destructive)** |
| `primarySubtle`, `dangerSubtle` | Soft brand/danger tinted secondary emphasis | Optional |
| `outline`, `subtle`, `dangerOutline`, `successOutline` | Legacy screen compatibility (prefer `secondary` / `ghost` in new & migrated screens) | Legacy |

| Size | Min Height (100% density) | Typical Placement |
|---|---|---|
| `xs` | `28px` | Dense table rows, inline badge actions, compact modals |
| `sm` | `32px` | Toolbars, queue cards, filter bars, modal secondary actions |
| `md` | `40px` | Primary form submissions, modal primary CTAs, page headers |
| `lg` | `48px` | Full-width auth/onboarding or primary touch CTAs |

- `iconOnly`: renders a square `minHeight × minHeight` button with automatic tooltip from `tooltip ?? accessibilityLabel ?? title`.

---

### 2. `<Tabs />` (`components/ui/Tabs.tsx`)

> Single source of truth for all tab bars (`SegmentedControl` delegates to `<Tabs variant="segmented" />`).

```tsx
import { Tabs, type TabOption } from '@ui';

<Tabs<DashboardTab>
  variant="underline" // 'underline' | 'segmented' | 'pills'
  size="md"           // 'sm' | 'md' | 'lg'
  fullWidth={false}
  accessibilityLabel="Dashboard sections"
  value={activeTab}
  onChange={setActiveTab}
  options={[
    { value: 'QUEUE', label: 'Live queue', icon: 'clock', count: 12 },
    { value: 'ANALYTICS', label: 'Analytics', icon: 'chart' },
    { value: 'REPORTS', label: 'Reports', icon: 'file', badgeVariant: 'warning' },
  ]}
/>
```

| Variant | Visual Style | Recommended Usage |
|---|---|---|
| `underline` | Clean bottom hairline border + `2px` primary active underline (no box fill) | Top-level page/screen section tabs (Dashboard, Tools, Profile, Chart) |
| `segmented` | Subtle muted pill-rail track + crisp elevated surface active segment | Secondary sub-views, queue/list status strips, view switchers (`Cards / Table`), modal toggles |
| `pills` | Standalone trackless full-pill tabs with soft brand-tinted active state | Multi-mode workflow bars (Billing modes, Global Search categories) where a rail box feels heavy |

| Size | Height (`underline` / `segmented` & `pills`) | Typical Placement |
|---|---|---|
| `sm` | `32px` / `28px` | Dense filter bars, modal toggles, secondary sub-tabs |
| `md` | `36px` / `30–32px` | Default page sections & standard toolbars |
| `lg` | `42px` / `38px` | Prominent top-level navigation headers |

- `TabOption<T>` fields: `value`, `label`, `icon?`, `iconOnly?`, `count?`, `badgeVariant?: 'primary' | 'emergency' | 'warning' | 'neutral'`, `disabled?`, `tooltip?: string | false`, `testID?`.

---

### 3. `<Chip />` (`components/ui/Chip.tsx`)

> Single source of truth for all selectable filter chips, date preset pills, toggle chips, and multi-select quick picks (`settings/common.tsx` `Chip` and `ToolsUiHelpers.tsx` `FilterChip` delegate here).

```tsx
import { Chip } from '@ui';

<Chip
  label="Last 7 Days"
  active={preset === '7d'} // alias: `selected`
  tone="primary"           // 'primary' | 'neutral' | 'danger' | 'success' | 'warning' | 'info'
  size="sm"                // 'xs' | 'sm' | 'md'
  icon="check"
  rightIcon="close"
  count={14}
  meta="Default"
  dot={false}
  disabled={false}
  tooltip="Filter to the last 7 days"
  onPress={() => setPreset('7d')}
/>
```

| Size | Min Height (100% density) | Typical Placement |
|---|---|---|
| `xs` | `24px` | Pagination sizes (`10 / 20 / 50`), compact table tags |
| `sm` | `28px` | Filter rows, date presets, quick-pick observations, doctor filters |
| `md` | `32px` | Prominent category bars, touch-friendly selection grids |

- Uses a light brand-tinted active state (`primaryLight` fill + `primary` hairline border + `primaryDark` semibold label) rather than heavy solid dark blocks.

---

### 4. `<SearchBar />` (`components/ui/SearchBar.tsx`)

> Single source of truth for all inline search inputs. Eliminates redundant outer "Search..." labels and always includes a magnifying glass icon, focus ring, and one-click clear button (`×`) with `"Clear search"` tooltip.

```tsx
import { SearchBar } from '@ui';

<SearchBar
  value={query}
  onChangeText={setQuery}
  onClear={handleClear}
  placeholder="Search patient, ticket, diagnosis..."
  size="md"        // 'sm' (32px) | 'md' (40px)
  loading={false}
  disabled={false}
  rightSlot={null} // Optional trailing shortcut pill or scan trigger
/>
```

---

### 5. `<ThemedText />` (`components/ui/ThemedText.tsx`) & `<Badge />` (`components/ui/Badge.tsx`)

- **`<ThemedText />`**: Canonical typography primitive (`variant`: `title | h1 | h2 | h3 | body | bodyBold | small | smallBold | caption | captionBold | badge | mono`, `color`, `truncate?: boolean`, `tooltip?: string | false`).
  - Pass `truncate` on any single-line label, table cell, card header, or subtitle that could overflow — automatically applies `numberOfLines={1}`, `ellipsizeMode="tail"`, and registers full text with `<GlobalUiTooltip />` when clipped.
- **`<Badge />`**: Read-only status/urgency/category pill (`variant`: `routine | urgent | emergency | success | warning | info | purple | neutral | primary | outline`, `size`: `xs | sm | md`, `icon?`, `tooltip?: string | false`). Strictly single-line non-wrapping with auto hover tooltip when truncated.
- **`<ProgressBar />`**: Linear progress bar (`variant?: 'linear' | 'wavy' | 'shimmer'`, `progress: 0–100`, `color?`, `trackColor?`, `animated?`). Use `variant="wavy"` (Material 3 Expressive sine wave) or `variant="shimmer"` (calm light sheen sweep) for active live-shift indicators (`0 < progress < 100`, resting flat/still at `0%` or `100%`).
- **`<StatCard />`**: Canonical KPI metric card (`label`, `value`, `subtext?`, `icon?`, `trend?`, `valueColor?`, `compact?`, `animated?: boolean` defaulting to `true`, `animationDurationMs?: number` defaulting to `520`). Smoothly counts up numeric values (integers, currency strings like `₱3,040.00`, decimals like `4.1 min`, and percentages like `98.5%`) with `tabular-nums` alignment and ease-out cubic motion on mount and value updates, honors `prefers-reduced-motion`, and skips non-numeric codes/dates (`I10`, `—`, `2026-11-27`).

---

## Anti-Patterns (Do Not Introduce)

- Never hand-roll `<Pressable>` buttons, tabs, date triggers, or filter chips with local `StyleSheet` pill styles.
- Never use ALL-CAPS labels like `"ALL"` next to Title Case options (`"All"`).
- Never render redundant `"Apply Date"` / `"Apply Filter"` buttons when chip clicks and date picker selections already fetch immediately — use a compact `iconOnly` `ghost` refresh button if manual re-fetch is helpful.
- Never allow button, tab, badge, or chip text to wrap onto 2 lines in normal layouts.
