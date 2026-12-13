import SwiftUI

/// First screen: paste the server address and the access key (CONTROL_SECRET).
struct ConnectView: View {
    @EnvironmentObject var model: AppModel
    @State private var server = ""
    @State private var secret = ""
    @State private var busy = false
    @State private var error: String?
    @State private var showKey = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    VStack(alignment: .leading, spacing: 8) {
                        Image(systemName: "bubble.left.and.text.bubble.right.fill").font(.system(size: 44)).foregroundColor(.accentColor)
                        Text("SocialBot").font(.largeTitle.bold())
                        Text("Your personal bot for WhatsApp, Messenger, Instagram, Telegram and more. Connect it to your server to start.")
                            .font(.subheadline).foregroundColor(.secondary)
                    }
                    .padding(.vertical, 6)
                }
                Section {
                    TextField("socialbot-xxxx.onrender.com", text: $server)
                        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                    HStack {
                        Group {
                            if showKey { TextField("Access key", text: $secret) } else { SecureField("Access key", text: $secret) }
                        }
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                        Button { showKey.toggle() } label: { Image(systemName: showKey ? "eye.slash" : "eye") }.buttonStyle(.borderless)
                    }
                    Button {
                        if let s = UIPasteboard.general.string { if server.isEmpty { server = s } else { secret = s } }
                    } label: { Label("Paste", systemImage: "doc.on.clipboard") }
                } header: { Text("Server") } footer: {
                    Text("Server: your Render address (https://….onrender.com) or your VM's IP. Access key: the CONTROL_SECRET you set when you created the server.")
                }
                if let error {
                    Section { Text(error).foregroundColor(.red).font(.footnote) }
                }
                Section {
                    Button {
                        Task { await connect() }
                    } label: {
                        HStack { Spacer(); if busy { ProgressView() } else { Text("Connect").bold() }; Spacer() }
                    }
                    .disabled(busy || server.isEmpty || secret.isEmpty)
                }
                Section("No server yet?") {
                    Text("Follow setup/README-render-phone.md in the GitHub repo: free Render server, no card, all from your phone (about 15 minutes).")
                        .font(.footnote).foregroundColor(.secondary)
                    Link("Open the setup guide", destination: URL(string: "https://github.com/Bobbykelvin11/beeper-autoreply/blob/main/setup/README-render-phone.md")!)
                }
            }
            .navigationTitle("Connect")
            .navigationBarTitleDisplayMode(.inline)
            .onAppear { if server.isEmpty { server = model.serverText } }
        }
    }

    private func connect() async {
        busy = true
        error = nil
        do { try await model.connect(server: server, secret: secret) } catch { self.error = error.localizedDescription }
        busy = false
    }
}
