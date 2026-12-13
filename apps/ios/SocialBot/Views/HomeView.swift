import SwiftUI

struct HomeView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        NavigationStack {
            List {
                ErrorBanner().listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
                Section {
                    Toggle(isOn: Binding(get: { model.settings.enabled }, set: { v in
                        var s = model.settings; s.enabled = v
                        Task { _ = await model.saveSettings(s); await model.refresh() }
                    })) {
                        VStack(alignment: .leading) {
                            Text("Bot is \(model.settings.enabled ? "ON" : "OFF")").font(.headline)
                            Text(model.settings.defaultMode == "auto" ? "Replies by itself in Auto chats" : "Asks you first by default").font(.caption).foregroundColor(.secondary)
                        }
                    }
                    if model.overview.status?.signedIn == false {
                        Label("Beeper is not signed in yet — open Accounts.", systemImage: "exclamationmark.circle").foregroundColor(.orange)
                    }
                    if model.overview.status?.provider?.hasKey == false {
                        Label("No AI key yet — add a free Groq key in More › AI.", systemImage: "key").foregroundColor(.orange)
                    }
                }
                Section("Status") {
                    Picker("Away", selection: Binding(get: { model.settings.away.status }, set: { v in
                        model.settings.away.status = v
                        Task { await model.run { try await $0.setAway(v) }; await model.refresh() }
                    })) {
                        Text("Available").tag("off")
                        Text("Away").tag("away")
                        Text("Busy").tag("busy")
                    }
                    .pickerStyle(.segmented)
                    if let a = model.overview.away, !a.isEmpty {
                        Label("Now: \(a)", systemImage: "moon.fill").font(.footnote).foregroundColor(.secondary)
                    }
                }
                Section("Today") {
                    stat("Waiting for you", "\(model.overview.pendingDrafts)", "tray.full")
                    stat("Needs a human", "\(model.overview.openHandoffs)", "hand.raised.fill")
                    stat("Chats on", "\(model.overview.chatsOn) (\(model.overview.chatsAuto) auto)", "bubble.left.and.bubble.right")
                    stat("Keyword rules", "\(model.overview.rules)", "text.badge.checkmark")
                    if let m = model.overview.memory {
                        stat("Memory", "\(m.facts) facts · \(m.contacts) people", "brain.head.profile")
                    }
                    if let b = model.overview.backup, b.enabled {
                        stat("Cloud backup", b.lastBackupAt > 0 ? Format.timeAgo(b.lastBackupAt) : "not yet", "icloud.and.arrow.up")
                    }
                }
                if let d = model.overview.lastDigest {
                    Section("Latest digest · \(Format.timeAgo(d.createdAt))") {
                        Text(d.text).font(.footnote)
                    }
                }
                Section {
                    HStack {
                        Text("Server").foregroundColor(.secondary)
                        Spacer()
                        Text("v\(model.overview.status?.version ?? "?") · \(URL(string: model.serverText)?.host ?? "")").font(.caption).lineLimit(1)
                    }
                    if let t = model.lastRefresh {
                        Text("Updated \(t.formatted(date: .omitted, time: .shortened))").font(.caption).foregroundColor(.secondary)
                    }
                }
            }
            .navigationTitle("SocialBot")
            .refreshable { await model.refresh() }
        }
    }

    private func stat(_ title: String, _ value: String, _ icon: String) -> some View {
        HStack {
            Label(title, systemImage: icon)
            Spacer()
            Text(value).foregroundColor(.secondary)
        }
    }
}
