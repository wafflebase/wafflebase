// The share sheet's state: credential → workspaces → Chat | Folder → send.

import Foundation

@MainActor
final class ShareModel: ObservableObject {
    enum Phase {
        case loading
        /// No usable credential; the app is the only way to get one.
        case signedOut(String)
        case failed(String)
        case ready
    }

    enum Destination: String, CaseIterable, Identifiable {
        case chat
        case folder

        var id: Self { self }
        var title: String { self == .chat ? "Chat" : "Folder" }
    }

    /// The server takes at most this many files per upload.
    static let maxFiles = 10

    @Published private(set) var phase = Phase.loading
    @Published private(set) var content = SharedContent()
    @Published private(set) var workspaces: [Workspace] = []
    @Published private(set) var channels: [Channel] = []
    @Published private(set) var folders: [Folder] = []
    @Published private(set) var loadingDestinations = false
    @Published var workspaceId: String? {
        didSet {
            if workspaceId != oldValue { loadDestinations() }
        }
    }
    @Published var destination = Destination.chat
    @Published var channelId: String?
    /// nil is the workspace root.
    @Published var folderId: String?
    @Published var message = ""
    /// 0 to 1 while sending.
    @Published private(set) var progress: Double?
    @Published private(set) var error: String?

    private let providers: [NSItemProvider]
    private let complete: () -> Void
    private let cancel: () -> Void
    private var api: ShareAPI?
    private var destinationsTask: Task<Void, Never>?
    /// One per share sheet, so a retry after a lost answer does not post the
    /// message twice.
    private let clientId = UUID().uuidString
    private let defaults = UserDefaults(suiteName: Credentials.appGroup)

    private enum Key {
        static let workspaceId = "share.workspaceId"
        static let destination = "share.destination"
        static let channelId = "share.channelId"
        static let folderId = "share.folderId"
    }

    static let signInMessage = "Open Wafflebase and sign in."
    static let signInAgainMessage = "Open Wafflebase to sign in again."

    init(items: [NSExtensionItem], complete: @escaping () -> Void, cancel: @escaping () -> Void) {
        providers = items.flatMap { $0.attachments ?? [] }
        self.complete = complete
        self.cancel = cancel
    }

    func start() async {
        phase = .loading
        guard let credentials = Credentials.load() else {
            phase = .signedOut(Self.signInMessage)
            return
        }
        guard !credentials.isExpired else {
            phase = .signedOut(Self.signInAgainMessage)
            return
        }
        let api = ShareAPI(credentials: credentials)
        self.api = api

        async let shared = SharedItems.load(from: providers)
        do {
            let me = try await api.me()
            content = await shared
            message = content.text
            workspaces = me.workspaces
            if let raw = defaults?.string(forKey: Key.destination),
               let saved = Destination(rawValue: raw)
            {
                destination = saved
            }
            let saved = defaults?.string(forKey: Key.workspaceId)
            phase = .ready
            workspaceId = workspaces.first { $0.id == saved }?.id ?? workspaces.first?.id
        } catch {
            content = await shared
            fail(error)
        }
    }

    private func loadDestinations() {
        destinationsTask?.cancel()
        channels = []
        folders = []
        channelId = nil
        folderId = nil
        guard let api, let workspaceId else { return }

        loadingDestinations = true
        destinationsTask = Task {
            do {
                async let channels = api.channels(workspaceId: workspaceId)
                async let folders = api.folders(workspaceId: workspaceId)
                let (loadedChannels, loadedFolders) = try await (channels, folders)
                guard !Task.isCancelled else { return }
                self.channels = loadedChannels
                self.folders = loadedFolders
                // The last destination, if it is still there.
                if workspaceId == defaults?.string(forKey: Key.workspaceId) {
                    let channel = defaults?.string(forKey: Key.channelId)
                    let folder = defaults?.string(forKey: Key.folderId)
                    channelId = loadedChannels.first { $0.id == channel }?.id
                    folderId = loadedFolders.first { $0.id == folder }?.id
                }
                loadingDestinations = false
            } catch {
                guard !Task.isCancelled else { return }
                loadingDestinations = false
                fail(error)
            }
        }
    }

    var channel: Channel? { channels.first { $0.id == channelId } }
    var folder: Folder? { folders.first { $0.id == folderId } }

    /// Why Send is off, when it is for something the user can fix.
    var hint: String? {
        if content.files.count > Self.maxFiles {
            return "Wafflebase takes up to \(Self.maxFiles) files at a time."
        }
        switch destination {
        case .chat:
            if content.files.isEmpty, message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                return "Add a message to send."
            }
        case .folder:
            if content.files.isEmpty { return "Only files can be saved to a folder. Choose Chat to send a link or text." }
        }
        return nil
    }

    var canSend: Bool {
        guard case .ready = phase, progress == nil, workspaceId != nil, hint == nil else { return false }
        return destination == .folder || channelId != nil
    }

    func send() async {
        guard canSend, let api, let workspaceId else { return }
        var form = MultipartForm()
        for file in content.files {
            form.add("files", file: file)
        }
        switch destination {
        case .chat:
            guard let channelId else { return }
            form.add("target", "channel")
            form.add("channelId", channelId)
            let text = message.trimmingCharacters(in: .whitespacesAndNewlines)
            if !text.isEmpty { form.add("text", text) }
            form.add("clientId", clientId)
        case .folder:
            form.add("target", "folder")
            if let folderId { form.add("folderId", folderId) }
        }

        error = nil
        progress = 0
        do {
            _ = try await api.upload(workspaceId: workspaceId, form: form) { [weak self] value in
                Task { @MainActor in
                    if self?.progress != nil { self?.progress = value }
                }
            }
            remember()
            SharedItems.remove(content)
            complete()
        } catch {
            progress = nil
            fail(error)
        }
    }

    func dismiss() {
        SharedItems.remove(content)
        cancel()
    }

    /// Ids only: the credential stays in the Keychain.
    private func remember() {
        defaults?.set(workspaceId, forKey: Key.workspaceId)
        defaults?.set(destination.rawValue, forKey: Key.destination)
        switch destination {
        case .chat: defaults?.set(channelId, forKey: Key.channelId)
        case .folder: defaults?.set(folderId, forKey: Key.folderId)
        }
    }

    private func fail(_ error: Error) {
        if case ShareAPIError.unauthorized = error {
            phase = .signedOut(Self.signInAgainMessage)
        } else if case .ready = phase {
            self.error = error.localizedDescription
        } else {
            phase = .failed(error.localizedDescription)
        }
    }
}
