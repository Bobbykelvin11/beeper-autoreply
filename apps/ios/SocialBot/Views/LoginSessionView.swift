import SwiftUI
import WebKit

/// Walks through one network login: choose a method, then fill fields / scan a QR / type a pairing code / sign in on the web page.
struct LoginSessionView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    let target: LoginTarget
    @State private var flows: [LoginFlow] = []
    @State private var session: LoginSession?
    @State private var values: [String: String] = [:]
    @State private var busy = false
    @State private var error: String?
    @State private var poll: Task<Void, Never>?
    @State private var showWeb = false

    var body: some View {
        NavigationStack {
            Form {
                if let error { Section { Text(error).foregroundColor(.red).font(.footnote) } }
                if session == nil {
                    Section {
                        if flows.isEmpty && busy { HStack { ProgressView(); Text("Loading…") } }
                        ForEach(flows) { f in
                            Button { Task { await start(f.id) } } label: {
                                VStack(alignment: .leading) {
                                    Text(f.name ?? f.id).font(.headline)
                                    if let d = f.description { Text(d).font(.caption).foregroundColor(.secondary) }
                                }
                            }
                        }
                    } header: { Text("How do you want to sign in?") } footer: { Text(tip) }
                } else if let s = session {
                    stepView(s)
                }
            }
            .navigationTitle(target.accountID == nil ? "Link \(target.title)" : "Re-link \(target.title)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(session?.status == "complete" ? "Done" : "Cancel") { Task { await close() } }
                }
            }
            .task { await loadFlows() }
            .onDisappear { poll?.cancel() }
            .sheet(isPresented: $showWeb) {
                if let s = session, let step = s.currentStep {
                    CookieLoginSheet(step: step) { fields in
                        showWeb = false
                        Task { await submit(step: step, type: "cookies", fields: fields) }
                    }
                }
            }
        }
    }

    private var tip: String {
        let n = target.title.lowercased()
        if n.contains("whatsapp") { return "WhatsApp: pick QR or pairing code. Show the QR on your other phone and scan it with WhatsApp › Linked devices, or type the pairing code there. WhatsApp may ban accounts that use unofficial apps." }
        if n.contains("messenger") || n.contains("facebook") { return "Messenger: if the web sign-in doesn't finish, try the username/password (\"Messenger Lite\") method. Turn on 2FA with an authenticator app first. Meta may ask for a checkpoint or lock the account." }
        if n.contains("instagram") { return "Instagram: sign in on the page that opens. Meta may ask you to confirm it was you." }
        return "Pick a method to continue."
    }

    @ViewBuilder private func stepView(_ s: LoginSession) -> some View {
        if s.status == "complete" {
            Section { Label("\(target.title) is linked. The bot will see new messages in a minute.", systemImage: "checkmark.circle.fill").foregroundColor(.green) }
        } else if s.status == "failed" || s.status == "cancelled" {
            Section {
                Text(s.error?.message ?? "Sign-in \(s.status).").foregroundColor(.red)
                Button("Try again") { session = nil; error = nil }
            }
        } else if let step = s.currentStep {
            if let ins = step.instructions, !ins.isEmpty { Section { Text(ins).font(.footnote) } }
            switch step.type {
            case "user_input":
                Section {
                    ForEach(step.fields ?? []) { f in
                        let binding = Binding(get: { values[f.id] ?? f.initialValue ?? "" }, set: { values[f.id] = $0 })
                        if f.type == "password" {
                            SecureField(f.label ?? f.id, text: binding)
                        } else {
                            TextField(f.label ?? f.placeholder ?? f.id, text: binding)
                                .textInputAutocapitalization(.never).autocorrectionDisabled()
                                .keyboardType(f.type == "phone_number" ? .phonePad : f.type == "email" ? .emailAddress : .default)
                        }
                    }
                    Button { Task { await submit(step: step, type: "user_input", fields: collected(step)) } } label: {
                        HStack { Text("Continue"); if busy { Spacer(); ProgressView() } }
                    }
                    .disabled(busy)
                }
            case "cookies":
                Section {
                    Text("A web page opens. Sign in there like normal; SocialBot picks up the sign-in automatically.").font(.footnote)
                    Button("Open sign-in page") { showWeb = true }
                }
            case "display_and_wait":
                Section {
                    if step.display?.type == "qr", let data = step.display?.data, let img = QRCode.image(data) {
                        Image(uiImage: img).interpolation(.none).resizable().scaledToFit().frame(maxWidth: 260).frame(maxWidth: .infinity)
                        Text("Scan this from the app on your other phone (Settings › Linked devices › Link a device). It refreshes by itself.").font(.caption)
                        ShareLink(item: Image(uiImage: img), preview: SharePreview("Login QR", image: Image(uiImage: img))) { Label("Share QR", systemImage: "square.and.arrow.up") }
                    } else if let data = step.display?.data {
                        Text(data).font(.system(.largeTitle, design: .monospaced)).bold().frame(maxWidth: .infinity).textSelection(.enabled)
                        Button { UIPasteboard.general.string = data } label: { Label("Copy code", systemImage: "doc.on.doc") }
                        Text("Type this code in the app on your other phone (WhatsApp › Linked devices › Link with phone number instead).").font(.caption)
                    }
                    HStack { ProgressView(); Text("Waiting…").foregroundColor(.secondary) }
                }
            default:
                Section { HStack { ProgressView(); Text("Working… (\(step.type))") } }
            }
        } else {
            Section { HStack { ProgressView(); Text("Working…") } }
        }
    }

    private func collected(_ step: LoginStep) -> [String: String] {
        var out: [String: String] = [:]
        for f in step.fields ?? [] { out[f.id] = values[f.id] ?? f.initialValue ?? "" }
        return out
    }

    private func loadFlows() async {
        guard let c = model.client, session == nil else { return }
        busy = true
        defer { busy = false }
        do {
            flows = try await c.flows(target.bridgeID)
            if flows.count == 1 { await start(flows[0].id) }
        } catch { self.error = error.localizedDescription }
    }

    private func start(_ flowID: String) async {
        guard let c = model.client else { return }
        busy = true
        defer { busy = false }
        do {
            session = try await c.startLogin(target.bridgeID, flowID: flowID, accountID: target.accountID, loginID: target.loginID)
            error = nil
            startPolling()
        } catch { self.error = error.localizedDescription }
    }

    private func submit(step: LoginStep, type: String, fields: [String: String]?) async {
        guard let c = model.client, let s = session else { return }
        busy = true
        defer { busy = false }
        do {
            session = try await c.submitStep(target.bridgeID, s.loginSessionID, step: step.stepID ?? "", type: type, fields: fields)
            values = [:]
            error = nil
        } catch { self.error = error.localizedDescription }
    }

    /// QR codes and pairing codes change while we wait, so keep asking the server.
    private func startPolling() {
        poll?.cancel()
        poll = Task {
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 2_500_000_000)
                guard let c = model.client, let s = session, !s.isFinished else { break }
                if s.currentStep?.type == "display_and_wait" || s.currentStep == nil {
                    if let next = try? await c.loginState(target.bridgeID, s.loginSessionID) { session = next }
                }
            }
        }
    }

    private func close() async {
        poll?.cancel()
        if let c = model.client, let s = session, !s.isFinished { try? await c.cancelLogin(target.bridgeID, s.loginSessionID) }
        dismiss()
    }
}

