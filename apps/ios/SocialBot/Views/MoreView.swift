import SwiftUI

struct MoreView: View {
    @EnvironmentObject var model: AppModel
    @State private var confirmDisconnect = false

    var body: some View {
        NavigationStack {
            List {
                ErrorBanner().listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
                Section("Automations") {
                    NavigationLink { AwaySettingsView() } label: { Label("Away & busy", systemImage: "moon.fill") }
                    NavigationLink { RulesView() } label: { Label("Keyword replies", systemImage: "text.badge.checkmark") }
                    NavigationLink { HandoffSettingsView() } label: { Label("Send to me (money, emergencies…)", systemImage: "hand.raised.fill") }
                    NavigationLink { DigestsView() } label: { Label("Daily digest", systemImage: "newspaper.fill") }
                }
                Section("Memory") {
                    NavigationLink { MemoryView() } label: { Label("What the bot remembers", systemImage: "brain.head.profile") }
                    NavigationLink { BackupView() } label: { Label("Cloud backup", systemImage: "icloud.and.arrow.up") }
                }
                Section("Bot") {
                    NavigationLink { AISettingsView() } label: { Label("AI & personality", systemImage: "sparkles") }
                    NavigationLink { NotificationsView() } label: { Label("Notifications", systemImage: "bell.badge.fill") }
                }
                Section {
                    LabeledContent("Server", value: URL(string: model.serverText)?.host ?? model.serverText)
                    LabeledContent("App", value: (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? "")
                    Button("Disconnect this phone", role: .destructive) { confirmDisconnect = true }
                }
            }
            .navigationTitle("More")
            .confirmationDialog("Forget the server address and key on this phone? The bot keeps running.", isPresented: $confirmDisconnect, titleVisibility: .visible) {
                Button("Disconnect", role: .destructive) { model.disconnect() }
            }
        }
    }
}

/// Shared "edit a copy of settings, then Save" pattern.
struct SettingsForm<Content: View>: View {
    @EnvironmentObject var model: AppModel
    let title: String
    @Binding var draft: BotSettings
    let onLoad: ((inout BotSettings) -> Void)?
    let content: () -> Content
    @State private var saved = false
    @State private var loaded = false

    init(title: String, draft: Binding<BotSettings>, onLoad: ((inout BotSettings) -> Void)? = nil, @ViewBuilder content: @escaping () -> Content) {
        self.title = title
        self._draft = draft
        self.onLoad = onLoad
        self.content = content
    }

    var body: some View {
        Form {
            content()
            Section {
                Button(saved ? "Saved ✓" : "Save") {
                    Task { saved = await model.saveSettings(draft); if saved { draft = model.settings } }
                }
            }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            if !loaded {
                var d = model.settings
                onLoad?(&d)
                draft = d
                loaded = true
            }
        }
        .onChange(of: draft) { _ in saved = false }
    }
}

struct AwaySettingsView: View {
    @State private var s = BotSettings()
    private let dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

    var body: some View {
        SettingsForm(title: "Away & busy", draft: $s) {
            Section {
                Picker("Right now", selection: $s.away.status) {
                    Text("Available").tag("off"); Text("Away").tag("away"); Text("Busy").tag("busy")
                }
                .pickerStyle(.segmented)
            } footer: { Text("While away or busy, people get one short note (at most every \(s.away.cooldownHours)h per chat).") }
            Section("Schedule") {
                Toggle("Away on a schedule", isOn: $s.away.scheduleEnabled)
                if s.away.scheduleEnabled {
                    TimeField(label: "From", value: $s.away.start)
                    TimeField(label: "Until", value: $s.away.end)
                    HStack {
                        ForEach(0..<7, id: \.self) { d in
                            let on = s.away.days.contains(d)
                            Button(dayNames[d]) {
                                if on { s.away.days.removeAll { $0 == d } } else { s.away.days.append(d); s.away.days.sort() }
                            }
                            .font(.caption2.bold()).padding(6).background(on ? Color.accentColor : Color.gray.opacity(0.2))
                            .foregroundColor(on ? .white : .primary).cornerRadius(6).buttonStyle(.plain)
                        }
                    }
                    TextField("Time zone", text: $s.away.timeZone).textInputAutocapitalization(.never).autocorrectionDisabled()
                }
            }
            Section("Messages") {
                TextField("Away message ({name} = their first name)", text: $s.away.message, axis: .vertical).lineLimit(2...5)
                TextField("Busy message", text: $s.away.busyMessage, axis: .vertical).lineLimit(2...5)
                Toggle("Let AI word it (follows the chat's language)", isOn: $s.away.useAI)
                Stepper("Repeat at most every \(s.away.cooldownHours)h", value: $s.away.cooldownHours, in: 1...72)
                Toggle("Answer every direct chat while away", isOn: $s.away.includeAllDirectChats)
            }
            Section("Quiet hours (no auto-sending)") {
                Toggle("Quiet hours", isOn: $s.quietHours.enabled)
                if s.quietHours.enabled {
                    TimeField(label: "From", value: $s.quietHours.start)
                    TimeField(label: "Until", value: $s.quietHours.end)
                    Picker("During quiet hours", selection: $s.quietHours.behavior) {
                        Text("Ask me first").tag("hold-for-approval")
                        Text("Stay silent").tag("ignore")
                    }
                }
            }
        }
    }
}

/// "HH:MM" text field with a red hint when invalid.
struct TimeField: View {
    let label: String
    @Binding var value: String
    var body: some View {
        HStack {
            Text(label)
            Spacer()
            TextField("HH:MM", text: $value).keyboardType(.numbersAndPunctuation).multilineTextAlignment(.trailing).frame(width: 90)
                .foregroundColor(TimeCheck.valid(value) ? .primary : .red)
        }
    }
}

struct HandoffSettingsView: View {
    @State private var s = BotSettings()
    @State private var extra = ""

