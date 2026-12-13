import SwiftUI

@main
struct SocialBotApp: App {
    @StateObject private var model = AppModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(model)
                .onChange(of: phase) { p in
                    if p == .active && model.client != nil { model.startPolling() } else { model.stopPolling() }
                }
        }
    }
}

struct RootView: View {
    @EnvironmentObject var model: AppModel
    var body: some View {
        if model.client == nil {
            ConnectView()
        } else {
            TabView {
                HomeView().tabItem { Label("Home", systemImage: "house.fill") }
                InboxView().tabItem { Label("Inbox", systemImage: "tray.full.fill") }
                    .badge(model.drafts.count + model.handoffs.count)
                ChatsView().tabItem { Label("Chats", systemImage: "bubble.left.and.bubble.right.fill") }
                AccountsView().tabItem { Label("Accounts", systemImage: "link") }
                MoreView().tabItem { Label("More", systemImage: "ellipsis.circle.fill") }
            }
            .onAppear { model.startPolling() }
        }
    }
}

/// Small red banner for the last error.
struct ErrorBanner: View {
    @EnvironmentObject var model: AppModel
    var body: some View {
        if let e = model.lastError {
            HStack(alignment: .top) {
                Image(systemName: "exclamationmark.triangle.fill")
                Text(e).font(.footnote)
                Spacer()
                Button { model.lastError = nil } label: { Image(systemName: "xmark") }
            }
            .foregroundColor(.white)
            .padding(10)
            .background(Color.red.opacity(0.85))
            .cornerRadius(10)
            .padding(.horizontal)
        }
    }
}
