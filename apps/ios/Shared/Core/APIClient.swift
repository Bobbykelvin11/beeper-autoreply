import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Sends one HTTP request. The app uses URLSession; tests use a fake (no network).
protocol HTTPTransport {
    func send(_ request: URLRequest) async throws -> (Data, Int)
}

struct APIError: Error, LocalizedError, Equatable {
    var status: Int
    var message: String
    var errorDescription: String? { message }
}

struct EmptyResponse: Decodable {}

/// Talks to the SocialBot server: https://<server>/bot/api/... with "Authorization: Bearer <access key>".
final class APIClient {
    let base: URL
    let secret: String
    let transport: HTTPTransport

    init(base: URL, secret: String, transport: HTTPTransport) {
        self.base = base
        self.secret = secret
        self.transport = transport
    }

    static func encodeSegment(_ s: String) -> String {
        var allowed = CharacterSet.alphanumerics
        allowed.insert(charactersIn: "-._~")
        return s.addingPercentEncoding(withAllowedCharacters: allowed) ?? s
    }

    func url(_ path: String) -> URL {
        let clean = path.hasPrefix("/") ? String(path.dropFirst()) : path
        let root = base.absoluteString.hasSuffix("/") ? String(base.absoluteString.dropLast()) : base.absoluteString
        return URL(string: root + "/bot/api/" + clean)!
    }

