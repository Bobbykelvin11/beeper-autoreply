import SwiftUI

/// Every chat with an Off / Ask first / Auto switch.
struct ChatsView: View {
    @EnvironmentObject var model: AppModel
    @State private var search = ""
    @State private var filter = "all"
    @State private var loading = false

    var shown: [Chat] {
        model.chats.filter { c in
            let m = BotMode.of(c, defaultMode: model.settings.defaultMode)
            let passFilter: Bool
            switch filter {
            case "on": passFilter = m != .off
            case "vip": passFilter = c.tag == "vip"
            case "blocked": passFilter = c.tag == "blocked"
            default: passFilter = true
            }
            return passFilter && (search.isEmpty || c.title.localizedCaseInsensitiveContains(search) || c.network.localizedCaseInsensitiveContains(search))
        }
    }

    var body: some View {
        NavigationStack {
            List {
                ErrorBanner().listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
                Picker("Show", selection: $filter) {
                    Text("All").tag("all"); Text("On").tag("on"); Text("VIP").tag("vip"); Text("Blocked").tag("blocked")
                }
                .pickerStyle(.segmented)
                if loading && model.chats.isEmpty { HStack { Spacer(); ProgressView(); Spacer() } }
                if !loading && model.chats.isEmpty {
                    Text("No chats yet. Sign in to Beeper and link an account in the Accounts tab, then pull to refresh.").font(.footnote).foregroundColor(.secondary)
                }
                ForEach(shown) { chat in
                    NavigationLink { ChatDetailView(chat: chat) } label: { ChatRow(chat: chat) }
                }
            }
            .searchable(text: $search)
            .navigationTitle("Chats")
            .refreshable { await model.loadChats(refresh: true) }
            .task {
                if model.chats.isEmpty {
                    loading = true
                    await model.loadChats(refresh: false)
                    loading = false
                }
            }
        }
    }
}

struct ChatRow: View {
    @EnvironmentObject var model: AppModel
    let chat: Chat

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Image(systemName: Format.networkIcon(chat.network)).foregroundColor(.accentColor)
                Text(chat.title).font(.headline).lineLimit(1)
                if chat.tag == "vip" { Image(systemName: "star.fill").foregroundColor(.yellow) }
                if chat.tag == "blocked" { Image(systemName: "nosign").foregroundColor(.red) }
                Spacer()
                Text(chat.network).font(.caption2).foregroundColor(.secondary)
            }
            Picker("Mode", selection: Binding(get: { BotMode.of(chat, defaultMode: model.settings.defaultMode) }, set: { m in
                Task { await update(m.patch) }
            })) {
                ForEach(BotMode.allCases) { Text($0.label).tag($0) }
            }
            .pickerStyle(.segmented)
        }
        .padding(.vertical, 2)
    }

    private func update(_ patch: [String: Any]) async {
        guard let c = model.client else { return }
        do {
            let updated = try await c.updateChat(chat.chatID, patch)
            if let i = model.chats.firstIndex(where: { $0.chatID == chat.chatID }) { model.chats[i] = updated }
        } catch { model.lastError = error.localizedDescription }
    }
}

struct ChatDetailView: View {
    @EnvironmentObject var model: AppModel
    let chat: Chat
    @State private var instructions = ""
    @State private var tag = "normal"
    @State private var saved = false

    var body: some View {
        Form {
            Section {
                ChatRow(chat: model.chats.first(where: { $0.chatID == chat.chatID }) ?? chat)
            } footer: {
                Text("Ask first: the bot drafts, you approve in Inbox. Auto: it replies by itself (money, emergencies and other sensitive messages still come to you).")
            }
            Section("Who is this") {
                Picker("Tag", selection: $tag) {
                    Text("Normal").tag("normal")
                    Text("⭐ VIP").tag("vip")
                    Text("Blocked").tag("blocked")
                }
                .pickerStyle(.segmented)
                Text(tag == "vip" ? "VIP: always ask you first and send you a push." : tag == "blocked" ? "Blocked: the bot never answers this chat." : "Normal rules apply.")
                    .font(.caption).foregroundColor(.secondary)
            }
            Section("Special instructions for this chat") {
                TextField("e.g. This is my cousin, reply in Pidgin and keep it short", text: $instructions, axis: .vertical).lineLimit(2...6)
            }
            Section {
                Button(saved ? "Saved ✓" : "Save") { Task { await save() } }
                NavigationLink("What the bot remembers") { ContactMemoryView(chatID: chat.chatID, title: chat.title) }
            }
        }
        .navigationTitle(chat.title)
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { instructions = chat.instructions; tag = chat.tag.isEmpty ? "normal" : chat.tag }
    }

    private func save() async {
        guard let c = model.client else { return }
        do {
            let updated = try await c.updateChat(chat.chatID, ["instructions": instructions, "tag": tag])
            if let i = model.chats.firstIndex(where: { $0.chatID == chat.chatID }) { model.chats[i] = updated }
            saved = true
        } catch { model.lastError = error.localizedDescription }
    }
}