    var body: some View {
        SettingsForm(title: "Send to me", draft: $s, onLoad: { d in extra = Keywords.join(d.handoff.extraKeywords) }) {
            Section {
                Toggle("Flag sensitive messages for me", isOn: $s.handoff.enabled)
                Toggle("Money & payments", isOn: $s.handoff.categories.money)
                Toggle("Emergencies & health", isOn: $s.handoff.categories.emergency)
                Toggle("Codes, passwords & account security", isOn: $s.handoff.categories.security)
                Toggle("Legal & police", isOn: $s.handoff.categories.legal)
            } footer: { Text("These never get an automatic reply. You get a push and they show in Inbox › Needs you.") }
            Section("Extra words that should come to me") {
                TextField("e.g. landlord, rent, visa", text: Binding(get: { extra }, set: { extra = $0; s.handoff.extraKeywords = Keywords.parse($0) }), axis: .vertical)
                Toggle("Still write a draft for me to approve", isOn: $s.handoff.draftAnyway)
            }
        }
    }
}

struct AISettingsView: View {
    @EnvironmentObject var model: AppModel
    @State private var s = BotSettings()
    @State private var test = "How far, you dey come today?"
    @State private var testReply: String?

    var body: some View {
        SettingsForm(title: "AI & personality", draft: $s) {
            Section {
                Picker("New chats", selection: $s.defaultMode) {
                    Text("Ask me first").tag("approve"); Text("Auto-reply").tag("auto")
                }
                Toggle("Answer every direct chat (not only ones I switch on)", isOn: $s.allowAllDirectChats)
                Toggle("Group chats too", isOn: $s.allowGroups)
            } header: { Text("Reply mode") }
            Section("You") {
                TextField("Your name", text: $s.ownerName)
                TextField("About you / persona", text: $s.persona, axis: .vertical).lineLimit(2...6)
                TextField("How you write (e.g. short, friendly, emojis sometimes)", text: $s.style, axis: .vertical).lineLimit(2...5)
                Toggle("Match Pidgin when they write Pidgin (otherwise clean English)", isOn: $s.languageAware)
                Stepper("Max reply length: \(s.maxReplyChars)", value: $s.maxReplyChars, in: 100...2000, step: 50)
            }
            Section {
                TextField("Base URL", text: $s.provider.baseURL).textInputAutocapitalization(.never).autocorrectionDisabled()
                TextField("Model", text: $s.provider.model).textInputAutocapitalization(.never).autocorrectionDisabled()
                SecureField("API key (leave as is to keep)", text: $s.provider.apiKey)
            } header: { Text("AI (free)") } footer: {
                Text("Free option: make a key at console.groq.com (no card). Any OpenAI-compatible server works, including your own Ollama.")
            }
            Section("Try it") {
                TextField("Test message", text: $test)
                Button("Test AI reply") {
                    Task {
                        guard let c = model.client else { return }
                        do { testReply = try await c.testAI(test) ?? "(no reply)" } catch { testReply = error.localizedDescription }
                    }
                }
                if let testReply { Text(testReply).font(.footnote) }
            }
            Section("Limits") {
                Stepper("Per chat per hour: \(s.rateLimits.perChatPerHour)", value: $s.rateLimits.perChatPerHour, in: 1...60)
                Stepper("All chats per hour: \(s.rateLimits.globalPerHour)", value: $s.rateLimits.globalPerHour, in: 1...300)
            }
        }
    }
}

struct NotificationsView: View {
    @State private var s = BotSettings()

    var body: some View {
        SettingsForm(title: "Notifications", draft: $s, onLoad: { d in if d.push.ntfyTopic.isEmpty { d.push.ntfyTopic = Format.randomTopic() } }) {
            Section {
                Toggle("Push to my phone (ntfy, free)", isOn: $s.push.ntfyEnabled)
                HStack {
                    TextField("Topic", text: $s.push.ntfyTopic).textInputAutocapitalization(.never).autocorrectionDisabled()
                    Button("New") { s.push.ntfyTopic = Format.randomTopic() }.buttonStyle(.bordered)
                }
                TextField("Server", text: $s.push.ntfyServer).textInputAutocapitalization(.never).autocorrectionDisabled()
                Toggle("Include message text in the push", isOn: $s.push.includeText)
                Button { UIPasteboard.general.string = s.push.ntfyTopic } label: { Label("Copy topic", systemImage: "doc.on.doc") }
                Link("Get the free ntfy app", destination: URL(string: "https://apps.apple.com/app/ntfy/id1625396347")!)
            } footer: {
                Text("Install ntfy, tap +, and subscribe to the same topic. Anyone who knows the topic can read it, so keep it random and leave \"include text\" off.")
            }
        }
    }
}
