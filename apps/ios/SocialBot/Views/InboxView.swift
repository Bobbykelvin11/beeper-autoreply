import SwiftUI

/// Messages that need you: human handoffs (money, emergencies…) and drafts waiting for approval.
struct InboxView: View {
    @EnvironmentObject var model: AppModel
    @State private var editing: Draft?

    var body: some View {
        NavigationStack {
            List {
                ErrorBanner().listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
                if model.handoffs.isEmpty && model.drafts.isEmpty {
                    VStack(spacing: 8) {
                        Image(systemName: "checkmark.seal.fill").font(.largeTitle).foregroundColor(.green)
                        Text("All clear").font(.headline)
                        Text("Drafts the bot wants to send and messages that need you will show here.").font(.footnote).foregroundColor(.secondary).multilineTextAlignment(.center)
                    }
                    .frame(maxWidth: .infinity).padding(.vertical, 30)
                }
                if !model.handoffs.isEmpty {
                    Section("Needs you (\(model.handoffs.count))") {
                        ForEach(model.handoffs) { h in
                            VStack(alignment: .leading, spacing: 6) {
                                HStack {
                                    Text(h.category.uppercased()).font(.caption2.bold()).padding(.horizontal, 6).padding(.vertical, 2)
                                        .background(Color.red.opacity(0.15)).cornerRadius(4)
                                    Text(h.chatTitle).font(.headline).lineLimit(1)
                                    Spacer()
                                    Text(Format.timeAgo(h.createdAt)).font(.caption).foregroundColor(.secondary)
                                }
                                Text(h.text).font(.subheadline)
                                if !h.reason.isEmpty { Text(h.reason).font(.caption).foregroundColor(.secondary) }
                                Text(h.network).font(.caption2).foregroundColor(.secondary)
                            }
                            .swipeActions {
                                Button("Done") { Task { await model.run { try await $0.resolveHandoff(h.id) }; await model.refresh() } }.tint(.green)
                            }
                        }
                    }
                }
                if !model.drafts.isEmpty {
                    Section("Approve replies (\(model.drafts.count))") {
                        ForEach(model.drafts) { d in
                            DraftRow(draft: d, onEdit: { editing = d })
                        }
                    }
                }
            }
            .navigationTitle("Inbox")
            .refreshable { await model.refresh() }
            .sheet(item: $editing) { d in DraftEditor(draft: d) }
        }
    }
}

struct DraftRow: View {
    @EnvironmentObject var model: AppModel
    let draft: Draft
    let onEdit: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Image(systemName: Format.networkIcon(draft.network)).foregroundColor(.accentColor)
                Text(draft.chatTitle).font(.headline).lineLimit(1)
                Spacer()
                Text(Format.timeAgo(draft.createdAt)).font(.caption).foregroundColor(.secondary)
            }
            Text("“\(draft.incomingText)”").font(.footnote).foregroundColor(.secondary).lineLimit(4)
            Text(draft.text).font(.subheadline).padding(8).frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.accentColor.opacity(0.12)).cornerRadius(8)
            if let h = draft.handoff, !h.isEmpty {
                Label("Sensitive: \(h)", systemImage: "exclamationmark.shield").font(.caption).foregroundColor(.red)
            }
            HStack {
                Button { Task { await model.run { try await $0.sendDraft(draft.id, text: nil) }; await model.refresh() } } label: { Label("Send", systemImage: "paperplane.fill") }
                    .buttonStyle(.borderedProminent)
                Button("Edit", action: onEdit).buttonStyle(.bordered)
                Spacer()
                Button(role: .destructive) { Task { await model.run { try await $0.rejectDraft(draft.id) }; await model.refresh() } } label: { Image(systemName: "trash") }
                    .buttonStyle(.bordered)
            }
        }
        .padding(.vertical, 4)
    }
}

struct DraftEditor: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    let draft: Draft
    @State private var text = ""

    var body: some View {
        NavigationStack {
            Form {
                Section("They said") { Text(draft.incomingText).font(.footnote) }
                Section("Your reply") { TextField("Reply", text: $text, axis: .vertical).lineLimit(4...12) }
            }
            .navigationTitle(draft.chatTitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Send") {
                        Task {
                            await model.run { try await $0.sendDraft(draft.id, text: text) }
                            await model.refresh()
                            dismiss()
                        }
                    }
                    .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            .onAppear { text = draft.text }
        }
    }
}
