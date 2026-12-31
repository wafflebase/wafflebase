# TODO — Fillable public forms through MCP

Design doc: [docs-fillable-forms.md](../../design/docs/docs-fillable-forms.md)

One PR. Not deployed and not merged by this task.

## Design

- [x] Fill four forms locally and compare the PDFs with the official ones
- [x] Check that every blank of the four forms fits one line format
- [x] Decide where the list is stored (`Document.fieldList`)

## Implementation

- [ ] Engine: line reader, fill planner with fitting, field list checks
- [ ] Engine: Node PDF exporter shared by CLI and backend; clipped text fix
- [ ] Backend: column, copy, sync, v1 routes, `docs_list_fields`,
      `docs_fill_fields`, guide topic, `list_templates` locale and fillable
- [ ] Backend: worker, bundled fonts, download links, `docs_export_pdf`
- [ ] Catalog: about 10 statutory forms with field lists and CI checks

## Verification

- [ ] Fill and export time and memory on the server path; set the limits
- [ ] End to end through a local MCP server
- [ ] `/self-review`, `verify:self`, integration tests

## Review

_(fill in before the PR)_
