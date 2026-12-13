import Foundation

// MARK: - Lenient decoding helpers

extension KeyedDecodingContainer {
    /// Decodes a value or falls back to a default when the key is missing or has the wrong type.
    func v<T: Decodable>(_ key: Key, _ fallback: T) -> T {
        (try? decodeIfPresent(T.self, forKey: key)) ?? fallback
    }
}

/// Decodes either a plain array or an object with an "items" array.
struct ItemsOrArray<T: Decodable>: Decodable {
    var items: [T]
    private enum K: String, CodingKey { case items }
    init(from decoder: Decoder) throws {
        if let arr = try? decoder.singleValueContainer().decode([T].self) {
            items = arr
        } else if let c = try? decoder.container(keyedBy: K.self) {
            items = (try? c.decode([T].self, forKey: .items)) ?? []
        } else {
            items = []
        }
    }
}

// MARK: - Server models

struct ProviderInfo: Decodable { var baseURL: String?; var model: String?; var hasKey: Bool? }

struct ServerStatus: Decodable {
    var version: String?
    var enabled: Bool?
    var defaultMode: String?
    var signedIn: Bool?
    var events: String?
    var pendingDrafts: Int?
    var allowedChats: Int?
    var openHandoffs: Int?
    var provider: ProviderInfo?
}

struct MemoryStats: Decodable { var facts = 0; var ownerFacts = 0; var contacts = 0; var summaries = 0; var turns = 0; var promises = 0 }

struct Digest: Decodable, Identifiable, Equatable { var id: String; var createdAt: Double; var text: String }

struct BackupStatus: Decodable, Equatable {
    var enabled = false
    var repo = ""
    var branch = "main"
    var path = ""
    var intervalHours = 12
    var lastBackupAt: Double = 0
    var lastBackupBytes = 0
    var lastError = ""
    var lastRestoreAt: Double = 0
    var hasToken = false
    init() {}
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        enabled = c.v(.enabled, false); repo = c.v(.repo, ""); branch = c.v(.branch, "main"); path = c.v(.path, "")
        intervalHours = c.v(.intervalHours, 12); lastBackupAt = c.v(.lastBackupAt, 0); lastBackupBytes = c.v(.lastBackupBytes, 0)
        lastError = c.v(.lastError, ""); lastRestoreAt = c.v(.lastRestoreAt, 0); hasToken = c.v(.hasToken, false)
    }
    enum CodingKeys: String, CodingKey { case enabled, repo, branch, path, intervalHours, lastBackupAt, lastBackupBytes, lastError, lastRestoreAt, hasToken }
}

struct Overview: Decodable {
    var status: ServerStatus?
    var away: String?
    var pendingDrafts = 0
    var openHandoffs = 0
    var chatsOn = 0
    var chatsAuto = 0
    var rules = 0
    var lastDigest: Digest?
    var memory: MemoryStats?
    var backup: BackupStatus?
    init() {}
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        status = c.v(.status, nil); away = c.v(.away, nil); pendingDrafts = c.v(.pendingDrafts, 0); openHandoffs = c.v(.openHandoffs, 0)
        chatsOn = c.v(.chatsOn, 0); chatsAuto = c.v(.chatsAuto, 0); rules = c.v(.rules, 0); lastDigest = c.v(.lastDigest, nil)
        memory = c.v(.memory, nil); backup = c.v(.backup, nil)
    }
    enum CodingKeys: String, CodingKey { case status, away, pendingDrafts, openHandoffs, chatsOn, chatsAuto, rules, lastDigest, memory, backup }
}

struct Chat: Decodable, Identifiable, Equatable {
    var chatID: String
    var title: String
    var network: String
    var type: String
    var allowed: Bool
    var mode: String
    var instructions: String
    var tag: String
    var id: String { chatID }
    init(chatID: String, title: String, network: String, type: String = "single", allowed: Bool, mode: String, instructions: String = "", tag: String = "normal") {
        self.chatID = chatID; self.title = title; self.network = network; self.type = type; self.allowed = allowed; self.mode = mode; self.instructions = instructions; self.tag = tag
    }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        chatID = try c.decode(String.self, forKey: .chatID)
        title = c.v(.title, chatID); network = c.v(.network, ""); type = c.v(.type, "single"); allowed = c.v(.allowed, false)
        mode = c.v(.mode, "default"); instructions = c.v(.instructions, ""); tag = c.v(.tag, "normal")
    }
    enum CodingKeys: String, CodingKey { case chatID, title, network, type, allowed, mode, instructions, tag }
}

struct Draft: Decodable, Identifiable, Equatable {
    var id: String
    var chatID: String
    var chatTitle: String
    var network: String
    var incomingText: String
    var text: String
    var createdAt: Double
    var status: String
    var reason: String
    var handoff: String?
    var source: String?
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        chatID = c.v(.chatID, ""); chatTitle = c.v(.chatTitle, ""); network = c.v(.network, ""); incomingText = c.v(.incomingText, "")
        text = c.v(.text, ""); createdAt = c.v(.createdAt, 0); status = c.v(.status, "pending"); reason = c.v(.reason, "")
        handoff = c.v(.handoff, nil); source = c.v(.source, nil)
    }
    enum CodingKeys: String, CodingKey { case id, chatID, chatTitle, network, incomingText, text, createdAt, status, reason, handoff, source }
}

