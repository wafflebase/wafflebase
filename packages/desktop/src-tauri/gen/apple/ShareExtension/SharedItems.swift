// What the host app shared: files (images, movies, documents) copied into the
// extension's temporary directory, and links and text gathered as one string.

import Foundation
import ImageIO
import UIKit
import UniformTypeIdentifiers

struct SharedFile {
    let url: URL
    let filename: String
    let mimeType: String
}

struct SharedContent {
    var files: [SharedFile] = []
    /// Shared text and web links, one per line.
    var text = ""
}

enum SharedItems {
    static func load(from providers: [NSItemProvider]) async -> SharedContent {
        var content = SharedContent()
        var lines: [String] = []
        for provider in providers {
            do {
                switch try await load(provider) {
                case let .file(file): content.files.append(file)
                case let .text(text): lines.append(text)
                case nil: break
                }
            } catch {
                // An item the host app cannot hand over is skipped; the rest
                // still go.
                continue
            }
        }
        content.text = lines.joined(separator: "\n")
        return content
    }

    /// Removes the copies `load` made.
    static func remove(_ content: SharedContent) {
        for file in content.files {
            try? FileManager.default.removeItem(at: file.url.deletingLastPathComponent())
        }
    }

    private enum Item {
        case file(SharedFile)
        case text(String)
    }

    private static func load(_ provider: NSItemProvider) async throws -> Item? {
        let types = provider.registeredTypeIdentifiers.compactMap { UTType($0) }

        // An image in a format the server keeps as an image goes as is, in
        // the first such type the host registered. Any other image (HEIC,
        // TIFF, or only the abstract public.image) is re-encoded as JPEG, or
        // it would arrive as a generic file.
        if let type = types.first(where: { imageTypes.contains($0) }) {
            return .file(try await copy(provider, type: type))
        }
        if let type = types.first(where: { $0.conforms(to: .image) }) {
            if let file = try await jpeg(provider, type: type) { return .file(file) }
            // A UIImage the host registered as an image type (often bare
            // public.image), rather than a file: what the system writes out
            // for it is an NSKeyedArchiver plist ImageIO cannot read, and
            // canLoadObject says no. The item itself is the UIImage.
            if let image = try? await item(UIImage.self, type: type, from: provider) {
                return .file(try jpeg(image, suggestedName: provider.suggestedName))
            }
            return .file(try await copy(provider, type: type))
        }
        // The same object under a type that is not an image one
        // (com.apple.uikit.image).
        if provider.canLoadObject(ofClass: UIImage.self) {
            return .file(try await jpeg(object: provider))
        }
        if let type = types.first(where: { $0.conforms(to: .audiovisualContent) }) {
            return .file(try await copy(provider, type: type))
        }
        // A file from Files or another app: its URL, or a typed payload.
        if types.contains(where: { $0.conforms(to: .fileURL) }) {
            let url = try await loadObject(URL.self, from: provider)
            return .file(try copy(url, suggestedName: provider.suggestedName))
        }
        if types.contains(where: { $0.conforms(to: .url) }) {
            let url = try await loadObject(URL.self, from: provider)
            return .text(url.absoluteString)
        }
        if types.contains(where: { $0.conforms(to: .plainText) }) {
            let text = try await loadObject(String.self, from: provider)
            return text.isEmpty ? nil : .text(text)
        }
        if let type = types.first(where: { $0.conforms(to: .data) }) {
            return .file(try await copy(provider, type: type))
        }
        return nil
    }

    /// The image formats the server stores as image documents.
    private static let imageTypes: [UTType] = [.jpeg, .png, .gif, .webP]

    private static func loadObject<T: _ObjectiveCBridgeable>(
        _: T.Type,
        from provider: NSItemProvider
    ) async throws -> T where T._ObjectiveCType: NSItemProviderReading {
        try await withCheckedThrowingContinuation { continuation in
            _ = provider.loadObject(ofClass: T.self) { value, error in
                if let value {
                    continuation.resume(returning: value)
                } else {
                    continuation.resume(throwing: error ?? CocoaError(.fileReadUnknown))
                }
            }
        }
    }

