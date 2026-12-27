import { describe, it, test, expect } from 'vitest';
import { derivedFace, FontRegistry, isKoreanCapableFamily, isSerifFamily, metricTwin, resolveFontFamily, setUsedFontLoader, setSymbolFontLoader } from '../../src/view/fonts.js';
import { withFontFace } from '../../src/model/font-face.js';
import { SYMBOL_FONT } from '../../src/model/symbol-font.js';

describe('symbol fonts', () => {
  it('ask for their files when first used', () => {
    let asked = 0;
    setSymbolFontLoader(() => void asked++);
    expect(resolveFontFamily('Arial')).not.toContain('Symbols');
    expect(asked).toBe(0);
    const chain = "'Noto Sans Symbols 2', 'Noto Sans Symbols', 'Noto Sans Math'";
    expect(resolveFontFamily(SYMBOL_FONT)).toBe(`${chain}, 'Noto Sans KR', sans-serif`);
    expect(resolveFontFamily('Wingdings')).toBe(`'Wingdings', 'Noto Sans KR', ${chain}, sans-serif`);
    resolveFontFamily('Wingdings');
    expect(asked).toBe(2);
    expect(isKoreanCapableFamily('Wingdings')).toBe(false);
    setSymbolFontLoader(() => {});
  });
});

describe('fonts the reader lacks', () => {
  it('paints Calibri and Cambria in open faces of the same widths, asked for once', () => {
    const asked: string[] = [];
    setUsedFontLoader((family) => {
      if (/^(?:Carlito|Caladea|Wafflebase .*)$/.test(family)) asked.push(family);
    });
    expect(resolveFontFamily('Calibri')).toBe("'Calibri', 'Carlito', 'Arial', 'Noto Sans KR', sans-serif");
    expect(resolveFontFamily('Calibri Light')).toContain("'Calibri Light', 'Wafflebase Calibri Light', 'Calibri', 'Carlito'");
    resolveFontFamily('Calibri');
    expect(resolveFontFamily('Cambria')).toContain("'Cambria', 'Caladea'");
    resolveFontFamily('Arial');
    expect(asked).toEqual([
      'Carlito', 'Wafflebase Calibri Light', 'Carlito', 'Caladea',
    ]);
    expect(['Calibri Light', 'Cambria', 'Arial'].map(metricTwin)).toEqual(['Carlito', 'Caladea', undefined]);
    setUsedFontLoader(() => {});
  });

  it('keep a stand-in when a document names a font like it', () => {
    resolveFontFamily('Malgun Gothic Bold');
    const before = derivedFace('Wafflebase Gothic 700');
    expect(before).toBeDefined();
    resolveFontFamily('Gothic Bold');
    expect(derivedFace('Wafflebase Gothic 700')).toEqual(before);
  });

  it('are not asked for a weight the document embeds', () => {
    const asked: string[] = [];
    setUsedFontLoader((family) => asked.push(family));
    resolveFontFamily(withFontFace('Montserrat SemiBold', 'Deck face'));
    expect(asked.filter((family) => family.includes('Montserrat'))).toEqual([]);
    setUsedFontLoader(() => {});
  });

  it('paints Korean faces in the closest class and width', () => {
    expect(resolveFontFamily('굴림')).toBe("'Gulim', 'Wafflebase Gothic', 'Gothic A1', 'Noto Sans KR', sans-serif");
    expect(resolveFontFamily('돋움체')).toContain("'DotumChe', 'Nanum Gothic Coding'");
    expect(resolveFontFamily('바탕체')).toBe("'BatangChe', 'Noto Serif KR', serif");
    // Not listed: told apart by name.
    expect(resolveFontFamily('한양신명조')).toBe("'한양신명조', 'Noto Serif KR', serif");
    expect(resolveFontFamily('HY중고딕')).toBe("'HY중고딕', 'Wafflebase Gothic', 'Gothic A1', 'Noto Sans KR', sans-serif");
  });

  it('paints the narrower sans faces of other Korean makers in Noto Sans KR', () => {
    for (const name of ['나눔스퀘어', 'a고딕14', '경기천년제목']) {
      expect(resolveFontFamily(name)).toBe(`'${name}', 'Noto Sans KR', sans-serif`);
    }
    for (const name of ['한양중고딕', '휴먼고딕', '한컴돋움', '견고딕']) expect(resolveFontFamily(name), name).toContain("'Gothic A1'");
  });

  // Widths measured in PowerPoint's own files, see slides-fonts.md.
  it.each([
    ['Corbel', "'Corbel', 'Carlito'"],
    ['Consolas', "'Consolas', 'Anonymous Pro', monospace"],
    ['Arial Black', "'Arial Black', 'Archivo Black'"],
    ['Helvetica Neue Light', "'Helvetica Neue Light', 'Wafflebase Helvetica Neue 300', 'Helvetica Neue', 'Helvetica', 'Arial'"],
    ['나눔고딕', "'NanumGothic', 'Nanum Gothic'"],
    ['나눔명조', "'NanumMyeongjo', 'Nanum Myeongjo', 'Noto Serif KR', serif"],
    ['나눔바른고딕 Light', "'NanumBarunGothic', 'IBM Plex Sans KR'"],
    ['배달의민족 주아', "'BM JUA', 'Jua'"],
    ['BM DoHyeon OTF', "'BM DoHyeon', 'Do Hyeon'"],
    ['DoHyeon Bold', "'BM DoHyeon', 'Do Hyeon'"],
  ])('paints %s in a face as wide', (family, chain) => {
    expect(resolveFontFamily(family)).toContain(chain);
  });

  it('names the faces a PDF embeds for them', () => {
    expect(['Corbel', 'Consolas', 'Arial Black', 'Courier New'].map(metricTwin))
      .toEqual(['Carlito', 'Anonymous Pro', 'Archivo Black', undefined]);
  });
});