struct Handoff: Decodable, Identifiable, Equatable {
    var id: String
    var chatID: String
    var chatTitle: String
    var network: String
    var text: String
    var category: String
    var reason: String
    var createdAt: Double
    var resolved: Bool
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        chatID = c.v(.chatID, ""); chatTitle = c.v(.chatTitle, ""); network = c.v(.network, ""); text = c.v(.text, "")
        category = c.v(.category, ""); reason = c.v(.reason, ""); createdAt = c.v(.createdAt, 0); resolved = c.v(.resolved, false)
    }
    enum CodingKeys: String, CodingKey { case id, chatID, chatTitle, network, text, category, reason, createdAt, resolved }
}

struct KeywordRule: Codable, Identifiable, Equatable {
    var id: String = ""
    var name: String = ""
    var enabled: Bool = true
    var keywords: [String] = []
    var match: String = "contains"
    var action: String = "reply"
    var reply: String = ""
    var useAI: Bool = false
    var aiInstruction: String = ""
    var mode: String = "chat"
    var anyChat: Bool = false
    init() {}
}

struct Fact: Codable, Identifiable, Equatable {
    var id: Int
    var scope: String
    var chatID: String
    var kind: String
    var text: String
    var source: String
    var pinned: Bool
    var done: Bool
    var createdAt: Double
    var updatedAt: Double
}

struct ContactMemory: Decodable, Identifiable, Equatable {
    var chatID: String
    var name: String
    var network: String
    var about: String
    var lastMessageAt: Double
    var factCount: Int
    var promiseCount: Int
    var id: String { chatID }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        chatID = try c.decode(String.self, forKey: .chatID)
        name = c.v(.name, ""); network = c.v(.network, ""); about = c.v(.about, ""); lastMessageAt = c.v(.lastMessageAt, 0)
        factCount = c.v(.factCount, 0); promiseCount = c.v(.promiseCount, 0)
    }
    enum CodingKeys: String, CodingKey { case chatID, name, network, about, lastMessageAt, factCount, promiseCount }
}

struct MemorySummary: Decodable, Identifiable, Equatable { var id: Int; var chatID: String; var text: String; var createdAt: Double }
struct Turn: Decodable, Equatable { var ts: Double; var fromMe: Bool; var text: String }

struct MemoryOverview: Decodable {
    var stats: MemoryStats
    var owner: [Fact]
    var contacts: [ContactMemory]
    var summaries: [MemorySummary]
}

struct ContactDetail: Decodable {
    var contact: ContactMemory?
    var facts: [Fact]
    var summaries: [MemorySummary]
    var recent: [Turn]
}

// MARK: - Linking chat networks (Beeper bridges)

struct AccountUser: Decodable, Equatable { var fullName: String?; var phoneNumber: String?; var username: String? }
struct AccountBridge: Decodable, Equatable { var id: String?; var provider: String?; var type: String? }

struct Account: Decodable, Identifiable, Equatable {
    var accountID: String
    var status: String?
    var network: String?
    var statusText: String?
    var loginID: String?
    var user: AccountUser?
    var bridge: AccountBridge?
    var id: String { accountID }

    var displayName: String { user?.fullName ?? user?.username ?? user?.phoneNumber ?? accountID }
    var needsRelink: Bool { ["reconnect_required", "connection_required", "attention_required", "disconnected"].contains(status ?? "") }
}

struct Bridge: Decodable, Identifiable, Equatable {
    var id: String
    var displayName: String?
    var provider: String?
    var status: String?
    var activeAccountCount: Int?
    var network: String?
    var accounts: [Account]?
    var title: String { displayName ?? network ?? id }
}

struct LoginFlow: Decodable, Identifiable, Equatable { var id: String; var name: String?; var description: String? }

struct LoginField: Decodable, Identifiable, Equatable {
    var id: String
    var label: String?
    var placeholder: String?
    var type: String?
    var initialValue: String?
    var name: String?
    var optional: Bool?
}

struct LoginDisplay: Decodable, Equatable { var type: String?; var data: String?; var imageURL: String? }

struct LoginStep: Decodable, Equatable {
    var type: String
    var stepID: String?
    var instructions: String?
    var fields: [LoginField]?
    var url: String?
    var userAgent: String?
    var expectedFinalURLRegex: String?
    var display: LoginDisplay?
}

/// Login errors come back either as a string or as { message }.
struct LoginError: Decodable, Equatable {
    var message: String
    private enum K: String, CodingKey { case message, reason }
    init(from decoder: Decoder) throws {
        if let s = try? decoder.singleValueContainer().decode(String.self) { message = s; return }
        let c = try decoder.container(keyedBy: K.self)
        message = c.v(.message, nil as String?) ?? c.v(.reason, nil as String?) ?? "Sign-in failed"
    }
}

struct LoginSession: Decodable, Equatable {
    var loginSessionID: String
    var bridgeID: String?
    var status: String
    var currentStep: LoginStep?
    var error: LoginError?
    var waiting: Bool?
    var isFinished: Bool { ["complete", "cancelled", "failed"].contains(status) }
}

struct SAS: Decodable, Equatable { var emojis: String?; var decimals: String? }
struct VerificationError: Decodable, Equatable { var reason: String? }
struct Verification: Decodable, Equatable {
    var id: String
    var availableActions: [String]?
    var direction: String?
    var state: String?
    var sas: SAS?
    var error: VerificationError?
}
struct MatrixInfo: Decodable, Equatable { var userID: String? }
struct BeeperState: Decodable, Equatable { var state: String; var matrix: MatrixInfo?; var verification: Verification? }