    /// The provider's file for `type`, copied out of the handler, after which
    /// the system deletes its own.
    private static func copy(_ provider: NSItemProvider, type: UTType) async throws -> SharedFile {
        try await withCheckedThrowingContinuation { continuation in
            _ = provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, error in
                guard let url else {
                    continuation.resume(throwing: error ?? CocoaError(.fileReadUnknown))
                    return
                }
                continuation.resume(with: Result {
                    try copy(url, suggestedName: provider.suggestedName, type: type)
                })
            }
        }
    }

    /// The provider's image for `type` as a JPEG, or nil if ImageIO cannot
    /// read what the provider hands over.
    private static func jpeg(_ provider: NSItemProvider, type: UTType) async throws -> SharedFile? {
        try await withCheckedThrowingContinuation { continuation in
            _ = provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, error in
                guard let url else {
                    continuation.resume(throwing: error ?? CocoaError(.fileReadUnknown))
                    return
                }
                continuation.resume(with: Result {
                    try jpeg(url, suggestedName: provider.suggestedName)
                })
            }
        }
    }

    /// The long edge a re-encoded image is capped at. The extension is
    /// killed at about 120 MB; decoding an 8000x6000 HEIC peaked near 88 MB
    /// at 3072 (122 MB at 4096), leaving room for the rest of the process.
    private static let maxPixelSize = 3072

    /// Re-encodes the primary image of `source` as `<name>.jpg`, upright and
    /// at most `maxPixelSize` on its long edge, keeping the EXIF and GPS
    /// metadata. ImageIO decodes straight to the capped size, so a 48 MP
    /// photo never sits in memory at full size. Nil if it fails.
    private static func jpeg(_ source: URL, suggestedName: String?) throws -> SharedFile? {
        let accessing = source.startAccessingSecurityScopedResource()
        defer { if accessing { source.stopAccessingSecurityScopedResource() } }

        guard let image = CGImageSourceCreateWithURL(source as CFURL, nil),
              CGImageSourceGetCount(image) > 0
        else { return nil }
        let index = CGImageSourceGetPrimaryImageIndex(image)
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
            kCGImageSourceShouldCacheImmediately: true,
        ]
        guard let pixels = CGImageSourceCreateThumbnailAtIndex(image, index, options as CFDictionary)
        else { return nil }

        // The transform already turned the pixels upright, and they may be
        // smaller: drop the orientation and dimensions the source recorded.
        let metadata = CGImageSourceCopyPropertiesAtIndex(image, index, nil) as? [CFString: Any] ?? [:]
        var properties: [CFString: Any] = [
            kCGImageDestinationLossyCompressionQuality: 0.9,
            kCGImagePropertyOrientation: 1,
        ]
        if var exif = metadata[kCGImagePropertyExifDictionary] as? [CFString: Any] {
            exif[kCGImagePropertyExifPixelXDimension] = nil
            exif[kCGImagePropertyExifPixelYDimension] = nil
            properties[kCGImagePropertyExifDictionary] = exif
        }
        if let gps = metadata[kCGImagePropertyGPSDictionary] {
            properties[kCGImagePropertyGPSDictionary] = gps
        }

        let directory = try newDirectory()
        let destination = directory.appendingPathComponent(
            jpegName(suggestedName, fallback: source.lastPathComponent)
        )
        guard let output = CGImageDestinationCreateWithURL(
            destination as CFURL, UTType.jpeg.identifier as CFString, 1, nil
        ) else {
            try? FileManager.default.removeItem(at: directory)
            return nil
        }
        CGImageDestinationAddImage(output, pixels, properties as CFDictionary)
        guard CGImageDestinationFinalize(output) else {
            try? FileManager.default.removeItem(at: directory)
            return nil
        }
        return SharedFile(url: destination, filename: destination.lastPathComponent, mimeType: "image/jpeg")
    }

    /// The provider's UIImage as a JPEG.
    private static func jpeg(object provider: NSItemProvider) async throws -> SharedFile {
        let image: UIImage = try await withCheckedThrowingContinuation { continuation in
            _ = provider.loadObject(ofClass: UIImage.self) { object, error in
                if let image = object as? UIImage {
                    continuation.resume(returning: image)
                } else {
                    continuation.resume(throwing: error ?? CocoaError(.fileReadUnknown))
                }
            }
        }
        return try jpeg(image, suggestedName: provider.suggestedName)
    }

    /// The item the host registered for `type`, if it is a `T`.
    private static func item<T>(_: T.Type, type: UTType, from provider: NSItemProvider) async throws -> T {
        try await withCheckedThrowingContinuation { continuation in
            provider.loadItem(forTypeIdentifier: type.identifier) { item, error in
                if let value = item as? T {
                    continuation.resume(returning: value)
                } else {
                    continuation.resume(throwing: error ?? CocoaError(.fileReadUnknown))
                }
            }
        }
    }

    /// `image` as a JPEG, at most `maxPixelSize` on its long edge. The host
    /// already holds it decoded, so only the copy that is drawn smaller adds
    /// to the extension's memory.
    private static func jpeg(_ image: UIImage, suggestedName: String?) throws -> SharedFile {
        guard let data = capped(image).jpegData(compressionQuality: 0.9) else {
            throw CocoaError(.fileWriteUnknown)
        }
        let directory = try newDirectory()
        let destination = directory.appendingPathComponent(
            jpegName(suggestedName, fallback: "")
        )
        try data.write(to: destination)
        return SharedFile(url: destination, filename: destination.lastPathComponent, mimeType: "image/jpeg")
    }

    /// `image` drawn at most `maxPixelSize` pixels on its long edge.
    private static func capped(_ image: UIImage) -> UIImage {
        let width = image.size.width * image.scale
        let height = image.size.height * image.scale
        let longEdge = max(width, height)
        guard longEdge > CGFloat(maxPixelSize) else { return image }
        let factor = CGFloat(maxPixelSize) / longEdge
        let size = CGSize(width: (width * factor).rounded(), height: (height * factor).rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: size, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: size))
        }
    }

    /// `<name>.jpg` from the host's suggested name, else `fallback`, else
    /// `image`, without the original extension.
    private static func jpegName(_ suggestedName: String?, fallback: String) -> String {
        let name = suggestedName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        var base = ((name.isEmpty ? fallback : name) as NSString)
            .deletingPathExtension
            .replacingOccurrences(of: "/", with: "-")
        if base.isEmpty { base = "image" }
        return "\(base).jpg"
    }

    /// Copies `source` into a directory of its own, so two files with the
    /// same name do not collide and the name sent is the original one.
    private static func copy(
        _ source: URL,
        suggestedName: String?,
        type: UTType? = nil
    ) throws -> SharedFile {
        let accessing = source.startAccessingSecurityScopedResource()
        defer { if accessing { source.stopAccessingSecurityScopedResource() } }

        var type = type ?? UTType(filenameExtension: source.pathExtension) ?? .data
        var filename = filename(source, suggestedName: suggestedName, type: type)
        // Neither the name nor the type says what this is (public.data, or
        // the abstract public.image): read the first bytes instead.
        if (filename as NSString).pathExtension.isEmpty, type.preferredMIMEType == nil,
           let sniffed = sniff(source), let ext = sniffed.preferredFilenameExtension
        {
            type = sniffed
            filename += ".\(ext)"
        }
        let directory = try newDirectory()
        let destination = directory.appendingPathComponent(filename)
        try FileManager.default.copyItem(at: source, to: destination)

        let mimeType = UTType(filenameExtension: destination.pathExtension)?.preferredMIMEType
            ?? type.preferredMIMEType
            ?? "application/octet-stream"
        return SharedFile(url: destination, filename: filename, mimeType: mimeType)
    }

    private static func newDirectory() throws -> URL {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        return directory
    }

    private static func sniff(_ file: URL) -> UTType? {
        guard let handle = try? FileHandle(forReadingFrom: file) else { return nil }
        defer { try? handle.close() }
        return (try? handle.read(upToCount: 16)).flatMap(sniff)
    }

    /// The format a file's first bytes announce, for the formats the server
    /// treats specially.
    static func sniff(_ header: Data) -> UTType? {
        let bytes = [UInt8](header.prefix(16))
        func has(_ prefix: [UInt8], at offset: Int = 0) -> Bool {
            bytes.count >= offset + prefix.count
                && Array(bytes[offset ..< offset + prefix.count]) == prefix
        }
        func has(_ ascii: String, at offset: Int = 0) -> Bool {
            has(Array(ascii.utf8), at: offset)
        }
        if has([0xFF, 0xD8, 0xFF]) { return .jpeg }
        if has([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) { return .png }
        if has("GIF8") { return .gif }
        if has("RIFF"), has("WEBP", at: 8) { return .webP }
        if has("%PDF") { return .pdf }
        // ISO base media: "ftyp" then the major brand.
        if has("ftyp", at: 4) {
            if ["heic", "heix", "hevc", "hevx", "heim", "heis"].contains(where: { has($0, at: 8) }) {
                return .heic
            }
            if ["mif1", "msf1", "heif"].contains(where: { has($0, at: 8) }) {
                return .heif
            }
        }
        return nil
    }

    /// The host's suggested name with the type's extension, else the file's
    /// own name.
    private static func filename(_ source: URL, suggestedName: String?, type: UTType) -> String {
        guard let name = suggestedName?.trimmingCharacters(in: .whitespacesAndNewlines),
              !name.isEmpty
        else { return source.lastPathComponent }
        let safe = name.replacingOccurrences(of: "/", with: "-")
        let ext = source.pathExtension.isEmpty
            ? type.preferredFilenameExtension
            : source.pathExtension
        guard let ext, (safe as NSString).pathExtension.lowercased() != ext.lowercased()
        else { return safe }
        return "\(safe).\(ext)"
    }
}

// NSItemProvider is documented as safe to use from any thread; its load
// callbacks arrive on arbitrary queues.
extension NSItemProvider: @retroactive @unchecked Sendable {}
