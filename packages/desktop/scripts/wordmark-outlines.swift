// Writes `scripts/wordmark.svg`: "Wafflebase" in Fraunces as glyph outlines,
// the source of the iOS launch screen's `LaunchWordmark` (see
// `launch-assets.mjs`). No font is loaded at launch, and the app ships none.
//
// The text is set the way the web sets the wordmark: Fraunces weight 500,
// `opsz` 144, 30pt, letter-spacing -0.025em, line-height 1.2, 2pt padding each
// side. CoreText applies the font's GPOS kerning; optional ligatures are off,
// as Chromium turns them off under letter-spacing. The SVG's viewBox is that
// CSS line box in points, y down, with absolute M/L/C/Z commands only
// (quadratic segments raised to cubics), so `launch-assets.mjs` maps them
// straight onto PDF operators. Run it once when the wordmark changes (macOS):
//
//   swift scripts/wordmark-outlines.swift <Fraunces variable .woff2> scripts/wordmark.svg
//
// The font used is Google Fonts' Fraunces v38 latin subset, checked in as
// `packages/frontend/tests/visual/fonts/fonts-gstatic-com-s-fraunces-v38-*.woff2`.

import CoreText
import Foundation

func fail(_ message: String) -> Never {
    FileHandle.standardError.write("\(message)\n".data(using: .utf8)!)
    exit(1)
}

let text = "Wafflebase"
let size: CGFloat = 30
let weight: CGFloat = 500
let opticalSize: CGFloat = 144
let letterSpacing = -0.025 * size
let lineHeight = 1.2 * size
let padding: CGFloat = 2

let args = CommandLine.arguments
guard args.count == 3 else { fail("usage: wordmark-outlines.swift <font.woff2> <out.svg>") }
guard let data = FileManager.default.contents(atPath: args[1]),
      let base = (CTFontManagerCreateFontDescriptorsFromData(data as CFData)
          as? [CTFontDescriptor])?.first
else { fail("cannot load \(args[1])") }

/// The four-letter tag of a variation axis as CoreText's numeric identifier.
func axis(_ tag: String) -> Int {
    tag.unicodeScalars.reduce(0) { $0 << 8 | Int($1.value) }
}
let descriptor = CTFontDescriptorCreateCopyWithAttributes(base, [
    kCTFontVariationAttribute: [axis("wght"): weight, axis("opsz"): opticalSize],
] as CFDictionary)
let font = CTFontCreateWithFontDescriptor(descriptor, size, nil)
let variation = CTFontCopyVariation(font) as? [Int: CGFloat] ?? [:]
guard variation[axis("wght")] == weight, variation[axis("opsz")] == opticalSize
else { fail("font has no wght/opsz axes: \(variation)") }

let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: [
    NSAttributedString.Key(kCTFontAttributeName as String): font,
    NSAttributedString.Key(kCTKernAttributeName as String): letterSpacing,
    NSAttributedString.Key(kCTLigatureAttributeName as String): 0,
]) as CFAttributedString)

// CSS centres the font's ascent + descent in the line box (half-leading).
// Blink rounds both to whole points and floors the half-leading above the
// baseline; matching it keeps the wordmark where the approved web render had
// it (here 29 + floor(-0.5) = 28, not the exact 28.85).
let ascent = CTFontGetAscent(font).rounded(), descent = CTFontGetDescent(font).rounded()
let baseline = ascent + ((lineHeight - ascent - descent) / 2).rounded(.down)
// `kCTKernAttributeName` adds the spacing after every glyph, the last
// included, as CSS letter-spacing does in Chromium.
let width = CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil)) + 2 * padding

let num = { (n: CGFloat) -> String in
    let s = String(format: "%.3f", Double(n))
        .replacingOccurrences(of: "0+$", with: "", options: .regularExpression)
        .replacingOccurrences(of: "\\.$", with: "", options: .regularExpression)
    return s == "-0" ? "0" : s
}
var commands: [String] = []
var glyphCount = 0
for run in CTLineGetGlyphRuns(line) as! [CTRun] {
    let count = CTRunGetGlyphCount(run)
    var glyphs = [CGGlyph](repeating: 0, count: count)
    var positions = [CGPoint](repeating: .zero, count: count)
    CTRunGetGlyphs(run, CFRange(location: 0, length: count), &glyphs)
    CTRunGetPositions(run, CFRange(location: 0, length: count), &positions)
    for (glyph, at) in zip(glyphs, positions) {
        glyphCount += 1
        // Glyph space is y up; flip onto the line box, y down.
        var place = CGAffineTransform(a: 1, b: 0, c: 0, d: -1,
                                      tx: padding + at.x, ty: baseline - at.y)
        guard let path = CTFontCreatePathForGlyph(font, glyph, &place) else { continue }
        var current = CGPoint.zero
        let pt = { (p: CGPoint) in "\(num(p.x)) \(num(p.y))" }
        path.applyWithBlock { element in
            let e = element.pointee, p = e.points
            switch e.type {
            case .moveToPoint:
                commands.append("M\(pt(p[0]))"); current = p[0]
            case .addLineToPoint:
                commands.append("L\(pt(p[0]))"); current = p[0]
            case .addQuadCurveToPoint:
                let c1 = CGPoint(x: current.x + 2 / 3 * (p[0].x - current.x),
                                 y: current.y + 2 / 3 * (p[0].y - current.y))
                let c2 = CGPoint(x: p[1].x + 2 / 3 * (p[0].x - p[1].x),
                                 y: p[1].y + 2 / 3 * (p[0].y - p[1].y))
                commands.append("C\(pt(c1)) \(pt(c2)) \(pt(p[1]))"); current = p[1]
            case .addCurveToPoint:
                commands.append("C\(pt(p[0])) \(pt(p[1])) \(pt(p[2]))"); current = p[2]
            case .closeSubpath:
                commands.append("Z")
            @unknown default:
                fail("unknown path element")
            }
        }
    }
}
guard glyphCount == text.count else { fail("expected \(text.count) glyphs, got \(glyphCount)") }

let svg = """
<svg xmlns="http://www.w3.org/2000/svg" width="\(num(width))" height="\(num(lineHeight))" viewBox="0 0 \(num(width)) \(num(lineHeight))" fill="#2A1E12">
  <!-- "Wafflebase" in Fraunces 500, opsz 144, 30pt, letter-spacing -0.025em,
       as outlines in its CSS line box. Generated by
       scripts/wordmark-outlines.swift; do not edit by hand. -->
  <path d="\(commands.joined())"/>
</svg>

"""
try svg.write(toFile: args[2], atomically: true, encoding: .utf8)
print("wrote \(args[2]) (\(num(width)) x \(num(lineHeight)) pt, \(glyphCount) glyphs)")
