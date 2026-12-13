import SwiftUI

/// Step 1: sign in to Beeper (free). Step 2: link WhatsApp, Messenger, Instagram, Telegram… through Beeper.
struct AccountsView: View {
    @EnvironmentObject var model: AppModel
    @State private var beeper: BeeperState?
    @State private var accounts: [Account] = []
    @State private var bridges: [Bridge] = []
    @State private var loading = false
    @State private var login: LoginTarget?

    var body: some View {
        NavigationStack {
            List {
                ErrorBanner().listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
                BeeperSignInSection(state: beeper, reload: { await load() })
                if beeper?.state == "ready" || model.overview.status?.signedIn == true {
                    Section("Linked accounts") {
                        if accounts.isEmpty { Text("Nothing linked yet. Pick a network below.").font(.footnote).foregroundColor(.secondary) }
                        ForEach(accounts) { acc in
                            HStack {
                                Image(systemName: Format.networkIcon(acc.network ?? acc.bridge?.id ?? "")).foregroundColor(.accentColor)
                                VStack(alignment: .leading) {
                                    Text(acc.network ?? acc.bridge?.id ?? "Account").font(.headline)
                                    Text(acc.displayName).font(.caption).foregroundColor(.secondary)
                                    if let s = acc.status { Text(s.replacingOccurrences(of: "_", with: " ")).font(.caption2).foregroundColor(acc.needsRelink ? .red : .green) }
                                }
                                Spacer()
                                if let bid = acc.bridge?.id {
                                    Button(acc.needsRelink ? "Re-link" : "Re-link") {
                                        login = LoginTarget(bridgeID: bid, title: acc.network ?? bid, accountID: acc.accountID, loginID: acc.loginID)
                                    }
                                    .buttonStyle(.bordered)
                                    .tint(acc.needsRelink ? .red : .accentColor)
                                }
                            }
                        }
                    }
                    Section {
                        ForEach(bridges.sorted(by: { rank($0) < rank($1) })) { b in
                            Button {
                                login = LoginTarget(bridgeID: b.id, title: b.title, accountID: nil, loginID: nil)
                            } label: {
                                HStack {
                                    Image(systemName: Format.networkIcon(b.title + b.id)).frame(width: 26)
                                    Text(b.title)
                                    Spacer()
                                    if (b.activeAccountCount ?? 0) > 0 { Text("linked").font(.caption).foregroundColor(.green) }
                                    Image(systemName: "chevron.right").font(.caption).foregroundColor(.secondary)
                                }
                            }
                        }
                    } header: { Text("Link a network") } footer: {
                        Text("Beeper's free plan allows one account per network. WhatsApp and Meta (Facebook/Instagram) don't allow unofficial apps — they can lock or ban an account. Use an account you can afford to lose, keep replies human, and keep auto-reply to people you know.")
                    }
                }
            }
            .navigationTitle("Accounts")
            .refreshable { await load() }
            .task { await load() }
            .sheet(item: $login, onDismiss: { Task { await load() } }) { t in LoginSessionView(target: t) }
        }
    }

    private func rank(_ b: Bridge) -> Int {
        let n = (b.title + b.id).lowercased()
        for (i, k) in ["whatsapp", "messenger", "facebook", "instagram", "telegram", "signal"].enumerated() where n.contains(k) { return i }
        return 99
    }

    private func load() async {
        guard let c = model.client else { return }
        loading = true
        defer { loading = false }
        do {
            beeper = try await c.beeperState()
            if beeper?.state == "ready" || model.overview.status?.signedIn == true {
                async let a = c.accounts()
                async let b = c.bridges()
                accounts = (try? await a) ?? []
                bridges = try await b
            }
        } catch { model.lastError = error.localizedDescription }
    }
}

struct LoginTarget: Identifiable {
    var bridgeID: String
    var title: String
    var accountID: String?
    var loginID: String?
    var id: String { bridgeID + (accountID ?? "") }
}

/// Beeper sign-in by email code, then confirm the server from the Beeper app (emoji) or with the recovery code.
struct BeeperSignInSection: View {
    @EnvironmentObject var model: AppModel
    let state: BeeperState?
    let reload: () async -> Void
    @State private var email = ""
    @State private var reqID: String?
    @State private var code = ""
    @State private var needsUsername = false
    @State private var username = ""
    @State private var terms = false
    @State private var recovery = ""
    @State private var showRecovery = false
    @State private var verification: Verification?

