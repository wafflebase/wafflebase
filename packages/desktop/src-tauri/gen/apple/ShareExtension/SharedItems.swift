// What the host app shared: files (images, movies, documents) copied into the
// extension's temporary directory, and links and text gathered as one string.

import Foundation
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

        // Images and movies keep the type the host registered first, so a
        // HEIC photo stays HEIC and the server sees the original.
        if let type = types.first(where: { $0.conforms(to: .image) })
            ?? types.first(where: { $0.conforms(to: .audiovisualContent) })
        {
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

    /// Copies `source` into a directory of its own, so two files with the
    /// same name do not collide and the name sent is the original one.
    private static func copy(
        _ source: URL,
        suggestedName: String?,
        type: UTType? = nil
    ) throws -> SharedFile {
        let accessing = source.startAccessingSecurityScopedResource()
        defer { if accessing { source.stopAccessingSecurityScopedResource() } }

        let type = type ?? UTType(filenameExtension: source.pathExtension) ?? .data
        let filename = filename(source, suggestedName: suggestedName, type: type)
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let destination = directory.appendingPathComponent(filename)
        try FileManager.default.copyItem(at: source, to: destination)

        let mimeType = UTType(filenameExtension: destination.pathExtension)?.preferredMIMEType
            ?? type.preferredMIMEType
            ?? "application/octet-stream"
        return SharedFile(url: destination, filename: filename, mimeType: mimeType)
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
