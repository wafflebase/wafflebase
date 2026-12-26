# Paragraph spacing and vertical margins in docs table cells

A gazette imported from DOCX showed its 50 pt title cut off at the top of the
page header. Table cells ignored paragraph spacing, so the title sat 12 px too
high and the header's clip cut it. Word counts that spacing: in the same row,
both cells come to 980 twips only with it, and the row is 984 tall.

- [x] Table cells lay out the space before and after each paragraph, on screen,
      in the caret and hit tests, in PDF and in the MCP preview
- [x] `CellStyle.paddingY`: vertical cell margin when it differs from `padding`
- [x] DOCX import reads top and bottom margins from the cell, the table and its
      style; Word's default is 0, ours was 4 px
- [x] DOCX export writes them, so a round trip keeps row heights
- [x] Compare page counts with Word's over the corpus, before and after
- [x] Check the gazette in the editor

## Results

Page counts of the 93 corpus files that store Word's own count: 46 matched
before, 52 after; the summed difference went from 279 to 274. The gazette goes
from 2 pages to 1, as in Word. Four files moved away: ko-062de8977ffc and
ko-089f7020692e spill one last line because their authored spacing now counts;
ko-0d2d4ec5d28d and ko-0f54a0dfe924 lose a page (cause not examined).

The corpus also showed a row split over two pages opening an empty third one
for a floating-point remainder; `paginateLayout` no longer does.

These counts were taken before the self-review fixes, which touch bullets with
inherited spacing, out-of-range margins and `nil` margins (none in the corpus).

## Not done here

- Text on a dark fill with an automatic color stays dark; Word turns it white.
- Horizontal cell margins from the table or its style are still not read.
- Hangul tables keep their own calibrated cell layout, without this spacing.
