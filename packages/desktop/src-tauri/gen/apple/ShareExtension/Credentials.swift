// The share token the app's shell keeps in the shared Keychain item
// (docs/design/ios-share-extension.md, "How the token reaches the Keychain").
// The extension only reads it: minting, rotating and deleting stay in the app.

import Foundation
import Security

struct Credentials: Decodable {
    struct User: Decodable {
        let name: String
        let email: String
    }

    /// The frontend origin the app is signed in to.
    let server: String
    /// The backend API base (origin, plus a path prefix if the API has one)
    /// the `/share/*` routes live under.
    let backend: URL
    /// `wfs_…`, accepted by the `/share/*` routes only.
    let token: String
    /// ISO 8601.
    let expiresAt: String
    let user: User

    /// Both the App Group and the Keychain access group the item lives in.
    static let appGroup = "group.io.wafflebase.app"
    static let service = "io.wafflebase.share"
    static let account = "credentials"

    /// The item, or nil when the app has not written one (never signed in,
    /// or signed out) or it cannot be read.
    static func load() -> Credentials? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecAttrAccessGroup as String: appGroup,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data
        else { return nil }
        return try? JSONDecoder().decode(Credentials.self, from: data)
    }

    /// Past `expiresAt`. The app mints a new token on its next page load, so
    /// opening it is the way back. An unparsable date is left to the server.
    var isExpired: Bool {
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let date = parser.date(from: expiresAt)
            ?? ISO8601DateFormatter().date(from: expiresAt)
        guard let date else { return false }
        return date <= Date()
    }
}
