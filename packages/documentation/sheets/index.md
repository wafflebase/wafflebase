---
title: Sheets
description: Sheets is a spreadsheet for formulas, charts, and live data that your team edits together.
type: overview
audience: editor
---

# Sheets

Sheets is a spreadsheet for formulas, charts, and live data that your team edits together.

Use it to:

- Track a budget, a task list, or an invoice with formulas that update as you type
- Summarize data with charts and pivot tables
- Query a database or read a lakehouse table into a tab

![The Sheets editor with its toolbar, Name box, formula bar, and tab bar labeled](/images/sheets/overview-toolbar.png)

## Get started

1. In your workspace, click **New** and select **New sheet**. A sheet named **New Sheet** opens with one tab, **Sheet1**.
2. Click a cell and type a value or a formula such as `=SUM(B2:B7)`, then press `Enter`. See [Formulas](/sheets/formulas).
3. Click **Share** in the top right to invite your team. See [Share a document](/collaborate/share).

To learn the basics in one sitting, follow [Build a budget](/sheets/build-a-budget).

## Enter and organize data

- [Edit and format cells](/sheets/edit-and-format): type and fill data, find values, and set number formats, colors, borders, and alignment
- [Rows, columns, and tabs](/sheets/rows-columns-tabs): insert, hide, freeze, and resize rows and columns, and manage tabs
- [Sort and filter](/sheets/sort-and-filter): sort a table by a column and show only the rows you need

## Calculate

- [Formulas](/sheets/formulas): enter formulas, reference other cells and tabs, and find a function
- [Function reference](/sheets/functions): every function, with its syntax

## Visualize and summarize

- [Charts](/sheets/charts): turn a range into a chart
- [Pivot tables](/sheets/pivot-tables): summarize a table by rows, columns, and values

## Control input and highlight

- [Data validation](/sheets/data-validation): add checkboxes, dropdown lists, and input rules
- [Conditional formatting](/sheets/conditional-formatting): color cells that match a rule

## Connect live data

- [Connect a database](/sheets/connect-a-database): run a SQL query into a tab
- [Lakehouse tables](/sheets/lakehouse): read an Iceberg or Delta table into a tab

## Zoom

Pick a level from the zoom menu (**100% ▾**) in the toolbar, or hold `⌘` / `Ctrl` and scroll, or pinch on a trackpad, to zoom at the pointer. You can also press `⌘+=` / `Ctrl+=` or `⌘+-` / `Ctrl+-` to zoom in or out, and `⌘+0` / `Ctrl+0` to return to 100%. Zoom ranges from 50% to 200%, and the level shows briefly while it changes. Wafflebase remembers your zoom for each sheet on this device.

## On a phone

You can view and edit a sheet on a phone. Double-tap a cell to edit it in a panel at the bottom of the screen, pinch to zoom, and touch and hold a cell for its menu. Tools that don't fit the toolbar, such as number formats, borders, and charts, are in the ⋮ (**More formatting options**) menu. See [Use Wafflebase on a phone](/start/phone).

## Reference

- [Keyboard shortcuts](/sheets/keyboard-shortcuts)
- [Function reference](/sheets/functions)
- [Import and export files](/files/import-export) for `.xlsx` and `.csv`
- [Comments](/collaborate/comments) and [version history](/collaborate/version-history)

::: tip Automate this
Ask a connected AI agent to [build a formatted budget sheet](/agents/recipes#build-a-formatted-budget-sheet-with-a-chart), or script cells and tabs with the [sheets CLI](/developers/cli/sheets) and [REST API](/developers/api/sheets).
:::

## Next steps

- [Build a budget](/sheets/build-a-budget) to practice formulas and formatting in about 10 minutes.
- [Share a document](/collaborate/share) to invite collaborators.
- [Start from a template](/collaborate/templates) instead of a blank sheet.
