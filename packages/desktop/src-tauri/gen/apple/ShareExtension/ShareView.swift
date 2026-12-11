// The share sheet: a workspace, Chat | Folder, the channel or folder, an
// optional message, Send.

import SwiftUI

struct ShareView: View {
    @ObservedObject var model: ShareModel

    var body: some View {
        NavigationStack {
            Group {
                switch model.phase {
                case .loading:
                    ProgressView()
                case let .signedOut(message):
                    Notice(systemImage: "person.crop.circle.badge.exclamationmark", message: message)
                case let .failed(message):
                    Notice(systemImage: "exclamationmark.triangle", message: message) {
                        Button("Try Again") { Task { await model.start() } }
                    }
                case .ready:
                    ShareForm(model: model)
                }
            }
            .navigationTitle("Wafflebase")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { model.dismiss() }
                }
                if case .ready = model.phase {
                    ToolbarItem(placement: .confirmationAction) {
                        if model.progress == nil {
                            Button("Send") { Task { await model.send() } }
                                .disabled(!model.canSend)
                        } else {
                            ProgressView()
                        }
                    }
                }
            }
        }
        .task { await model.start() }
    }
}

private struct Notice<Actions: View>: View {
    let systemImage: String
    let message: String
    @ViewBuilder var actions: () -> Actions

    var body: some View {
        VStack(spacing: 16) {
            Image(systemName: systemImage)
                .font(.system(size: 44))
                .foregroundStyle(.secondary)
            Text(message)
                .multilineTextAlignment(.center)
            actions()
        }
        .padding()
    }
}

extension Notice where Actions == EmptyView {
    init(systemImage: String, message: String) {
        self.init(systemImage: systemImage, message: message) { EmptyView() }
    }
}

private struct ShareForm: View {
    @ObservedObject var model: ShareModel

    var body: some View {
        Form {
            Section {
                Picker("Workspace", selection: $model.workspaceId) {
                    ForEach(model.workspaces) { workspace in
                        Text(workspace.name).tag(Optional(workspace.id))
                    }
                }
                Picker("Destination", selection: $model.destination) {
                    ForEach(ShareModel.Destination.allCases) { destination in
                        Text(destination.title).tag(destination)
                    }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
            }

            Section {
                switch model.destination {
                case .chat:
                    NavigationLink {
                        ChannelList(model: model)
                    } label: {
                        LabeledContent("Channel") {
                            if let channel = model.channel {
                                Label(channel.name, systemImage: channel.systemImage)
                            } else {
                                Text(model.loadingDestinations ? "Loading…" : "Choose")
                            }
                        }
                    }
                    TextField("Add a message", text: $model.message, axis: .vertical)
                        .lineLimit(1...6)
                case .folder:
                    NavigationLink {
                        FolderList(model: model)
                    } label: {
                        LabeledContent("Folder") {
                            Label(model.folder?.name ?? "Home", systemImage: model.folder == nil ? "house" : "folder")
                        }
                    }
                }
            }

            if !model.content.files.isEmpty {
                Section(model.content.files.count == 1 ? "1 file" : "\(model.content.files.count) files") {
                    ForEach(Array(model.content.files.enumerated()), id: \.offset) { _, file in
                        Label(file.filename, systemImage: file.systemImage)
                            .lineLimit(1)
                            .truncationMode(.middle)
                    }
                }
            }

            if let progress = model.progress {
                Section {
                    ProgressView(value: progress) { Text("Sending…") }
                }
            }
            if let message = model.error ?? model.hint {
                Section {
                    Text(message)
                        .foregroundStyle(model.error == nil ? Color.secondary : Color.red)
                }
            }
        }
        .disabled(model.progress != nil)
    }
}

private struct ChannelList: View {
    @ObservedObject var model: ShareModel
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""

    private var channels: [Channel] {
        let query = query.trimmingCharacters(in: .whitespaces)
        guard !query.isEmpty else { return model.channels }
        return model.channels.filter { $0.name.localizedCaseInsensitiveContains(query) }
    }

    var body: some View {
        List(channels) { channel in
            Button {
                model.channelId = channel.id
                dismiss()
            } label: {
                HStack {
                    Label(channel.name, systemImage: channel.systemImage)
                        .foregroundStyle(.primary)
                    Spacer()
                    if channel.id == model.channelId {
                        Image(systemName: "checkmark").foregroundStyle(.tint)
                    }
                }
            }
        }
        .overlay {
            if model.loadingDestinations {
                ProgressView()
            } else if model.channels.isEmpty {
                Text("No channels").foregroundStyle(.secondary)
            }
        }
        .searchable(text: $query)
        .navigationTitle("Channel")
    }
}

private struct FolderList: View {
    @ObservedObject var model: ShareModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        List {
            Section {
                row("Home", systemImage: "house", id: nil)
            }
            Section {
                OutlineGroup(FolderNode.tree(model.folders), children: \.children) { node in
                    row(node.folder.name, systemImage: "folder", id: node.folder.id)
                }
            }
        }
        .overlay {
            if model.loadingDestinations { ProgressView() }
        }
        .navigationTitle("Folder")
    }

    private func row(_ name: String, systemImage: String, id: String?) -> some View {
        Button {
            model.folderId = id
            dismiss()
        } label: {
            HStack {
                Label(name, systemImage: systemImage)
                    .foregroundStyle(.primary)
                Spacer()
                if id == model.folderId {
                    Image(systemName: "checkmark").foregroundStyle(.tint)
                }
            }
        }
    }
}

/// The flat folder list as a tree, by name at every level.
private struct FolderNode: Identifiable {
    let folder: Folder
    /// nil for a leaf, so `OutlineGroup` shows no disclosure arrow.
    let children: [FolderNode]?

    var id: String { folder.id }

    static func tree(_ folders: [Folder]) -> [FolderNode] {
        let ids = Set(folders.map(\.id))
        // A folder whose parent is missing shows at the top rather than not
        // at all.
        let byParent = Dictionary(grouping: folders) { folder in
            folder.parentId.flatMap { ids.contains($0) ? $0 : nil } ?? ""
        }
        func nodes(_ parent: String) -> [FolderNode] {
            (byParent[parent] ?? [])
                .sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
                .map { folder in
                    let children = nodes(folder.id)
                    return FolderNode(folder: folder, children: children.isEmpty ? nil : children)
                }
        }
        return nodes("")
    }
}

private extension Channel {
    var systemImage: String {
        switch kind {
        case "private": return "lock"
        case "dm": return "person"
        default: return "number"
        }
    }
}

private extension SharedFile {
    var systemImage: String {
        if mimeType.hasPrefix("image/") { return "photo" }
        if mimeType.hasPrefix("video/") { return "film" }
        if mimeType == "application/pdf" { return "doc.richtext" }
        return "doc"
    }
}