describe('faces of our own', () => {
  it('serve the weight a family is named with, then the plain family', () => {
    expect(resolveFontFamily('Poppins SemiBold')).toBe(
      "'Poppins SemiBold', 'Wafflebase Poppins 600', 'Poppins', 'Noto Sans KR', sans-serif",
    );
    // Bold text in a light cut is emboldened, in a bold cut it is not.
    expect(derivedFace('Wafflebase Poppins 600')).toEqual({ sources: ['Poppins'], weight: 600, bold: true });
    expect(resolveFontFamily('Roboto Light')).toContain("'Wafflebase Roboto 300', 'Roboto'");
    expect(derivedFace('Wafflebase Roboto 300')).toEqual({ sources: ['Roboto'], weight: 300 });
    expect(resolveFontFamily('나눔고딕 ExtraBold')).toContain("'Wafflebase NanumGothic 800'");
    expect(derivedFace('Wafflebase NanumGothic 800')?.sources).toContain('Nanum Gothic');
  });

  it('are not made for a name that is a family of its own, or for Regular', () => {
    for (const name of ['Arial Black', 'Poppins Regular', 'Poppins']) {
      expect(resolveFontFamily(name), name).not.toContain('Wafflebase');
    }
  });

  it('keep the widths of a stand-in in another weight', () => {
    expect(resolveFontFamily('Malgun Gothic Bold')).toContain("'Wafflebase Malgun Latin 700', 'Wafflebase Gothic 700', 'Malgun Gothic'");
    expect(derivedFace('Wafflebase Gothic 700')).toMatchObject({ weight: 700, scale: derivedFace('Wafflebase Gothic')?.scale });
  });

  it('are heavy for the extra weights of Hanyang', () => {
    for (const name of ['HY견고딕', 'HY헤드라인M', 'HYGothic-Extra']) {
      expect(resolveFontFamily(name), name).toContain("'Wafflebase Heavy Gothic', 'Gothic A1'");
    }
    expect(resolveFontFamily('HY견명조')).toBe("'HY견명조', 'Wafflebase Heavy Myeongjo', 'Noto Serif KR', serif");
    expect(resolveFontFamily('HY중고딕')).not.toContain('Heavy');
  });
});

