import Foundation

/// The bot settings the app edits. Unknown server keys are left alone (the server deep-merges a patch).
struct BotSettings: Codable, Equatable {
    struct QuietHours: Codable, Equatable {
        var enabled = false; var start = "23:00"; var end = "07:00"; var timeZone = "America/New_York"; var behavior = "hold-for-approval"
        init() {}
        init(from d: Decoder) throws {
            let c = try d.container(keyedBy: CodingKeys.self)
            enabled = c.v(.enabled, false); start = c.v(.start, "23:00"); end = c.v(.end, "07:00"); timeZone = c.v(.timeZone, "America/New_York"); behavior = c.v(.behavior, "hold-for-approval")
        }
    }
    struct Away: Codable, Equatable {
        var status = "off"; var scheduleEnabled = false; var days: [Int] = [1, 2, 3, 4, 5]; var start = "22:00"; var end = "07:00"
        var timeZone = "America/New_York"; var message = ""; var busyMessage = ""; var useAI = false; var cooldownHours = 6; var includeAllDirectChats = false
        init() {}
        init(from d: Decoder) throws {
            let c = try d.container(keyedBy: CodingKeys.self)
            status = c.v(.status, "off"); scheduleEnabled = c.v(.scheduleEnabled, false); days = c.v(.days, [1, 2, 3, 4, 5]); start = c.v(.start, "22:00")
            end = c.v(.end, "07:00"); timeZone = c.v(.timeZone, "America/New_York"); message = c.v(.message, ""); busyMessage = c.v(.busyMessage, "")
            useAI = c.v(.useAI, false); cooldownHours = c.v(.cooldownHours, 6); includeAllDirectChats = c.v(.includeAllDirectChats, false)
        }
    }
    struct Categories: Codable, Equatable {
        var money = true; var emergency = true; var security = true; var legal = true
        init() {}
        init(from d: Decoder) throws {
            let c = try d.container(keyedBy: CodingKeys.self)
            money = c.v(.money, true); emergency = c.v(.emergency, true); security = c.v(.security, true); legal = c.v(.legal, true)
        }
    }
    struct HandoffCfg: Codable, Equatable {
        var enabled = true; var categories = Categories(); var extraKeywords: [String] = []; var draftAnyway = true
        init() {}
        init(from d: Decoder) throws {
            let c = try d.container(keyedBy: CodingKeys.self)
            enabled = c.v(.enabled, true); categories = c.v(.categories, Categories()); extraKeywords = c.v(.extraKeywords, []); draftAnyway = c.v(.draftAnyway, true)
        }
    }
    struct DigestCfg: Codable, Equatable {
        var enabled = true; var time = "21:00"; var timeZone = "America/New_York"; var sendToNoteToSelf = false; var push = true
        init() {}
        init(from d: Decoder) throws {
            let c = try d.container(keyedBy: CodingKeys.self)
            enabled = c.v(.enabled, true); time = c.v(.time, "21:00"); timeZone = c.v(.timeZone, "America/New_York"); sendToNoteToSelf = c.v(.sendToNoteToSelf, false); push = c.v(.push, true)
        }
    }
    struct MemoryCfg: Codable, Equatable {
        var enabled = true; var autoLearn = true; var learnOwnerFacts = true; var summarizeEvery = 12; var recallLimit = 8
        init() {}
        init(from d: Decoder) throws {
            let c = try d.container(keyedBy: CodingKeys.self)
            enabled = c.v(.enabled, true); autoLearn = c.v(.autoLearn, true); learnOwnerFacts = c.v(.learnOwnerFacts, true); summarizeEvery = c.v(.summarizeEvery, 12); recallLimit = c.v(.recallLimit, 8)
        }
    }
    struct PushCfg: Codable, Equatable {
        var ntfyEnabled = false; var ntfyServer = "https://ntfy.sh"; var ntfyTopic = ""; var includeText = false
        init() {}
        init(from d: Decoder) throws {
            let c = try d.container(keyedBy: CodingKeys.self)
            ntfyEnabled = c.v(.ntfyEnabled, false); ntfyServer = c.v(.ntfyServer, "https://ntfy.sh"); ntfyTopic = c.v(.ntfyTopic, ""); includeText = c.v(.includeText, false)
        }
    }
    struct RateLimits: Codable, Equatable {
        var perChatPerHour = 6; var globalPerHour = 30; var minGapSecondsPerChat = 45
        init() {}
        init(from d: Decoder) throws {
            let c = try d.container(keyedBy: CodingKeys.self)
            perChatPerHour = c.v(.perChatPerHour, 6); globalPerHour = c.v(.globalPerHour, 30); minGapSecondsPerChat = c.v(.minGapSecondsPerChat, 45)
        }
    }
    struct Provider: Codable, Equatable {
        var baseURL = "https://api.groq.com/openai/v1"; var apiKey = ""; var model = "openai/gpt-oss-120b"; var temperature = 0.7
        init() {}
        init(from d: Decoder) throws {
            let c = try d.container(keyedBy: CodingKeys.self)
            baseURL = c.v(.baseURL, "https://api.groq.com/openai/v1"); apiKey = c.v(.apiKey, ""); model = c.v(.model, "openai/gpt-oss-120b"); temperature = c.v(.temperature, 0.7)
        }
    }

    var enabled = false
    var defaultMode = "approve"
    var allowAllDirectChats = false
    var allowGroups = false
    var ownerName = ""
    var persona = ""
    var style = ""
    var languageAware = true
    var maxReplyChars = 600
    var quietHours = QuietHours()
    var away = Away()
    var handoff = HandoffCfg()
    var digest = DigestCfg()
    var memory = MemoryCfg()
    var push = PushCfg()
    var rateLimits = RateLimits()
    var provider = Provider()

    init() {}
    init(from d: Decoder) throws {
        let c = try d.container(keyedBy: CodingKeys.self)
        enabled = c.v(.enabled, false); defaultMode = c.v(.defaultMode, "approve"); allowAllDirectChats = c.v(.allowAllDirectChats, false)
        allowGroups = c.v(.allowGroups, false); ownerName = c.v(.ownerName, ""); persona = c.v(.persona, ""); style = c.v(.style, "")
        languageAware = c.v(.languageAware, true); maxReplyChars = c.v(.maxReplyChars, 600); quietHours = c.v(.quietHours, QuietHours())
        away = c.v(.away, Away()); handoff = c.v(.handoff, HandoffCfg()); digest = c.v(.digest, DigestCfg()); memory = c.v(.memory, MemoryCfg())
        push = c.v(.push, PushCfg()); rateLimits = c.v(.rateLimits, RateLimits()); provider = c.v(.provider, Provider())
    }
}

struct SettingsResponse: Decodable { var settings: BotSettings }
