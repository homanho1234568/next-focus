---
version: alpha
name: Next-Focus-design
description: "Pure white railway focus canvas (Homan v50): white background and surfaces, dark ink, hairline borders, route colour as the only accent."
colors:
  canvas: "#ffffff"
  surface-1: "#ffffff"
  surface-2: "#ffffff"
  ink: "#111111"
  ink-muted: "#5f6368"
  ink-subtle: "#80868b"
  hairline: "#e5e7eb"
  hairline-strong: "#d1d5db"
  accent: "#53b7e8"
rounded: { md: 8px, lg: 12px, xl: 16px }
spacing: { xs: 4px, sm: 8px, md: 12px, lg: 16px, xl: 24px, xxl: 32px }
---

# Next Focus DESIGN.md

Pure white minimalist scheme (v50/v51, Homan request), superseding the v49 dark canvas.
Decoration removed, generous whitespace, minimal cards/borders: sections
sit directly on white, selection shown by a route-colour underline,
inputs use a bottom hairline only.
Reference method: getdesign.md (DESIGN.md format) principles adapted,
brand not copied.

## Rules
- Pure white (#ffffff) background and surfaces everywhere in the web UI;
  dark ink (#111111), muted #5f6368, subtle #80868b.
- Hairline borders (#e5e7eb / #d1d5db) over shadows; no dark panels.
- One accent at a time: current route colour for primary action, selected
  state and focus ring only.
- Display type tight tracking (-0.03em), body 1.55 line-height,
  tabular numbers for timers/stats.
- Spacing only from 4/8/12/16/24/32 scale; radius 8/12/16.
- 44px minimum touch targets, visible focus ring, reduced motion.
- Focus overlays are white pills over the 3D scene; the 3D scene itself
  is untouched by the colour scheme.
- Do not change: top-left arrival screen layout, platform yellow-line-only
  simplification, MTR vs HSR PIDS layouts, no orange track outline.
- No emoji in code. Forms give instant visible feedback.
