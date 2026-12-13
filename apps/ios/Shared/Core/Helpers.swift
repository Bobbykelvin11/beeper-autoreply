import Foundation

enum ServerAddressError: Error, LocalizedError, Equatable {
    case empty, invalid, insecure
    var errorDescription: String? {
        switch self {
        case .empty: return "Paste your server address first."
        case .invalid: return "That doesn't look like a server address."
        case .insecure: return "Use an https:// address (http:// only works for a phone or computer on your home Wi-Fi)."
        }
    }
}

enum ServerAddress {
    /// Turns what the user pastes into the server base URL.
    /// "34.23.10.20" -> https://34-23-10-20.sslip.io, "socialbot-ab12.onrender.com" -> https://socialbot-ab12.onrender.com
    static func normalize(_ raw: String) throws -> URL {
        var s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.isEmpty { throw ServerAddressError.empty }
        while s.hasSuffix("/") { s.removeLast() }
        for suffix in ["/bot/api", "/bot", "/api/ping", "/api"] where s.lowercased().hasSuffix(suffix) {
            s = String(s.dropLast(suffix.count))
        }
        while s.hasSuffix("/") { s.removeLast() }
        if isIPv4(s) { s = "https://" + s.replacingOccurrences(of: ".", with: "-") + ".sslip.io" }
        if !s.lowercased().hasPrefix("http://") && !s.lowercased().hasPrefix("https://") { s = "https://" + s }
        guard let url = URL(string: s), let host = url.host, !host.isEmpty, host.contains(".") || host == "localhost" else { throw ServerAddressError.invalid }
        if url.scheme?.lowercased() == "http" && !isLocal(host) { throw ServerAddressError.insecure }
        return url
    }

    static func isIPv4(_ s: String) -> Bool {
        let parts = s.split(separator: ".", omittingEmptySubsequences: false)
        return parts.count == 4 && parts.allSatisfy { p in !p.isEmpty && p.count <= 3 && p.allSatisfy(\.isNumber) && (Int(p) ?? 999) <= 255 }
    }

    static func isLocal(_ host: String) -> Bool {
        if host == "localhost" || host.hasSuffix(".local") { return true }
        guard isIPv4(host) else { return false }
        let p = host.split(separator: ".").compactMap { Int($0) }
        return p[0] == 10 || p[0] == 127 || (p[0] == 192 && p[1] == 168) || (p[0] == 172 && (16...31).contains(p[1]))
    }
}

/// What the per-chat switch shows: Off / Ask first / Auto.
enum BotMode: String, CaseIterable, Identifiable {
    case off, ask, auto
    var id: String { rawValue }
    var label: String {
        switch self {
        case .off: return "Off"
        case .ask: return "Ask first"
        case .auto: return "Auto"
        }
    }
    static func of(_ chat: Chat, defaultMode: String) -> BotMode {
        if !chat.allowed { return .off }
        switch chat.mode {
        case "auto": return .auto
        case "approve": return .ask
        default: return defaultMode == "auto" ? .auto : .ask
        }
    }
    var patch: [String: Any] {
        switch self {
        case .off: return ["mode": "off"]
        case .ask: return ["mode": "approve"]
        case .auto: return ["mode": "auto"]
        }
    }
}

enum Keywords {
    /// "price, how much\ncost" -> ["price", "how much", "cost"] (trimmed, no duplicates)
    static func parse(_ text: String) -> [String] {
        var seen = Set<String>()
        var out: [String] = []
        for part in text.split(whereSeparator: { $0 == "," || $0 == "\n" }) {
            let k = part.trimmingCharacters(in: .whitespaces)
            if k.isEmpty || seen.contains(k.lowercased()) { continue }
            seen.insert(k.lowercased())
            out.append(k)
        }
        return out
    }
    static func join(_ list: [String]) -> String { list.joined(separator: ", ") }
}

enum RuleCheck {
    /// Same checks as the server, so the editor can explain problems before saving.
    static func problem(_ r: KeywordRule) -> String? {
        if r.keywords.isEmpty { return "Add at least one keyword." }
        if r.action == "reply" && r.reply.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !r.useAI { return "Write a reply, or turn on \"AI writes it\"." }
        return nil
    }
}

enum TimeCheck {
    static func valid(_ hhmm: String) -> Bool {
        let p = hhmm.split(separator: ":")
        guard p.count == 2, let h = Int(p[0]), let m = Int(p[1]), p[1].count == 2 else { return false }
        return (0...23).contains(h) && (0...59).contains(m)
    }
}

/// Collects the cookies / local-storage values a "cookies" sign-in step asks for (Facebook, Instagram, X, ...).
enum CookieCollector {
    static func collect(fields: [LoginField], cookies: [String: String], localStorage: [String: String] = [:]) -> (values: [String: String], missing: [String]) {
        var values: [String: String] = [:]
        var missing: [String] = []
        for f in fields {
            let key = f.name ?? f.id
            let v: String?
            switch f.type ?? "cookie" {
            case "local_storage": v = localStorage[key]
            case "header": v = nil
            default: v = cookies[key]
            }
            if let v, !v.isEmpty { values[f.id] = v } else if f.optional != true { missing.append(key) }
        }
        return (values, missing)
    }

    static func finalURLMatches(_ url: String, pattern: String?) -> Bool {
        guard let pattern, !pattern.isEmpty, let re = try? NSRegularExpression(pattern: pattern) else { return false }
        return re.firstMatch(in: url, range: NSRange(url.startIndex..., in: url)) != nil
    }
}

enum Format {
    static func timeAgo(_ ms: Double, now: Date = Date()) -> String {
        guard ms > 0 else { return "never" }
        let s = Int(now.timeIntervalSince1970 - ms / 1000)
        if s < 60 { return "\(max(0, s))s ago" }
        if s < 3600 { return "\(s / 60)m ago" }
        if s < 86400 { return "\(s / 3600)h ago" }
        return "\(s / 86400)d ago"
    }

    /// A private, hard-to-guess ntfy topic name.
    static func randomTopic() -> String {
        let chars = Array("abcdefghijkmnpqrstuvwxyz23456789")
        return "socialbot_" + String((0..<16).map { _ in chars.randomElement()! })
    }

    static func networkIcon(_ network: String) -> String {
        let n = network.lowercased()
        if n.contains("whatsapp") { return "phone.bubble.left.fill" }
        if n.contains("messenger") || n.contains("facebook") { return "bubble.left.and.bubble.right.fill" }
        if n.contains("instagram") { return "camera.fill" }
        if n.contains("telegram") { return "paperplane.fill" }
        if n.contains("signal") { return "lock.shield.fill" }
        return "message.fill"
    }
}
