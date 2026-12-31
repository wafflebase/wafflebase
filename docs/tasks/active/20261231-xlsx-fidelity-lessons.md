# XLSX fidelity — lessons

- Probe an importer with the file shapes Excel itself writes, not only what our
  exporter or openpyxl writes. Neither writes shared formulas, so no round trip
  ever showed that they were lost.
