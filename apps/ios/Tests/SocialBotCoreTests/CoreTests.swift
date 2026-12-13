import XCTest
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
@testable import SocialBotCore

/// Records requests and answers with canned JSON. No network.
final class FakeTransport: HTTPTransport, @unchecked Sendable {
    var requests: [URLRequest] = []
    var replies: [String: (Int, String)] = [:]
    func send(_ request: URLRequest) async throws -> (Data, Int) {
        requests.append(request)
        let path = request.url!.path
        let key = (request.httpMethod ?? "GET") + " " + path
        let r = replies[key] ?? (404, "{\"error\":\"Not found\"}")
        return (Data(r.1.utf8), r.0)
    }
}

final class CoreTests: XCTestCase {
    func testServerAddressNormalizes() throws {
        XCTAssertEqual(try ServerAddress.normalize("34.23.10.20").absoluteString, "https://34-23-10-20.sslip.io")
        XCTAssertEqual(try ServerAddress.normalize(" socialbot-ab12.onrender.com/ ").absoluteString, "https://socialbot-ab12.onrender.com")
        XCTAssertEqual(try ServerAddress.normalize("https://x.sslip.io/bot/api/").absoluteString, "https://x.sslip.io")
        XCTAssertEqual(try ServerAddress.normalize("http://192.168.1.20:10000").absoluteString, "http://192.168.1.20:10000")
        XCTAssertThrowsError(try ServerAddress.normalize("http://example.com")) { XCTAssertEqual($0 as? ServerAddressError, .insecure) }
        XCTAssertThrowsError(try ServerAddress.normalize("   ")) { XCTAssertEqual($0 as? ServerAddressError, .empty) }
        XCTAssertThrowsError(try ServerAddress.normalize("hello")) { XCTAssertEqual($0 as? ServerAddressError, .invalid) }
    }

    func testBotModeMapping() {
        let c = Chat(chatID: "c", title: "T", network: "WhatsApp", allowed: true, mode: "default")
        XCTAssertEqual(BotMode.of(c, defaultMode: "approve"), .ask)
        XCTAssertEqual(BotMode.of(c, defaultMode: "auto"), .auto)
        var off = c; off.allowed = false
        XCTAssertEqual(BotMode.of(off, defaultMode: "auto"), .off)
        var auto = c; auto.mode = "auto"
        XCTAssertEqual(BotMode.of(auto, defaultMode: "approve"), .auto)
        XCTAssertEqual(BotMode.off.patch["mode"] as? String, "off")
        XCTAssertEqual(BotMode.ask.patch["mode"] as? String, "approve")
    }

    func testKeywordsAndRuleChecks() {
        XCTAssertEqual(Keywords.parse("price, How much\nprice ,, cost"), ["price", "How much", "cost"])
        var r = KeywordRule()
        XCTAssertNotNil(RuleCheck.problem(r))
        r.keywords = ["price"]
        XCTAssertNotNil(RuleCheck.problem(r))
        r.useAI = true
        XCTAssertNil(RuleCheck.problem(r))
        r.useAI = false; r.action = "handoff"
        XCTAssertNil(RuleCheck.problem(r))
        XCTAssertTrue(TimeCheck.valid("07:30"))
        XCTAssertFalse(TimeCheck.valid("7:3"))
        XCTAssertFalse(TimeCheck.valid("24:00"))
    }

    func testCookieCollector() {
        let fields = [
            LoginField(id: "f1", label: nil, placeholder: nil, type: "cookie", initialValue: nil, name: "c_user", optional: nil),
            LoginField(id: "f2", label: nil, placeholder: nil, type: "cookie", initialValue: nil, name: "xs", optional: nil),
            LoginField(id: "f3", label: nil, placeholder: nil, type: "local_storage", initialValue: nil, name: "token", optional: true),
        ]
        let r = CookieCollector.collect(fields: fields, cookies: ["c_user": "123", "datr": "x"])
        XCTAssertEqual(r.values, ["f1": "123"])
        XCTAssertEqual(r.missing, ["xs"])
        let ok = CookieCollector.collect(fields: fields, cookies: ["c_user": "1", "xs": "2"], localStorage: ["token": "t"])
        XCTAssertEqual(ok.values.count, 3)
        XCTAssertTrue(ok.missing.isEmpty)
        XCTAssertTrue(CookieCollector.finalURLMatches("https://www.messenger.com/t/123", pattern: "^https://www\\.messenger\\.com/"))
        XCTAssertFalse(CookieCollector.finalURLMatches("https://www.facebook.com/login", pattern: "^https://www\\.messenger\\.com/"))
        XCTAssertFalse(CookieCollector.finalURLMatches("x", pattern: nil))
    }