    var body: some View {
        Section {
            switch state?.state ?? "loading" {
            case "loading":
                HStack { ProgressView(); Text("Checking Beeper…").foregroundColor(.secondary) }
            case "ready":
                Label(linkedText, systemImage: "checkmark.circle.fill").foregroundColor(.green)
            case "needs-login":
                if reqID == nil {
                    Text("Sign in with your Beeper account (free). We'll email you a code.").font(.footnote)
                    TextField("Email", text: $email).keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                    Button("Send code") {
                        Task { await sendEmail() }
                    }
                    .disabled(!email.contains("@"))
                } else {
                    TextField("Code from the email", text: $code).keyboardType(.numberPad)
                    if needsUsername {
                        Text("That email has no Beeper account yet. Pick a username to create one.").font(.footnote)
                        TextField("Username", text: $username).textInputAutocapitalization(.never).autocorrectionDisabled()
                        Toggle("I accept the Beeper terms", isOn: $terms)
                        Link("Read the terms", destination: URL(string: "https://www.beeper.com/terms")!).font(.footnote)
                    }
                    Button(needsUsername ? "Create account" : "Sign in") { Task { await submitCode() } }
                        .disabled(code.isEmpty || (needsUsername && (username.isEmpty || !terms)))
                    Button("Start over", role: .cancel) { reqID = nil; code = ""; needsUsername = false }
                }
            default:
                Text("Signed in. Now confirm this server from the Beeper app on your phone.").font(.footnote)
                let v = verification ?? state?.verification
                if let v {
                    Text("Verification: \(v.state ?? "?")").font(.subheadline)
                    if v.state == "requested" && v.direction == "outgoing" { Text("Open Beeper on your phone and accept the request.").font(.caption).foregroundColor(.secondary) }
                    if let e = v.sas?.emojis { Text(e).font(.largeTitle); Text("Do these match the emoji in your Beeper app?").font(.caption) }
                    let acts = Set(v.availableActions ?? [])
                    if acts.contains("accept") { Button("Accept request") { act(v.id, "accept") } }
                    if acts.contains("sas.start") { Button("Compare emoji") { act(v.id, "sas.start") } }
                    if acts.contains("sas.confirm") { Button("They match") { act(v.id, "sas.confirm") } }
                    if acts.contains("cancel") { Button(v.sas?.emojis != nil ? "They don't match" : "Cancel", role: .destructive) { act(v.id, "cancel") } }
                    if let r = v.error?.reason { Text(r).foregroundColor(.red).font(.caption) }
                } else {
                    Button("Start verification") { Task { await model.run { try await $0.beeperVerify() }; await reload() } }
                }
                Button(showRecovery ? "Hide recovery code" : "Use my recovery code instead") { showRecovery.toggle() }.font(.footnote)
                if showRecovery || state?.state == "needs-secrets" {
                    SecureField("Recovery code", text: $recovery)
                    Button("Submit recovery code") { Task { await model.run { try await $0.beeperRecovery(recovery) }; await reload() } }.disabled(recovery.isEmpty)
                }
                Button("Refresh") { Task { await reload() } }.font(.footnote)
            }
        } header: { Text("1 · Beeper account") }
    }

    private var linkedText: String {
        if let u = state?.matrix?.userID { return "Beeper linked (" + u + ")" }
        return "Beeper linked"
    }

    private func sendEmail() async {
        guard let c = model.client else { return }
        do { reqID = try await c.beeperEmail(email) } catch { model.lastError = error.localizedDescription }
    }

    private func act(_ id: String, _ action: String) {
        Task {
            await model.run { try await $0.beeperVerifyAction(id, action) }
            try? await Task.sleep(nanoseconds: 800_000_000)
            await reload()
        }
    }

    private func submitCode() async {
        guard let c = model.client, let reqID else { return }
        do {
            let ok = try await c.beeperCode(reqID, code, username: needsUsername ? username : nil)
            if ok {
                await reload()
                await model.refresh()
            } else {
                needsUsername = true
            }
        } catch { model.lastError = error.localizedDescription }
    }
}