    func makeRequest(_ method: String, _ path: String, body: Data?) -> URLRequest {
        var req = URLRequest(url: url(path))
        req.httpMethod = method
        req.timeoutInterval = 60
        req.setValue("Bearer " + secret, forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        if let body {
            req.httpBody = body
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        return req
    }

    func call<T: Decodable>(_ method: String, _ path: String, json: Data? = nil, as type: T.Type = T.self) async throws -> T {
        let (data, status) = try await transport.send(makeRequest(method, path, body: json))
        guard (200..<300).contains(status) else {
            let msg = (try? JSONDecoder().decode([String: String].self, from: data))?["error"]
            throw APIError(status: status, message: msg ?? (status == 401 ? "Wrong access key" : "Server error \(status)"))
        }
        if T.self == EmptyResponse.self { return EmptyResponse() as! T }
        do {
            return try JSONDecoder().decode(T.self, from: data)
        } catch {
            throw APIError(status: status, message: "Unexpected reply from the server")
        }
    }

    // MARK: body helpers
    static func body(_ dict: [String: Any]) -> Data? {
        try? JSONSerialization.data(withJSONObject: dict)
    }
    static func body<E: Encodable>(_ value: E) -> Data? {
        try? JSONEncoder().encode(value)
    }

    // MARK: endpoints
    struct Ping: Decodable { var ok: Bool?; var name: String?; var version: String? }
    func ping() async throws -> Ping { try await call("GET", "ping") }
    func overview() async throws -> Overview { try await call("GET", "overview") }
    func settings() async throws -> BotSettings { try await call("GET", "settings", as: SettingsResponse.self).settings }
    func saveSettings(_ s: BotSettings) async throws -> BotSettings {
        struct Wrap: Encodable { var settings: BotSettings }
        return try await call("PUT", "settings", json: Self.body(Wrap(settings: s)), as: SettingsResponse.self).settings
    }
    func patchSettings(_ patch: [String: Any]) async throws -> BotSettings {
        try await call("PUT", "settings", json: Self.body(["settings": patch]), as: SettingsResponse.self).settings
    }
    func setAway(_ status: String) async throws {
        _ = try await call("POST", "away", json: Self.body(["status": status]), as: EmptyResponse.self)
    }

    struct ChatsResponse: Decodable { var chats: [Chat] }
    func chats(refresh: Bool) async throws -> [Chat] { try await call("GET", refresh ? "chats?refresh=1" : "chats", as: ChatsResponse.self).chats }
    struct ChatResponse: Decodable { var chat: Chat }
    func updateChat(_ id: String, _ patch: [String: Any]) async throws -> Chat {
        try await call("PUT", "chats/" + Self.encodeSegment(id), json: Self.body(patch), as: ChatResponse.self).chat
    }

    struct DraftsResponse: Decodable { var drafts: [Draft] }
    func drafts() async throws -> [Draft] { try await call("GET", "drafts", as: DraftsResponse.self).drafts }
    func sendDraft(_ id: String, text: String?) async throws {
        var b: [String: Any] = [:]
        if let text { b["text"] = text }
        _ = try await call("POST", "drafts/\(Self.encodeSegment(id))/send", json: Self.body(b), as: EmptyResponse.self)
    }
    func rejectDraft(_ id: String) async throws { _ = try await call("POST", "drafts/\(Self.encodeSegment(id))/reject", json: Self.body([:]), as: EmptyResponse.self) }

    struct HandoffsResponse: Decodable { var handoffs: [Handoff] }
    func handoffs() async throws -> [Handoff] { try await call("GET", "handoffs", as: HandoffsResponse.self).handoffs }
    func resolveHandoff(_ id: String) async throws { _ = try await call("POST", "handoffs/\(Self.encodeSegment(id))/resolve", json: Self.body([:]), as: EmptyResponse.self) }

    struct RulesResponse: Codable { var rules: [KeywordRule] }
    func rules() async throws -> [KeywordRule] { try await call("GET", "rules", as: RulesResponse.self).rules }
    func saveRules(_ rules: [KeywordRule]) async throws -> [KeywordRule] { try await call("PUT", "rules", json: Self.body(RulesResponse(rules: rules)), as: RulesResponse.self).rules }

    struct DigestsResponse: Decodable { var digests: [Digest] }
    func digests() async throws -> [Digest] { try await call("GET", "digests", as: DigestsResponse.self).digests }
    func runDigest() async throws { _ = try await call("POST", "digests/run", json: Self.body([:]), as: EmptyResponse.self) }

    // memory
    func memory() async throws -> MemoryOverview { try await call("GET", "memory") }
    struct FactResponse: Decodable { var fact: Fact }
    func addFact(scope: String, chatID: String?, kind: String, text: String) async throws -> Fact {
        var b: [String: Any] = ["scope": scope, "kind": kind, "text": text]
        if let chatID { b["chatID"] = chatID }
        return try await call("POST", "memory/facts", json: Self.body(b), as: FactResponse.self).fact
    }
    func updateFact(_ id: Int, _ patch: [String: Any]) async throws -> Fact { try await call("PUT", "memory/facts/\(id)", json: Self.body(patch), as: FactResponse.self).fact }
    func deleteFact(_ id: Int) async throws { _ = try await call("DELETE", "memory/facts/\(id)", as: EmptyResponse.self) }
    func contact(_ chatID: String) async throws -> ContactDetail { try await call("GET", "memory/contacts/" + Self.encodeSegment(chatID)) }
    func setAbout(_ chatID: String, _ about: String) async throws { _ = try await call("PUT", "memory/contacts/" + Self.encodeSegment(chatID), json: Self.body(["about": about]), as: EmptyResponse.self) }
    func forgetContact(_ chatID: String) async throws { _ = try await call("DELETE", "memory/contacts/" + Self.encodeSegment(chatID), as: EmptyResponse.self) }
    func summarize(_ chatID: String) async throws { _ = try await call("POST", "memory/contacts/" + Self.encodeSegment(chatID) + "/summarize", json: Self.body([:]), as: EmptyResponse.self) }

    // backup
    struct BackupResponse: Decodable { var backup: BackupStatus }
    func backup() async throws -> BackupStatus { try await call("GET", "backup", as: BackupResponse.self).backup }
    func configureBackup(_ patch: [String: Any]) async throws -> BackupStatus { try await call("PUT", "backup", json: Self.body(patch), as: BackupResponse.self).backup }
    func runBackup() async throws -> BackupStatus { try await call("POST", "backup/run", json: Self.body([:]), as: BackupResponse.self).backup }
    func restoreBackup() async throws { _ = try await call("POST", "backup/restore", json: Self.body([:]), as: EmptyResponse.self) }

    // AI test
    struct TestAI: Decodable { var reply: String? }
    func testAI(_ text: String) async throws -> String? { try await call("POST", "test-ai", json: Self.body(["text": text]), as: TestAI.self).reply }

    // Beeper account + chat networks
    struct StateResponse: Decodable { var state: BeeperState }
    func beeperState() async throws -> BeeperState { try await call("GET", "link/state", as: StateResponse.self).state }
    struct EmailStart: Decodable { var setupRequestID: String }
    func beeperEmail(_ email: String) async throws -> String { try await call("POST", "link/email", json: Self.body(["email": email]), as: EmailStart.self).setupRequestID }
    struct CodeResult: Decodable { var ok: Bool? }
    func beeperCode(_ reqID: String, _ code: String, username: String? = nil) async throws -> Bool {
        var b: [String: Any] = ["setupRequestID": reqID, "code": code]
        if let username { b["username"] = username; b["acceptTerms"] = true }
        return try await call("POST", "link/code", json: Self.body(b), as: CodeResult.self).ok ?? false
    }
    func beeperVerify() async throws { _ = try await call("POST", "link/verify", json: Self.body([:]), as: EmptyResponse.self) }
    func beeperVerifyAction(_ id: String, _ action: String) async throws { _ = try await call("POST", "link/verify/\(Self.encodeSegment(id))/\(action)", json: Self.body([:]), as: EmptyResponse.self) }
    func beeperRecovery(_ key: String) async throws { _ = try await call("POST", "link/recovery-key", json: Self.body(["recoveryKey": key]), as: EmptyResponse.self) }

    struct AccountsResponse: Decodable { var accounts: ItemsOrArray<Account> }
    func accounts() async throws -> [Account] { try await call("GET", "accounts", as: AccountsResponse.self).accounts.items }
    struct BridgesResponse: Decodable { var bridges: ItemsOrArray<Bridge> }
    func bridges() async throws -> [Bridge] { try await call("GET", "bridges", as: BridgesResponse.self).bridges.items }
    struct FlowsResponse: Decodable { var flows: ItemsOrArray<LoginFlow> }
    func flows(_ bridgeID: String) async throws -> [LoginFlow] { try await call("GET", "bridges/\(Self.encodeSegment(bridgeID))/flows", as: FlowsResponse.self).flows.items }
    struct SessionResponse: Decodable { var session: LoginSession }
    func startLogin(_ bridgeID: String, flowID: String?, accountID: String? = nil, loginID: String? = nil) async throws -> LoginSession {
        var b: [String: Any] = [:]
        if let flowID { b["flowID"] = flowID }
        if let accountID { b["accountID"] = accountID }
        if let loginID { b["loginID"] = loginID }
        return try await call("POST", "bridges/\(Self.encodeSegment(bridgeID))/login", json: Self.body(b), as: SessionResponse.self).session
    }
    func loginState(_ bridgeID: String, _ sid: String) async throws -> LoginSession {
        try await call("GET", "bridges/\(Self.encodeSegment(bridgeID))/login/\(Self.encodeSegment(sid))", as: SessionResponse.self).session
    }
    func submitStep(_ bridgeID: String, _ sid: String, step: String, type: String, fields: [String: String]?) async throws -> LoginSession {
        var b: [String: Any] = ["type": type]
        if let fields { b["fields"] = fields }
        return try await call("POST", "bridges/\(Self.encodeSegment(bridgeID))/login/\(Self.encodeSegment(sid))/steps/\(Self.encodeSegment(step))", json: Self.body(b), as: SessionResponse.self).session
    }
    func cancelLogin(_ bridgeID: String, _ sid: String) async throws {
        _ = try await call("DELETE", "bridges/\(Self.encodeSegment(bridgeID))/login/\(Self.encodeSegment(sid))", as: EmptyResponse.self)
    }
}
