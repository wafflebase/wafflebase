# Lessons: PPTX parity with PowerPoint

- Compare with PowerPoint's rendering, not the authoring tool's. Canva's own
  PDF differs from PowerPoint's rendering of Canva's PPTX (text sits lower), so
  it would have scored us against a loss that is not ours.
- PowerPoint for the web's *PDF export* honours embedded fonts; its editing
  canvas does not. The PDF names the face "Calibri" but draws the embedded one:
  judge by the pixels, not by `pdffonts`.
