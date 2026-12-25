# Sheets charts on the slides chart engine (phase 1)

Slides v0.7.3 has a DOM-free chart layout engine (`layoutChart`). Sheets still
draws five chart types with Recharts. Paint sheets charts with the same engine
and add the options it makes cheap.

In scope: stacked and 100% stacked bars/areas, horizontal bars, combo charts
(bars + lines, optional right axis), donuts, data labels.

Out of scope: trend lines, error bars, histogram/waterfall/treemap/radar,
axis min/max, 3-D, XLSX chart import.

## Decisions

- `ChartType` does not grow. An older client throws on an unknown type, so each
  option is an optional field on `SheetChart`; older clients draw the base type.
- The engine gets two optional `ChartEnv` hooks: `number` (host formats values)
  and `onPoint` (where each value landed, for the tooltip).
- All five types move to the engine; the Recharts renderers are removed.

## Tasks

- [x] Engine hooks and `paintChart`
- [x] `SheetChart` fields, and column shift/move for the new column lists
- [x] Adapter from sheet data to the engine's data and format
- [x] Canvas component with tooltip
- [x] Editor panel options (en, ko)
- [x] REST validation, MCP tool, CLI schema
- [x] Unit tests, check in the real editor
- [x] Visual baselines
- [x] Design docs and user docs
