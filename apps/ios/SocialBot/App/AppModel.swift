import Foundation
import SwiftUI

@MainActor
final class AppModel: ObservableObject {
    @Published var client: APIClient?
    @Published var serverText: String = UserDefaults.standard.string(forKey: "server") ?? ""
    @Published var overview = Overview()
    @Published var drafts: [Draft] = []
    @Published var handoffs: [Handoff] = []
    @Published var chats: [Chat] = []
    @Published var settings = BotSettings()
    @Published var lastError: String?
    @Published var lastRefresh: Date?

    private var pollTask: Task<Void, Never>?

    init() {
        if let url = try? ServerAddress.normalize(serverText), let secret = Keychain.load(account: "access-key") {
            client = APIClient(base: url, secret: secret, transport: URLSessionTransport())
        }
    }

    /// Checks the address and key against the server, then saves them.
    func connect(server: String, secret: String) async throws {
        let url = try ServerAddress.normalize(server)
        let key = secret.trimmingCharacters(in: .whitespacesAndNewlines)
        guard key.count >= 12 else { throw APIError(status: 0, message: "The access key is at least 12 characters (the CONTROL_SECRET you set on the server).") }
        let c = APIClient(base: url, secret: key, transport: URLSessionTransport())
        do {
            _ = try await c.ping()
        } catch let e as APIError {
            throw e
        } catch {
            throw APIError(status: 0, message: "Can't reach \(url.host ?? "the server"). If it's on Render's free plan it may be waking up — wait a minute and try again.")
        }
        overview = try await c.overview()
        UserDefaults.standard.set(url.absoluteString, forKey: "server")
        Keychain.save(key, account: "access-key")
        serverText = url.absoluteString
        client = c
        await refresh()
    }

    func disconnect() {
        stopPolling()
        Keychain.delete(account: "access-key")
        client = nil
        drafts = []; handoffs = []; chats = []; overview = Overview()
    }

    func refresh() async {
        guard let c = client else { return }
        do {
            async let ov = c.overview()
            async let d = c.drafts()
            async let h = c.handoffs()
            async let s = c.settings()
            overview = try await ov
            drafts = try await d
            handoffs = try await h
            settings = try await s
            lastRefresh = Date()
            lastError = nil
        } catch {
            lastError = error.localizedDescription
        }
    }

    func loadChats(refresh: Bool) async {
        guard let c = client else { return }
        do { chats = try await c.chats(refresh: refresh) } catch { lastError = error.localizedDescription }
    }

    /// Polls while the app is open (no paid push service needed; optional free ntfy push covers when it's closed).
    func startPolling() {
        guard pollTask == nil else { return }
        pollTask = Task { [weak self] in
            while !Task.isCancelled {
                await self?.refresh()
                try? await Task.sleep(nanoseconds: 20_000_000_000)
            }
        }
    }

    func stopPolling() {
        pollTask?.cancel()
        pollTask = nil
    }

    /// Runs an action and shows any error as a banner.
    func run(_ action: @escaping (APIClient) async throws -> Void) async {
        guard let c = client else { return }
        do {
            try await action(c)
            lastError = nil
        } catch {
            lastError = error.localizedDescription
        }
    }

    func saveSettings(_ s: BotSettings) async -> Bool {
        guard let c = client else { return false }
        do {
            settings = try await c.saveSettings(s)
            lastError = nil
            return true
        } catch {
            lastError = error.localizedDescription
            return false
        }
    }
}