describe('FontRegistry', () => {
  it('should resolve known Korean font to fallback chain', () => {
    expect(resolveFontFamily('맑은 고딕')).toBe("'Malgun Gothic', 'Wafflebase Malgun Latin', 'Wafflebase Gothic', 'Gothic A1', 'Noto Sans KR', sans-serif");
  });

  it('should resolve HY헤드라인M to a sans chain', () => {
    expect(resolveFontFamily('HY헤드라인M')).toBe("'HYHeadLine M', 'Wafflebase Heavy Gothic', 'Gothic A1', 'Noto Sans KR', sans-serif");
  });

  it('Latin sans family gets Korean fallback spliced before generic', () => {
    // Hangul runs that the importer tagged with a Latin face (e.g. Arial)
    // must still render with proper Korean glyphs. The browser picks Noto
    // Sans KR per-glyph thanks to the spliced fallback.
    expect(resolveFontFamily('Arial')).toBe("'Arial', 'Noto Sans KR', sans-serif");
  });

  it('unknown family gets generic + Korean fallback', () => {
    // PPTX decks often carry brand fonts like "NanumSquare Neo OTF Bold"
    // that no client machine has and we have no catalog entry for. The
    // family name still survives, but Korean text needs a fallback.
    expect(resolveFontFamily('SomeRandomFont')).toBe(
      "'SomeRandomFont', 'Noto Sans KR', sans-serif",
    );
    expect(resolveFontFamily('NanumSquare Neo OTF Bold')).toBe(
      "'NanumSquare Neo OTF Bold', 'Wafflebase NanumSquare Neo 700', 'NanumSquare Neo', 'Noto Sans KR', sans-serif",
    );
  });

  it('should resolve 바탕 to serif chain', () => {
    expect(resolveFontFamily('바탕')).toBe("'Batang', 'Noto Serif KR', serif");
  });

  it('serif family gets Noto Serif KR fallback (not Noto Sans KR)', () => {
    expect(resolveFontFamily('Times New Roman')).toBe(
      "'Times New Roman', 'Times', 'Noto Serif KR', serif",
    );
    expect(resolveFontFamily('Georgia')).toBe("'Georgia', 'Noto Serif KR', serif");
  });

  it('does not double-append Korean fallback when chain already contains it', () => {
    // Noto Sans KR is itself Korean-capable; injecting Noto Sans KR again
    // would just duplicate the entry. Same for chains that already include
    // 'Malgun Gothic' (which maps to a stack that already names Noto Sans KR).
    expect(resolveFontFamily('Noto Sans KR')).toBe("'Noto Sans KR', sans-serif");
    expect(resolveFontFamily('맑은 고딕')).toBe(
      "'Malgun Gothic', 'Wafflebase Malgun Latin', 'Wafflebase Gothic', 'Gothic A1', 'Noto Sans KR', sans-serif",
    );
    // Sanity: Noto Sans KR appears exactly once.
    expect(
      resolveFontFamily('맑은 고딕').match(/Noto Sans KR/g)?.length,
    ).toBe(1);
  });

  it('monospace family skips Korean fallback (variable-width KR would break alignment)', () => {
    expect(resolveFontFamily('Courier New')).toBe("'Courier New', 'Courier', monospace");
    expect(resolveFontFamily('Courier New')).not.toMatch(/Noto Sans KR/);
  });

  it('FontRegistry should report pending status for unknown font', () => {
    const registry = new FontRegistry();
    expect(registry.getFontStatus('Arial')).toBe('pending');
  });

  it('should escape single quotes in unknown font family names', () => {
    // Issue 3: A font name containing a single quote (e.g. from a DOCX file)
    // must produce valid CSS — the quote must be escaped so it does not break
    // out of the surrounding single-quoted string.
    const result = resolveFontFamily("O'Connor Sans");
    expect(result).toBe("'O\\'Connor Sans', 'Noto Sans KR', sans-serif");
    // Ensure the raw string is valid: it must not contain an unescaped ' that
    // would terminate the CSS quoted string prematurely.
    expect(result.indexOf("'O'")).toBe(-1);
  });

  it('should escape backslashes in unknown font family names', () => {
    const result = resolveFontFamily('Font\\Name');
    expect(result).toBe("'Font\\\\Name', 'Noto Sans KR', sans-serif");
  });
});

