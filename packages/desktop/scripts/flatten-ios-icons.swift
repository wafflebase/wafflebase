// Rewrites every PNG in an iOS app icon set without an alpha channel.
//
// App Store Connect rejects an app whose 1024px marketing icon has one, even
// a fully opaque one. `tauri icon --ios-color` paints the background but still
// writes RGBA files, so `pnpm icon` runs this afterwards (macOS only, like the
// iOS build itself). Any pixel that is not opaque is composited over `<color>`,
// the same `#RRGGBB` passed to `--ios-color`:
//
//   swift scripts/flatten-ios-icons.swift <AppIcon.appiconset> <color>

import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

func fail(_ message: String) -> Never {
    FileHandle.standardError.write("\(message)\n".data(using: .utf8)!)
    exit(1)
}

let args = CommandLine.arguments
guard args.count == 3, args[2].count == 7, args[2].hasPrefix("#"),
      let rgb = UInt32(args[2].dropFirst(), radix: 16)
else { fail("usage: flatten-ios-icons.swift <dir> <#RRGGBB>") }
let background = CGColor(
    srgbRed: CGFloat((rgb >> 16) & 0xFF) / 255, green: CGFloat((rgb >> 8) & 0xFF) / 255,
    blue: CGFloat(rgb & 0xFF) / 255, alpha: 1)
let dir = URL(fileURLWithPath: args[1], isDirectory: true)
let files = try FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)
    .filter { $0.pathExtension == "png" }
    .sorted { $0.lastPathComponent < $1.lastPathComponent }

for url in files {
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil)
    else { fail("cannot read \(url.path)") }
    let space = CGColorSpace(name: CGColorSpace.sRGB)!
    // RGB with an ignored padding byte: the encoder writes a PNG with no alpha.
    guard let context = CGContext(
        data: nil, width: image.width, height: image.height, bitsPerComponent: 8,
        bytesPerRow: 0, space: space,
        bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
    else { fail("cannot draw \(url.path)") }
    let rect = CGRect(x: 0, y: 0, width: image.width, height: image.height)
    context.setFillColor(background)
    context.fill(rect)
    context.draw(image, in: rect)
    guard let flat = context.makeImage(),
          let dest = CGImageDestinationCreateWithURL(
              url as CFURL, UTType.png.identifier as CFString, 1, nil)
    else { fail("cannot write \(url.path)") }
    CGImageDestinationAddImage(dest, flat, nil)
    guard CGImageDestinationFinalize(dest) else { fail("cannot write \(url.path)") }
    print("flattened \(url.lastPathComponent) (\(image.width)px)")
}
