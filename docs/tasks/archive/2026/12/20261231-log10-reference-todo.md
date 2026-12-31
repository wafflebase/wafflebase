# LOG10 read as a cell reference

`=LOG10(100)` gave `#ERROR!`, and pasting `=LOG10(A1)` one row down gave
`=LOG11(A2)`. `LOG10` is also the cell in column LOG, row 10.

## Tasks

- [x] Reproduce with failing tests
- [x] Lexer: read `LOG10` as a function before a `(`, else as a cell
- [x] Register the function, which was written but left out of the map
- [x] Drop the two workarounds in the XLSX export
- [x] `=SUM(A:A)` made paste, autofill, insert, delete, move and cut-paste throw:
      rewrite only the parts a reference has
- [x] Docs: function list (en, ko), `formula-coverage.md`

## Review

- `ATAN2`, `BIN2DEC` and `DEC2BIN` were never affected: the lexer takes the
  longest match, and they are longer than the cell they start with. `LOG10` is
  the only registered name of one to three letters and digits.
- Pasting does not move `Sheet2!A1`, unlike Excel. Two tests ask for that, so it
  was left alone.
