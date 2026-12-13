import SwiftUI

/// The bot's cloud memory: facts about you, people, promises and conversation summaries. All editable.
struct MemoryView: View {
    @EnvironmentObject var model: AppModel
    @State private var mem: MemoryOverview?
    @State private var newFact = ""
    @State private var s = BotSettings()
    @State private var editing: Fact?

    var body: some View {
        List {
            ErrorBanner().listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
            if let st = mem?.stats {
                Section { Text("\(st.facts) facts · \(st.contacts) people · \(st.summaries) summaries · \(st.promises) open promises").font(.footnote) }
            }
            Section {
                ForEach(mem?.owner ?? []) { f in
                    Text(f.text).onTapGesture { editing = f }
                }
                .onDelete { idx in
                    let ids = idx.compactMap { mem?.owner[$0].id }
                    Task { for id in ids { await model.run { try await $0.deleteFact(id) } }; await load() }
                }
                HStack {
                    TextField("Add a fact about you (e.g. I'm in Rhode Island)", text: $newFact)
                    Button("Add") {
                        let t = newFact
                        Task { await model.run { _ = try await $0.addFact(scope: "owner", chatID: nil, kind: "fact", text: t) }; newFact = ""; await load() }
                    }
                    .disabled(newFact.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            } header: { Text("About you") } footer: { Text("The bot uses these when it replies. Tap to edit, swipe to delete. It never stores passwords or codes.") }
            Section("People") {
                if (mem?.contacts ?? []).isEmpty { Text("Nothing yet. The bot learns as chats happen.").font(.footnote).foregroundColor(.secondary) }
                ForEach(mem?.contacts ?? []) { c in
                    NavigationLink { ContactMemoryView(chatID: c.chatID, title: c.name) } label: {
                        VStack(alignment: .leading) {
                            Text(c.name.isEmpty ? c.chatID : c.name).font(.headline)
                            Text(contactLine(c)).font(.caption).foregroundColor(.secondary)
                        }
                    }
                }
            }
            Section("Learning") {
                Toggle("Memory on", isOn: $s.memory.enabled)
                Toggle("Learn from chats automatically", isOn: $s.memory.autoLearn)
                Toggle("Learn facts about me", isOn: $s.memory.learnOwnerFacts)
                Stepper("Summarize every \(s.memory.summarizeEvery) messages", value: $s.memory.summarizeEvery, in: 4...100, step: 2)
                Button("Save") { Task { _ = await model.saveSettings(s) } }
            }
        }
        .navigationTitle("Memory")
        .task { s = model.settings; await load() }
        .refreshable { await load() }
        .sheet(item: $editing) { f in FactEditor(fact: f) { await load() } }
    }

    private func contactLine(_ c: ContactMemory) -> String {
        var s = c.network + " · \(c.factCount) facts"
        if c.promiseCount > 0 { s += " · \(c.promiseCount) promises" }
        return s
    }

    private func load() async {
        guard let c = model.client else { return }
        do { mem = try await c.memory() } catch { model.lastError = error.localizedDescription }
    }
}

struct FactEditor: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    let fact: Fact
    let onDone: () async -> Void
    @State private var text = ""
    @State private var done = false

    var body: some View {
        NavigationStack {
            Form {
                TextField("Fact", text: $text, axis: .vertical).lineLimit(2...6)
                if fact.kind == "promise" { Toggle("Done", isOn: $done) }
                Button("Delete", role: .destructive) {
                    Task { await model.run { try await $0.deleteFact(fact.id) }; await onDone(); dismiss() }
                }
            }
            .navigationTitle(fact.kind == "promise" ? "Promise" : "Fact")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        Task { await model.run { _ = try await $0.updateFact(fact.id, ["text": text, "done": done]) }; await onDone(); dismiss() }
                    }
                }
            }
            .onAppear { text = fact.text; done = fact.done }
        }
    }
}

struct ContactMemoryView: View {
    @EnvironmentObject var model: AppModel
    let chatID: String
    let title: String
    @State private var detail: ContactDetail?
    @State private var about = ""
    @State private var newFact = ""
    @State private var editing: Fact?
    @State private var confirmForget = false

