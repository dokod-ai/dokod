# @dokod/ui-system

Shared dokod UI design tokens, theme styles, icons, and React primitives.

This workspace package is consumed as TypeScript source; it has no build step of its own.

## Documentation

- **[Design & Maintenance Specification (`DESIGN_SPEC.md`)](./DESIGN_SPEC.md)** — Complete visual system manual: surface & dual-theme palette, brand color presets, spacing/radius/height scale, "one capability = one pattern" interaction matrix, full component catalog, and pre-merge guardrails.
- **[Architecture & Promotion Rules (`ui-system.md`)](./ui-system.md)** — Layer boundaries (`base` vs `business`), shadcn/Radix sourcing workflow, z-index layering, mobile presentation, and promotion review gate.
- **[Package Working Rules (`AGENTS.md`)](./AGENTS.md)** — Contributor and agent rules for modifying this package.

## Quick Start

Import the stylesheet once from the application shell:

```ts
import "@dokod/ui-system/styles.css";
```

Always import from the declared narrow subpaths in `package.json` (never deep-import `src/*`):

```ts
import { Button } from "@dokod/ui-system/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@dokod/ui-system/components/card";
import { Empty } from "@dokod/ui-system/components/empty";
import { FormField, fieldTriggerClassName } from "@dokod/ui-system/components/form-field";
import { PageHeader } from "@dokod/ui-system/components/page-header";
import { SearchInput } from "@dokod/ui-system/components/search-input";
import { SegmentBar } from "@dokod/ui-system/components/segment-bar";
import { SettingRow } from "@dokod/ui-system/components/setting-row";
import { StatusBadge } from "@dokod/ui-system/components/status-badge";
import { CheckIcon } from "@dokod/ui-system/icons/system-icons";
```

The `@dokod/ui-system/icons` aggregate entry remains available and shares its implementations with the icon family entries. Only subpaths declared in `package.json` are public.