    func testDecodesServerShapes() throws {
        let ov = try JSONDecoder().decode(Overview.self, from: Data("""
        {"status":{"version":"2.0.0","enabled":true,"signedIn":false,"provider":{"hasKey":false}},"away":null,"pendingDrafts":2,"openHandoffs":1,
         "chatsOn":3,"chatsAuto":1,"rules":0,"lastDigest":null,"memory":{"facts":4,"ownerFacts":1,"contacts":2,"summaries":0,"turns":9,"promises":1},"backup":null,"extra":1}
        """.utf8))
        XCTAssertEqual(ov.pendingDrafts, 2)
        XCTAssertEqual(ov.memory?.facts, 4)
        XCTAssertEqual(ov.status?.provider?.hasKey, false)
        let s = try JSONDecoder().decode(LoginSession.self, from: Data("""
        {"loginSessionID":"s1","bridgeID":"local-whatsapp","status":"waiting_for_display","currentStep":{"type":"display_and_wait","stepID":"qr","display":{"type":"qr","data":"2@abc"}},"error":"boom","waiting":true}
        """.utf8))
        XCTAssertEqual(s.currentStep?.display?.data, "2@abc")
        XCTAssertEqual(s.error?.message, "boom")
        XCTAssertFalse(s.isFinished)
        let b = try JSONDecoder().decode(APIClient.BridgesResponse.self, from: Data("""
        {"bridges":{"items":[{"id":"local-facebook","displayName":"Messenger","accounts":[{"accountID":"a1","status":"reconnect_required","user":{"fullName":"Bobby"}}]}]}}
        """.utf8))
        XCTAssertEqual(b.bridges.items.first?.accounts?.first?.needsRelink, true)
        let arr = try JSONDecoder().decode(ItemsOrArray<LoginFlow>.self, from: Data("[{\"id\":\"messenger-lite\"}]".utf8))
        XCTAssertEqual(arr.items.first?.id, "messenger-lite")
        let st = try JSONDecoder().decode(BotSettings.self, from: Data("{\"enabled\":true,\"away\":{\"status\":\"busy\"},\"provider\":{\"apiKey\":\"••••1234\"}}".utf8))
        XCTAssertTrue(st.enabled)
        XCTAssertEqual(st.away.status, "busy")
        XCTAssertEqual(st.away.cooldownHours, 6)
        XCTAssertEqual(st.digest.time, "21:00")
    }

    func testClientSendsKeyAndPaths() async throws {
        let t = FakeTransport()
        t.replies["GET /bot/api/overview"] = (200, "{\"pendingDrafts\":5}")
        t.replies["PUT /bot/api/chats/!a:b.c"] = (200, "{\"chat\":{\"chatID\":\"!a:b.c\",\"allowed\":true,\"mode\":\"auto\"}}")
        t.replies["POST /bot/api/drafts/ab12/send"] = (200, "{}")
        let c = APIClient(base: URL(string: "https://bot.example.com")!, secret: "my-access-key-123", transport: t)
        let ov = try await c.overview()
        XCTAssertEqual(ov.pendingDrafts, 5)
        XCTAssertEqual(t.requests[0].value(forHTTPHeaderField: "Authorization"), "Bearer my-access-key-123")
        let chat = try await c.updateChat("!a:b.c", BotMode.auto.patch)
        XCTAssertEqual(chat.mode, "auto")
        XCTAssertTrue(t.requests[1].url!.absoluteString.contains("chats/%21a%3Ab.c"))
        try await c.sendDraft("ab12", text: "edited")
        let body = try JSONSerialization.jsonObject(with: t.requests[2].httpBody!) as? [String: String]
        XCTAssertEqual(body?["text"], "edited")
    }

    func testClientErrors() async {
        let t = FakeTransport()
        t.replies["GET /bot/api/overview"] = (401, "{\"error\":\"Wrong access key\"}")
        let c = APIClient(base: URL(string: "https://bot.example.com")!, secret: "x", transport: t)
        do {
            _ = try await c.overview()
            XCTFail("should throw")
        } catch {
            XCTAssertEqual(error as? APIError, APIError(status: 401, message: "Wrong access key"))
        }
    }

    func testFormat() {
        let now = Date(timeIntervalSince1970: 10_000)
        XCTAssertEqual(Format.timeAgo(9_990_000, now: now), "10s ago")
        XCTAssertEqual(Format.timeAgo(0, now: now), "never")
        XCTAssertTrue(Format.randomTopic().hasPrefix("socialbot_"))
        XCTAssertEqual(Format.randomTopic().count, 26)
    }
}