/// Opens the network's sign-in page in a private web view and hands back the cookies the bridge asked for.
struct CookieLoginSheet: View {
    let step: LoginStep
    let onDone: ([String: String]) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var missing: [String] = []
    @State private var trigger = 0

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                if !missing.isEmpty {
                    Text("Not signed in yet (missing \(missing.joined(separator: ", "))). Finish signing in, then tap Done.")
                        .font(.caption).padding(8).frame(maxWidth: .infinity).background(Color.orange.opacity(0.2))
                }
                CookieWebView(step: step, trigger: trigger) { values, missing in
                    if missing.isEmpty { onDone(values) } else { self.missing = missing }
                }
            }
            .navigationTitle("Sign in")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Done") { trigger += 1 } }
            }
        }
    }
}

struct CookieWebView: UIViewRepresentable {
    let step: LoginStep
    let trigger: Int
    let onResult: ([String: String], [String]) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .nonPersistent()
        let web = WKWebView(frame: .zero, configuration: cfg)
        web.navigationDelegate = context.coordinator
        if let ua = step.userAgent, !ua.isEmpty { web.customUserAgent = ua }
        if let s = step.url, let url = URL(string: s) { web.load(URLRequest(url: url)) }
        context.coordinator.web = web
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {
        context.coordinator.parent = self
        if trigger != context.coordinator.lastTrigger {
            context.coordinator.lastTrigger = trigger
            context.coordinator.collect(manual: true)
        }
    }

    final class Coordinator: NSObject, WKNavigationDelegate {
        var parent: CookieWebView
        weak var web: WKWebView?
        var lastTrigger = 0
        var finished = false
        init(_ parent: CookieWebView) { self.parent = parent }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            if CookieCollector.finalURLMatches(webView.url?.absoluteString ?? "", pattern: parent.step.expectedFinalURLRegex) { collect(manual: false) }
        }

        func collect(manual: Bool) {
            guard let web, !finished else { return }
            let fields = parent.step.fields ?? []
            web.configuration.websiteDataStore.httpCookieStore.getAllCookies { cookies in
                var jar: [String: String] = [:]
                for c in cookies { jar[c.name] = c.value }
                let keys = fields.filter { $0.type == "local_storage" }.map { $0.name ?? $0.id }
                let js = "JSON.stringify(Object.fromEntries(" + (try! String(data: JSONSerialization.data(withJSONObject: keys), encoding: .utf8)!) + ".map(k => [k, localStorage.getItem(k) || ''])))"
                web.evaluateJavaScript(js) { result, _ in
                    var ls: [String: String] = [:]
                    if let s = result as? String, let d = s.data(using: .utf8), let obj = try? JSONSerialization.jsonObject(with: d) as? [String: String] { ls = obj }
                    let r = CookieCollector.collect(fields: fields, cookies: jar, localStorage: ls)
                    if r.missing.isEmpty { self.finished = true; self.parent.onResult(r.values, []) } else if manual { self.parent.onResult([:], r.missing) }
                }
            }
        }
    }
}
