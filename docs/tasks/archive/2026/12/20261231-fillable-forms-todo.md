# TODO — Fillable public forms through MCP

Design doc: [docs-fillable-forms.md](../../../../design/docs/docs-fillable-forms.md)

One PR. Not deployed and not merged by this task.

## Design

- [x] Fill four forms locally and compare the PDFs with the official ones
- [x] Check that every blank of the four forms fits one line format
- [x] Decide where the list is stored (`Document.fieldList`)

## Implementation

- [x] Engine: line reader, fill planner with fitting, field list checks
- [x] Engine: Node PDF exporter shared by CLI and backend; clipped text fix
- [x] Backend: column, copy, sync, v1 routes, `docs_list_fields`,
      `docs_fill_fields`, guide topic, `list_templates` locale and fillable
- [x] Backend: worker, bundled fonts, download links, `docs_export_pdf`
- [x] Catalog: about 10 statutory forms with field lists and checks
- [x] Forms moved out of the repository: package format, store, `forms:push`

## Verification

- [x] Fill and export time and memory on the server path; set the limits
- [x] End to end through a local MCP server
- [x] `/self-review`, `verify:self`, integration tests

## Review

The ten forms are data in object storage, not in this repository, since their
number may reach hundreds of thousands. Moved before the merge, so `main` never
holds them. Checked with a scratch bucket and database: all ten packages come
back with the content hash they had in the code, publish, and fill to PDFs with
the same pixels as before. Next: a design for that many forms.

Ten forms ship. Run through `/mcp` on a built server with a scratch database:
found with `list_templates`, copied, listed, filled with made-up answers,
exported, and the PDFs looked at one by one.

- The largest form took 4.1 s to fill; the writer read the whole tree again for
  every answer. Now 26 ms, and 1,500 random cases match `applyFillEdits`.
- `docs_export` lost the field list after the merge, because Prisma omits that
  column by default. It now asks `DocumentService.fieldList`.
- Not done here: the Docker image build with its font download, a measurement
  on the production image, and a trial by people who did not build it.
