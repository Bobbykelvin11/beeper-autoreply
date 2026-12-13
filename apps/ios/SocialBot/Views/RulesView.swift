import SwiftUI

/// Keyword triggers: "if a message has <words>, reply <text> / let AI answer / send it to me".
struct RulesView: View {
    @EnvironmentObject var model: AppModel
    @State private var rules: [KeywordRule] = []
    @State private var editing: KeywordRule?
    @State private var loaded = false

    var body: some View {
        List {
            ErrorBanner().listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
            Section {
                if rules.isEmpty { Text("No keyword replies yet. Example: “price, how much” → “Prices are on my page: …”").font(.footnote).foregroundColor(.secondary) }
                ForEach(rules) { r in
                    Button { editing = r } label: {
                        HStack {
                            VStack(alignment: .leading) {
                                Text(r.name.isEmpty ? Keywords.join(r.keywords) : r.name).font(.headline).foregroundColor(.primary)
                                Text(summary(r)).font(.caption).foregroundColor(.secondary).lineLimit(2)
                            }
                            Spacer()
                            Image(systemName: r.enabled ? "checkmark.circle.fill" : "pause.circle").foregroundColor(r.enabled ? .green : .secondary)
                        }
                    }
                }
                .onDelete { idx in rules.remove(atOffsets: idx); Task { await save() } }
            } footer: { Text("Rules are checked before the AI. Money/emergency messages still come to you.") }
        }
        .navigationTitle("Keyword replies")
        .toolbar { Button { editing = KeywordRule() } label: { Image(systemName: "plus") } }
        .task {
            guard !loaded, let c = model.client else { return }
            do { rules = try await c.rules(); loaded = true } catch { model.lastError = error.localizedDescription }
        }
        .sheet(item: $editing) { r in
            RuleEditor(rule: r) { updated in
                if let i = rules.firstIndex(where: { $0.id == updated.id && !updated.id.isEmpty }) { rules[i] = updated } else { rules.append(updated) }
                Task { await save() }
            }
        }
    }

    private func summary(_ r: KeywordRule) -> String {
        let when = "\(r.match == "exact" ? "Is exactly" : r.match == "starts-with" ? "Starts with" : "Contains"): \(Keywords.join(r.keywords))"
        switch r.action {
        case "handoff": return when + " → send to me"
        case "ignore": return when + " → stay silent"
        default: return when + " → " + (r.useAI ? "AI answers" : r.reply)
        }
    }

    private func save() async {
        guard let c = model.client else { return }
        do { rules = try await c.saveRules(rules) } catch { model.lastError = error.localizedDescription }
    }
}

struct RuleEditor: View {
    @Environment(\.dismiss) private var dismiss
    @State var rule: KeywordRule
    let onSave: (KeywordRule) -> Void
    @State private var words = ""

    init(rule: KeywordRule, onSave: @escaping (KeywordRule) -> Void) {
        _rule = State(initialValue: rule)
        _words = State(initialValue: Keywords.join(rule.keywords))
        self.onSave = onSave
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("When a message") {
                    Picker("Match", selection: $rule.match) {
                        Text("Contains").tag("contains"); Text("Is exactly").tag("exact"); Text("Starts with").tag("starts-with")
                    }
                    TextField("Keywords, comma separated", text: $words, axis: .vertical)
                        .onChange(of: words) { rule.keywords = Keywords.parse($0) }
                    Toggle("Any chat (not only chats I switched on)", isOn: $rule.anyChat)
                }
                Section("Then") {
                    Picker("Action", selection: $rule.action) {
                        Text("Reply").tag("reply"); Text("Send to me").tag("handoff"); Text("Stay silent").tag("ignore")
                    }
                    .pickerStyle(.segmented)
                    if rule.action == "reply" {
                        Toggle("AI writes it", isOn: $rule.useAI)
                        if rule.useAI {
                            TextField("Tell the AI what to say", text: $rule.aiInstruction, axis: .vertical).lineLimit(2...5)
                        } else {
                            TextField("Reply text ({name} = their first name)", text: $rule.reply, axis: .vertical).lineLimit(2...6)
                        }
                        Picker("Send", selection: $rule.mode) {
                            Text("Like the chat").tag("chat"); Text("Ask me first").tag("approve"); Text("Auto").tag("auto")
                        }
                    }
                }
                Section {
                    TextField("Name (optional)", text: $rule.name)
                    Toggle("On", isOn: $rule.enabled)
                }
                if let p = RuleCheck.problem(rule) { Section { Text(p).foregroundColor(.orange).font(.footnote) } }
            }
            .navigationTitle(rule.id.isEmpty ? "New rule" : "Edit rule")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { onSave(rule); dismiss() }.disabled(RuleCheck.problem(rule) != nil)
                }
            }
        }
    }
}

struct DigestsView: View {
    @EnvironmentObject var model: AppModel
    @State private var digests: [Digest] = []
    @State private var s = BotSettings()
    @State private var busy = false

    var body: some View {
        List {
            ErrorBanner().listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
            Section {
                Toggle("Daily digest", isOn: $s.digest.enabled)
                TimeField(label: "Time", value: $s.digest.time)
                Toggle("Push it to my phone", isOn: $s.digest.push)
                Toggle("Also post it to my Beeper Note to Self", isOn: $s.digest.sendToNoteToSelf)
                Button("Save") { Task { _ = await model.saveSettings(s) } }
                Button { Task { await runNow() } } label: { HStack { Text("Make one now"); if busy { Spacer(); ProgressView() } } }
            } footer: { Text("A short summary of who messaged, what the bot did, and what still needs you.") }
            ForEach(digests.reversed()) { d in
                Section(Date(timeIntervalSince1970: d.createdAt / 1000).formatted(date: .abbreviated, time: .shortened)) {
                    Text(d.text).font(.footnote).textSelection(.enabled)
                }
            }
        }
        .navigationTitle("Digest")
        .task { s = model.settings; await load() }
        .refreshable { await load() }
    }

    private func load() async {
        guard let c = model.client else { return }
        do { digests = try await c.digests() } catch { model.lastError = error.localizedDescription }
    }

    private func runNow() async {
        busy = true
        await model.run { try await $0.runDigest() }
        await load()
        busy = false
    }
}
