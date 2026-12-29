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

## Measured

| Forms 120-129 | before | after |
|---|---|---|
| Page count equal | 8 of 10 | 10 of 10 |
| Words more than 4 px off, of 2,502 | 344 | 135 |

All 129: every page count equal; 791 of 31,824 words (2.5 %) more than 4 px off.
Lines that end where Hangul's do: 98.5 % on average. Form 123 reads as 48.6 %
because the PDF has its circled numbers as symbols without text.

## Left

- The last line of a cell and the baseline of 글꼴에 어울리는 줄 높이 (124: 6 px).
- 123 has pages of two sizes; a document has one.
- What round 11 left, but for tab stops.

## Ship

- [ ] Self-review, PR