describe('resolveFontFamily — catalog coverage', () => {
  test.each([
    ['맑은 고딕', /Malgun Gothic/],
    ['Noto Sans KR', /Noto Sans KR/],
    ['Noto Serif KR', /Noto Serif KR/],
    ['Nanum Gothic', /Nanum Gothic/],
    ['Nanum Myeongjo', /Nanum Myeongjo/],
    ['Gothic A1', /Gothic A1/],
    ['Gowun Dodum', /Gowun Dodum/],
    ['Gowun Batang', /Gowun Batang/],
    ['Roboto', /Roboto/],
    ['Helvetica', /Helvetica/],
    ['Georgia', /Georgia/],
    ['Cambria', /Cambria/],
    ['Times New Roman', /Times New Roman/],
    ['Courier New', /Courier New/],
  ])('resolves %s with a fallback chain', (family, expected) => {
    expect(resolveFontFamily(family)).toMatch(expected);
  });

  test('Noto Serif KR ends in serif fallback', () => {
    expect(resolveFontFamily('Noto Serif KR')).toMatch(/serif$/);
  });

  test('Courier New ends in monospace fallback', () => {
    expect(resolveFontFamily('Courier New')).toMatch(/monospace$/);
  });

  test('Korean serif catalog entries end in serif', () => {
    expect(resolveFontFamily('Nanum Myeongjo')).toMatch(/serif$/);
    expect(resolveFontFamily('Gowun Batang')).toMatch(/serif$/);
  });
});

describe('resolveFontFamily — PPTX typeface normalization', () => {
  test('strips trailing weight suffix to hit the catalog', () => {
    // PPTX writes each weight as its own family name. The canonical
    // family is in FONT_MAP; the verbose form should normalize to it
    // so Google Fonts serves the matching face. The verbatim name is
    // PREPENDED before the canonical entry so a user with the
    // weight-specific cut installed locally ("Gothic A1 Bold" as its
    // own face) still gets the real glyph rather than CSS-synthesized
    // bold off the regular weight.
    expect(resolveFontFamily('Gothic A1 Bold')).toBe(
      "'Gothic A1 Bold', 'Wafflebase Gothic A1 700', 'Gothic A1', 'Noto Sans KR', sans-serif",
    );
    expect(resolveFontFamily('Nanum Gothic ExtraBold')).toBe(
      "'Nanum Gothic ExtraBold', 'Wafflebase Nanum Gothic 800', 'Nanum Gothic', 'Noto Sans KR', sans-serif",
    );
  });

  test('strips OTF + weight suffixes together', () => {
    // Repro file uses "NanumSquare Neo OTF Bold". NanumSquare Neo
    // itself isn't in the catalog yet (not on Google Fonts), so the
    // normalized form still falls through to the generic path — but
    // crucially the Korean fallback gets spliced in regardless, so
    // Hangul renders properly via Noto Sans KR. The verbatim family
    // name stays on the chain in case the user's machine has the
    // brand font installed locally.
    expect(resolveFontFamily('NanumSquare Neo OTF Bold')).toBe(
      "'NanumSquare Neo OTF Bold', 'Wafflebase NanumSquare Neo 700', 'NanumSquare Neo', 'Noto Sans KR', sans-serif",
    );
    expect(resolveFontFamily('NanumSquare Neo OTF Regular')).toBe(
      "'NanumSquare Neo OTF Regular', 'NanumSquare Neo', 'Noto Sans KR', sans-serif",
    );
    // When the normalized base IS in the catalog, the verbatim form
    // is prepended to the canonical mapping so installed-Bold faces
    // are tried first.
    expect(resolveFontFamily('Gothic A1 OTF Bold')).toBe(
      "'Gothic A1 OTF Bold', 'Wafflebase Gothic A1 700', 'Gothic A1', 'Noto Sans KR', sans-serif",
    );
  });

  test('case-insensitive suffix matching matches LibreOffice / Google output', () => {
    // LibreOffice often emits 'Pretendard Semibold' (lowercase b);
    // Google Slides sometimes lowercases the whole word. Stripping
    // must hit the catalog either way.
    expect(resolveFontFamily('Gothic A1 bold')).toBe(
      "'Gothic A1 bold', 'Wafflebase Gothic A1 700', 'Gothic A1', 'Noto Sans KR', sans-serif",
    );
    expect(resolveFontFamily('Gothic A1 BOLD')).toBe(
      "'Gothic A1 BOLD', 'Wafflebase Gothic A1 700', 'Gothic A1', 'Noto Sans KR', sans-serif",
    );
    expect(resolveFontFamily('Nanum Gothic semibold')).toBe(
      "'Nanum Gothic semibold', 'Wafflebase Nanum Gothic 600', 'Nanum Gothic', 'Noto Sans KR', sans-serif",
    );
  });

  test('does not strip "Italic" (style axis, not a weight)', () => {
    // Many real families ship with 'Italic' baked into the canonical
    // family name (e.g. 'Lucida Sans Italic'). Stripping it would
    // route the lookup to the upright cut, dropping the italic axis
    // entirely. The italic style is carried separately by
    // `InlineStyle.italic`.
    expect(resolveFontFamily('Lucida Sans Italic')).toBe(
      "'Lucida Sans Italic', 'Noto Sans KR', sans-serif",
    );
  });

  test('resolveFontFamily is idempotent (a resolved chain returns unchanged)', () => {
    // The exported API may be called by external surfaces (or future
    // code paths) on a value that has already been resolved. Without
    // idempotency, the escape path would re-wrap the inner quotes into
    // garbage CSS. Detection: any comma in the input means it's
    // already a chain (CSS forbids unescaped commas in identifiers).
    const chain = "'Arial', 'Noto Sans KR', sans-serif";
    expect(resolveFontFamily(chain)).toBe(chain);
  });

  test('case-insensitive lookup against FONT_MAP keys (gothic a1 → Gothic A1)', () => {
    // The case-insensitive suffix strip was only half the fix — without a
    // lowercase FONT_MAP index, the normalized form ('gothic a1') would
    // still miss FONT_MAP['Gothic A1'] and fall through to the generic
    // path. Trace 'gothic a1 bold': direct=miss → strip → 'gothic a1' →
    // index hit → canonical 'Gothic A1' → serif/sans bucket via the
    // lowercase SERIF_FONTS_INDEX. The verbatim is prepended only when it
    // differs in lowercase (case-only mismatch is not a prepend trigger).
    expect(resolveFontFamily('gothic a1 bold')).toBe(
      "'gothic a1 bold', 'Wafflebase Gothic A1 700', 'Gothic A1', 'Noto Sans KR', sans-serif",
    );
    expect(resolveFontFamily('GOTHIC A1')).toBe(
      "'Gothic A1', 'Noto Sans KR', sans-serif",
    );
    // Lowercase 'times new roman' should classify as serif via the
    // lowercase SERIF_FONTS_INDEX, not fall through to sans.
    expect(resolveFontFamily('times new roman')).toMatch(/serif$/);
  });
});

