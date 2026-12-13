package com.bobbymedia.socialbot.core

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/** Records requests and answers with canned JSON. No network. */
class FakeTransport : Transport {
    data class Req(val method: String, val url: String, val headers: Map<String, String>, val body: String?)
    val requests = ArrayList<Req>()
    val replies = HashMap<String, Pair<Int, String>>()
    override fun send(method: String, url: String, headers: Map<String, String>, body: String?): Pair<Int, String> {
        requests.add(Req(method, url, headers, body))
        val path = url.substringAfter("://").substringAfter('/').substringBefore('?')
        return replies["$method /$path"] ?: (404 to "{\"error\":\"Not found\"}")
    }
}

class CoreTest {
    @Test fun serverAddressNormalizes() {
        assertEquals("https://34-23-10-20.sslip.io", ServerAddress.normalize("34.23.10.20"))
        assertEquals("https://socialbot-ab12.onrender.com", ServerAddress.normalize(" socialbot-ab12.onrender.com/ "))
        assertEquals("https://x.sslip.io", ServerAddress.normalize("https://x.sslip.io/bot/api/"))
        assertEquals("http://192.168.1.20:10000", ServerAddress.normalize("http://192.168.1.20:10000"))
        for (bad in listOf("http://example.com", "  ", "hello")) {
            try { ServerAddress.normalize(bad); fail("should reject $bad") } catch (e: AddressException) { /* ok */ }
        }
    }

    @Test fun botModeMapping() {
        assertEquals(BotMode.ASK, BotMode.of(true, "default", "approve"))
        assertEquals(BotMode.AUTO, BotMode.of(true, "default", "auto"))
        assertEquals(BotMode.OFF, BotMode.of(false, "auto", "auto"))
        assertEquals(BotMode.AUTO, BotMode.of(true, "auto", "approve"))
        assertEquals("approve", BotMode.ASK.patchValue)
        assertEquals("off", BotMode.OFF.patchValue)
    }

    @Test fun keywordsTimesAndRules() {
        assertEquals(listOf("price", "How much", "cost"), Keywords.parse("price, How much\nprice ,, cost"))
        assertTrue(TimeCheck.valid("07:30"))
        assertFalse(TimeCheck.valid("7:3"))
        assertFalse(TimeCheck.valid("24:00"))
        var r = KeywordRule()
        assertEquals("Add at least one keyword.", r.problem())
        r = r.copy(keywords = listOf("price"))
        assertTrue(r.problem() != null)
        assertNull(r.copy(useAI = true).problem())
        assertNull(r.copy(action = "handoff").problem())
        val back = KeywordRule.from(r.copy(reply = "Hi {name}").toJson())
        assertEquals(listOf("price"), back.keywords)
        assertEquals("Hi {name}", back.reply)
    }

    @Test fun cookies() {
        val jar = CookieCollector.parseCookieHeader("c_user=123; datr=x; xs=a=b")
        assertEquals("123", jar["c_user"])
        assertEquals("a=b", jar["xs"])
        val fields = listOf(
            LoginField("f1", null, "cookie", "c_user", false, null),
            LoginField("f2", null, "cookie", "sb", false, null),
            LoginField("f3", null, "local_storage", "token", true, null),
        )
        val r = CookieCollector.collect(fields, jar)
        assertEquals(mapOf("f1" to "123"), r.values)
        assertEquals(listOf("sb"), r.missing)
        assertTrue(CookieCollector.finalUrlMatches("https://www.messenger.com/t/1", "^https://www\\.messenger\\.com/"))
        assertFalse(CookieCollector.finalUrlMatches("https://www.facebook.com/login", "^https://www\\.messenger\\.com/"))
        assertFalse(CookieCollector.finalUrlMatches("x", "(["))
        assertEquals(emptyMap<String, String>(), CookieCollector.parseCookieHeader(null))
    }

    @Test fun clientSendsKeyAndParses() {
        val t = FakeTransport()
        t.replies["GET /bot/api/chats"] = 200 to """{"chats":[{"chatID":"!a:b.c","title":"Ada","network":"WhatsApp","allowed":true,"mode":"auto","tag":"vip"}]}"""
        t.replies["PUT /bot/api/chats/%21a%3Ab.c"] = 200 to """{"chat":{"chatID":"!a:b.c","allowed":false,"mode":"default"}}"""
        t.replies["POST /bot/api/drafts/d1/send"] = 200 to "{}"
        t.replies["GET /bot/api/bridges"] = 200 to """{"bridges":{"items":[{"id":"local-whatsapp","displayName":"WhatsApp","activeAccountCount":1}]}}"""
        t.replies["GET /bot/api/accounts"] = 200 to """{"accounts":[{"accountID":"a1","status":"reconnect_required","bridge":{"id":"local-facebook"},"user":{"fullName":"Bobby"}}]}"""
        val c = ApiClient("https://bot.example.com/", "my-access-key-123", t)
        val chats = c.chats(false)
        assertEquals("Bearer my-access-key-123", t.requests[0].headers["Authorization"])
        assertEquals("https://bot.example.com/bot/api/chats", t.requests[0].url)
        assertEquals(BotMode.AUTO, BotMode.of(chats[0].allowed, chats[0].mode, "approve"))
        assertEquals("vip", chats[0].tag)
        val off = c.updateChat("!a:b.c", JSONObject().put("mode", "off"))
        assertFalse(off.allowed)
        assertEquals("""{"mode":"off"}""", t.requests[1].body)
        c.sendDraft("d1", "edited")
        assertEquals("edited", JSONObject(t.requests[2].body!!).getString("text"))
        assertEquals("WhatsApp", c.bridges()[0].title)
        val acc = c.accounts()[0]
        assertTrue(acc.needsRelink)
        assertEquals("Bobby", acc.name)
        assertEquals("local-facebook", acc.bridgeID)
    }

    @Test fun loginSessionParsing() {
        val s = LoginSession.from(JSONObject("""{"loginSessionID":"s1","status":"waiting","currentStep":{"type":"display_and_wait","stepID":"qr","display":{"type":"qr","data":"2@abc"}},"error":{"message":"boom"}}"""))
        assertEquals("2@abc", s.step?.displayData)
        assertEquals("qr", s.step?.displayType)
        assertEquals("boom", s.error)
        assertFalse(s.finished)
        val c = LoginSession.from(JSONObject("""{"loginSessionID":"s1","status":"complete","error":"x"}"""))
        assertTrue(c.finished)
        assertEquals("x", c.error)
    }

    @Test fun clientErrors() {
        val t = FakeTransport()
        t.replies["GET /bot/api/overview"] = 401 to """{"error":"Wrong access key"}"""
        t.replies["GET /bot/api/ping"] = 200 to "<html>not json</html>"
        val c = ApiClient("https://bot.example.com", "x", t)
        try { c.overview(); fail("should throw") } catch (e: ApiException) { assertEquals(401, e.status); assertEquals("Wrong access key", e.message) }
        try { c.ping(); fail("should throw") } catch (e: ApiException) { assertTrue(e.message!!.contains("unexpected")) }
    }

    @Test fun format() {
        assertEquals("10s ago", Format.timeAgo(9_990_000.0, 10_000_000))
        assertEquals("never", Format.timeAgo(0.0))
        assertEquals(26, Format.randomTopic().length)
    }
}
