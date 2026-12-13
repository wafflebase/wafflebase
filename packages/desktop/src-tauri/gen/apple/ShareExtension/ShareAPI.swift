// The `/share/*` routes (docs/design/ios-share-extension.md, "API"), called
// with the share token as a Bearer. Nothing else on the server accepts it.

import Foundation

struct Workspace: Decodable, Identifiable, Hashable {
    let id: String
    let name: String
}

struct Me: Decodable {
    struct User: Decodable {
        /// A number: the server's user ids are integers.
        let id: Int
        let name: String
        let email: String
    }

    let user: User
    let workspaces: [Workspace]
}

struct Channel: Decodable, Identifiable, Hashable {
    let id: String
    /// `public`, `private` or `dm`.
    let kind: String
    /// A DM's is the other members' names.
    let name: String
    let lastMessageAt: String?
}

struct Folder: Decodable, Identifiable, Hashable {
    let id: String
    let name: String
    let parentId: String?
}

struct UploadResult: Decodable {
    struct Document: Decodable {
        let id: String
        let type: String
        let title: String
        let url: String
    }

    struct Message: Decodable {
        let id: String
        let channelId: String
    }

    let documents: [Document]
    let message: Message?
}

enum ShareAPIError: LocalizedError {
    /// The token expired or was revoked (signed out, or minted again).
    case unauthorized
    case server(status: Int, message: String?)

    var errorDescription: String? {
        switch self {
        case .unauthorized:
            return "Open Wafflebase to sign in again."
        case let .server(status, message):
            return message ?? "The server answered \(status)."
        }
    }
}

final class ShareAPI {
    private let credentials: Credentials
    // Ephemeral: no cookies or cache, the token is the only credential.
    private let session = URLSession(configuration: .ephemeral)

    init(credentials: Credentials) {
        self.credentials = credentials
    }

    func me() async throws -> Me {
        try await get("share/me")
    }

    /// Most recent first.
    func channels(workspaceId: String) async throws -> [Channel] {
        try await get("share/workspaces/\(workspaceId)/channels")
    }

    /// Every folder in the workspace, flat.
    func folders(workspaceId: String) async throws -> [Folder] {
        try await get("share/workspaces/\(workspaceId)/folders")
    }

    /// Streams `form` from a temporary file, so a large video never sits in
    /// memory: share extensions are killed past roughly 120 MB.
    func upload(
        workspaceId: String,
        form: MultipartForm,
        progress: @escaping (Double) -> Void
    ) async throws -> UploadResult {
        let body = try form.write()
        defer { try? FileManager.default.removeItem(at: body) }

        var request = request("share/workspaces/\(workspaceId)/uploads")
        request.httpMethod = "POST"
        request.setValue(form.contentType, forHTTPHeaderField: "Content-Type")
        let (data, response) = try await session.upload(
            for: request,
            fromFile: body,
            delegate: UploadProgress(progress)
        )
        try check(response, data)
        return try JSONDecoder().decode(UploadResult.self, from: data)
    }

    private func request(_ path: String) -> URLRequest {
        var request = URLRequest(url: credentials.backend.appendingPathComponent(path))
        request.setValue("Bearer \(credentials.token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        return request
    }

    private func get<T: Decodable>(_ path: String) async throws -> T {
        let (data, response) = try await session.data(for: request(path))
        try check(response, data)
        return try JSONDecoder().decode(T.self, from: data)
    }

    private func check(_ response: URLResponse, _ data: Data) throws {
        guard let http = response as? HTTPURLResponse else { return }
        if http.statusCode == 401 { throw ShareAPIError.unauthorized }
        guard (200..<300).contains(http.statusCode) else {
            throw ShareAPIError.server(status: http.statusCode, message: Self.message(in: data))
        }
    }

    /// A NestJS error body's `message`: a string, or the first of a
    /// validation error's list.
    private static func message(in data: Data) -> String? {
        guard let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { return nil }
        if let message = body["message"] as? String { return message }
        return (body["message"] as? [String])?.first
    }
}

/// Reports a single upload's progress, from 0 to 1.
private final class UploadProgress: NSObject, URLSessionTaskDelegate {
    private let report: (Double) -> Void

    init(_ report: @escaping (Double) -> Void) {
        self.report = report
    }

    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        didSendBodyData bytesSent: Int64,
        totalBytesSent: Int64,
        totalBytesExpectedToSend: Int64
    ) {
        guard totalBytesExpectedToSend > 0 else { return }
        report(Double(totalBytesSent) / Double(totalBytesExpectedToSend))
    }
}

/// A `multipart/form-data` body written to a temporary file part by part,
/// copying each file in chunks.
struct MultipartForm {
    private enum Part {
        case field(name: String, value: String)
        case file(name: String, file: SharedFile)
    }

    private let boundary = "wafflebase-\(UUID().uuidString)"
    private var parts: [Part] = []

    var contentType: String { "multipart/form-data; boundary=\(boundary)" }

    mutating func add(_ name: String, _ value: String) {
        parts.append(.field(name: name, value: value))
    }

    mutating func add(_ name: String, file: SharedFile) {
        parts.append(.file(name: name, file: file))
    }

    /// The body's file. The caller removes it.
    func write() throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("share-\(UUID().uuidString).multipart")
        guard FileManager.default.createFile(atPath: url.path, contents: nil) else {
            throw CocoaError(.fileWriteUnknown)
        }
        let out = try FileHandle(forWritingTo: url)
        defer { try? out.close() }

        func write(_ string: String) throws {
            try out.write(contentsOf: Data(string.utf8))
        }

        for part in parts {
            try write("--\(boundary)\r\n")
            switch part {
            case let .field(name, value):
                try write("Content-Disposition: form-data; name=\"\(Self.escape(name))\"\r\n\r\n")
                try write(value)
            case let .file(name, file):
                try write(
                    "Content-Disposition: form-data; name=\"\(Self.escape(name))\"; "
                        + "filename=\"\(Self.escape(file.filename))\"\r\n"
                        + "Content-Type: \(file.mimeType)\r\n\r\n"
                )
                let input = try FileHandle(forReadingFrom: file.url)
                defer { try? input.close() }
                while let chunk = try input.read(upToCount: 1 << 20), !chunk.isEmpty {
                    try out.write(contentsOf: chunk)
                }
            }
            try write("\r\n")
        }
        try write("--\(boundary)--\r\n")
        return url
    }

    /// Escapes a header parameter the way browsers do (UTF-8 kept as is).
    private static func escape(_ value: String) -> String {
        value
            .replacingOccurrences(of: "\r", with: "%0D")
            .replacingOccurrences(of: "\n", with: "%0A")
            .replacingOccurrences(of: "\"", with: "%22")
    }
}