describe('isKoreanCapableFamily', () => {
  test('matches canonical Korean families regardless of case', () => {
    expect(isKoreanCapableFamily('Noto Sans KR')).toBe(true);
    expect(isKoreanCapableFamily('noto sans kr')).toBe(true);
    expect(isKoreanCapableFamily('NOTO SANS KR')).toBe(true);
    expect(isKoreanCapableFamily('Malgun Gothic')).toBe(true);
    expect(isKoreanCapableFamily('malgun gothic')).toBe(true);
  });

  test('matches Korean families after weight-suffix normalization', () => {
    expect(isKoreanCapableFamily('Gothic A1 Bold')).toBe(true);
    expect(isKoreanCapableFamily('gothic a1 bold')).toBe(true);
    expect(isKoreanCapableFamily('Nanum Gothic ExtraBold')).toBe(true);
  });

  test('returns false for Latin-only families', () => {
    expect(isKoreanCapableFamily('Arial')).toBe(false);
    expect(isKoreanCapableFamily('Times New Roman')).toBe(false);
    // Unknown brand fonts (no catalog entry) default to false even after
    // normalization — the DOCX exporter then writes Noto Sans KR for the
    // East Asian slot, which is the safe choice.
    expect(isKoreanCapableFamily('NanumSquare Neo OTF Bold')).toBe(false);
  });

  test('canonical family without suffix is unaffected', () => {
    // Sanity check: the normalizer is a fallback path, never overrides
    // a direct catalog hit. "Cambria" without a weight suffix resolves
    // through FONT_MAP['Cambria'] verbatim, not through the normalizer.
    expect(resolveFontFamily('Cambria')).toBe(
      "'Cambria', 'Caladea', 'Georgia', 'Noto Serif KR', serif",
    );
  });
});

it('isSerifFamily sees through the suffixes the chain is found by', () => {
  for (const name of ['HCR Batang Bold', 'BatangChe Bold', 'NanumMyeongjo Bold']) expect(isSerifFamily(name), name).toBe(true);
  for (const name of ['HCR Dotum Bold', 'Arial Bold', 'GulimChe Bold']) expect(isSerifFamily(name), name).toBe(false);
});