    var body: some View {
        List {
            ErrorBanner().listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
            Section("About them") {
                TextField("e.g. My cousin in Lagos, likes football", text: $about, axis: .vertical).lineLimit(2...5)
                Button("Save") { Task { await model.run { try await $0.setAbout(chatID, about) } } }
            }
            Section("Facts & promises") {
                ForEach(detail?.facts ?? []) { f in
                    HStack {
                        if f.kind == "promise" { Image(systemName: f.done ? "checkmark.circle.fill" : "circle").foregroundColor(f.done ? .green : .orange) }
                        Text(f.text)
                    }
                    .onTapGesture { editing = f }
                }
                HStack {
                    TextField("Add a fact", text: $newFact)
                    Button("Add") {
                        let t = newFact
                        Task { await model.run { _ = try await $0.addFact(scope: "contact", chatID: chatID, kind: "fact", text: t) }; newFact = ""; await load() }
                    }
                    .disabled(newFact.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            Section("Summaries") {
                ForEach(detail?.summaries ?? []) { s in
                    VStack(alignment: .leading) {
                        Text(s.text).font(.footnote)
                        Text(Format.timeAgo(s.createdAt)).font(.caption2).foregroundColor(.secondary)
                    }
                }
                Button("Summarize now") { Task { await model.run { try await $0.summarize(chatID) }; await load() } }
            }
            if let recent = detail?.recent, !recent.isEmpty {
                Section("Recent messages the bot saw") {
                    ForEach(Array(recent.suffix(15).enumerated()), id: \.offset) { _, t in
                        Text((t.fromMe ? "You: " : "Them: ") + t.text).font(.caption).foregroundColor(t.fromMe ? .accentColor : .primary)
                    }
                }
            }
            Section { Button("Forget everything about this chat", role: .destructive) { confirmForget = true } }
        }
        .navigationTitle(title.isEmpty ? "Memory" : title)
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .refreshable { await load() }
        .sheet(item: $editing) { f in FactEditor(fact: f) { await load() } }
        .confirmationDialog("Delete all memory for this chat?", isPresented: $confirmForget, titleVisibility: .visible) {
            Button("Forget", role: .destructive) { Task { await model.run { try await $0.forgetContact(chatID) }; await load() } }
        }
    }

    private func load() async {
        guard let c = model.client else { return }
        do {
            detail = try await c.contact(chatID)
            about = detail?.contact?.about ?? ""
        } catch { model.lastError = error.localizedDescription }
    }
}

struct BackupView: View {
    @EnvironmentObject var model: AppModel
    @State private var status: BackupStatus?
    @State private var repo = ""
    @State private var token = ""
    @State private var hours = 12
    @State private var enabled = false
    @State private var busy = false
    @State private var confirmRestore = false

    var body: some View {
        Form {
            ErrorBanner().listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
            if let st = status {
                Section("Status") {
                    LabeledContent("Last backup", value: st.lastBackupAt > 0 ? Format.timeAgo(st.lastBackupAt) : "never")
                    if st.lastBackupBytes > 0 { LabeledContent("Size", value: ByteCountFormatter.string(fromByteCount: Int64(st.lastBackupBytes), countStyle: .file)) }
                    if !st.lastError.isEmpty { Text(st.lastError).foregroundColor(.red).font(.caption) }
                }
            }
            Section {
                Toggle("Back up memory automatically", isOn: $enabled)
                TextField("yourname/socialbot-memory", text: $repo).textInputAutocapitalization(.never).autocorrectionDisabled()
                SecureField(status?.hasToken == true ? "Token saved (paste to replace)" : "GitHub token", text: $token)
                Stepper("Every \(hours)h", value: $hours, in: 1...168)
                Button("Save") { Task { await save() } }
            } header: { Text("Private GitHub repo (free)") } footer: {
                Text("Make a PRIVATE repo, then a fine-grained token with Contents: read & write for that repo only. Backups are encrypted with your access key before they leave the server.")
            }
            Section {
                Button { Task { await runNow() } } label: { HStack { Text("Back up now"); if busy { Spacer(); ProgressView() } } }
                Button("Restore from backup", role: .destructive) { confirmRestore = true }
            }
        }
        .navigationTitle("Cloud backup")
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .confirmationDialog("Replace the server's memory with the last backup?", isPresented: $confirmRestore, titleVisibility: .visible) {
            Button("Restore", role: .destructive) { Task { await model.run { try await $0.restoreBackup() }; await load() } }
        }
    }

    private func load() async {
        guard let c = model.client else { return }
        do {
            let st = try await c.backup()
            status = st; repo = st.repo; hours = st.intervalHours; enabled = st.enabled
        } catch { model.lastError = error.localizedDescription }
    }

    private func save() async {
        guard let c = model.client else { return }
        var patch: [String: Any] = ["repo": repo, "intervalHours": hours, "enabled": enabled]
        if !token.isEmpty { patch["token"] = token }
        do { status = try await c.configureBackup(patch); token = ""; model.lastError = nil } catch { model.lastError = error.localizedDescription }
    }

    private func runNow() async {
        guard let c = model.client else { return }
        busy = true
        do { status = try await c.runBackup(); model.lastError = nil } catch { model.lastError = error.localizedDescription }
        busy = false
    }
}
