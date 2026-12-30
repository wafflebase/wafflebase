# HWP form fidelity, round 12 (forms 120-129)

Goal: statutory forms from law.go.kr, imported from HWP, look like the official
PDF. Measure forms no fix has seen, fix what they show, measure all again. The
files stay out of the repository; tests build their own input.

Builds on `20261230-hwp-form-fidelity-5`.

## Found and fixed

- [x] A cell merged over many rows was fitted before the shorter ones inside it
      had grown their rows, and gave its last row all it lacked (121, 123: a page
      too many each)
- [x] Tabs had the width of a character; Hangul's stops are now read (121, 122,
      and 45, 66, 88 of earlier rounds)
- [x] Lines as high as their font (글꼴에 어울리는 줄 높이) were 1 em (124)
- [x] Circled numbers from 51 (123), and those stored as U+A289 on (120)

## From the reviews of rounds 11 and 12

- [x] The middle dot was measured by a CSS chain, which the CLI's PDF export does
      not find: half as wide there as on the canvas
- [x] An equation after a table in a cell cost the table its line gap
- [x] Spaces before a table were half an em also with 글꼴에 어울리는 빈칸
- [x] A line record cut within a line gave the paragraph a wrong end
- [x] Spread or narrowed text split the digits of a boxed number
- [x] A line narrowed to its cell started outside it when centred or right-aligned
- [x] MCP preview: a boxed number's square had no shadow or glow, and its digits
      were lowered by 장평 instead of only narrowed
- [x] Two tests that could not fail: the clip of a split row, a click below a table

Not changed: aligning by all letter spacing, with what makes a web face's syllable
1 em wide. Hangul centres 1 em cells with the glyph in the middle; that keeps ours
there, and leaving it out would put it half the lack to the left.

## Measured

| Forms 120-129 | before | after |
|---|---|---|
| Page count equal | 8 of 10 | 10 of 10 |
| Words more than 4 px off, of 2,502 | 344 | 135 |

All 129: every page count equal; 791 of 31,824 words (2.5 %) more than 4 px off.
Lines that end where Hangul's do: 98.5 % on average. Form 123 reads as 48.6 %
because the PDF has its circled numbers as symbols without text.

Forms 130-139, measured last and used for no fix: 10 of 10 page counts equal, 18 of
1,708 words off. That leaves out 135, whose official PDF is printed at 83 %.

The series ends here. A next step would be text beside floating tables, or
documents of other institutions, rather than more forms of law.go.kr.

## Left

- The last line of a cell and the baseline of 글꼴에 어울리는 줄 높이 (124: 6 px).
- 123 has pages of two sizes; a document has one.
- What round 11 left, but for tab stops.

## Ship

- [x] Self-review, PR
