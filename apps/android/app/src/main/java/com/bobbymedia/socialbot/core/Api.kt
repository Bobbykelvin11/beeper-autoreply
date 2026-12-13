package com.bobbymedia.socialbot.core

import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/** Sends one HTTP request; swapped for a fake in tests (no network). */
fun interface Transport {
    fun send(method: String, url: String, headers: Map<String, String>, body: String?): Pair<Int, String>
}

class HttpTransport : Transport {
    override fun send(method: String, url: String, headers: Map<String, String>, body: String?): Pair<Int, String> {
        val c = URL(url).openConnection() as HttpURLConnection
        c.requestMethod = method
        c.connectTimeout = 20_000
        c.readTimeout = 60_000
        headers.forEach { (k, v) -> c.setRequestProperty(k, v) }
        if (body != null) {
            c.doOutput = true
            c.outputStream.use { it.write(body.toByteArray()) }
        }
        val code = c.responseCode
        val text = (if (code >= 400) c.errorStream else c.inputStream)?.bufferedReader()?.use { it.readText() } ?: ""
        c.disconnect()
        return code to text
    }
}

class ApiException(val status: Int, message: String) : Exception(message)

// ---- models (lenient: missing fields get defaults) ------------------------------------

private fun JSONObject.str(k: String, d: String = "") = if (has(k) && !isNull(k)) optString(k, d) else d
private fun JSONObject.strOrNull(k: String) = if (has(k) && !isNull(k)) optString(k) else null
private fun JSONObject.num(k: String) = optDouble(k, 0.0).let { if (it.isNaN()) 0.0 else it }
private fun JSONArray?.objects(): List<JSONObject> = if (this == null) emptyList() else (0 until length()).mapNotNull { optJSONObject(it) }
private fun JSONArray?.strings(): List<String> = if (this == null) emptyList() else (0 until length()).map { optString(it) }
/** Beeper lists come as an array or as { items: [...] }. */
private fun JSONObject.list(k: String): List<JSONObject> = optJSONArray(k)?.objects() ?: optJSONObject(k)?.optJSONArray("items").objects()

data class Chat(val chatID: String, val title: String, val network: String, val allowed: Boolean, val mode: String, val instructions: String, val tag: String) {
    companion object {
        fun from(o: JSONObject) = Chat(o.str("chatID"), o.str("title", o.str("chatID")), o.str("network"), o.optBoolean("allowed"), o.str("mode", "default"), o.str("instructions"), o.str("tag", "normal"))
    }
}

data class Draft(val id: String, val chatTitle: String, val network: String, val incomingText: String, val text: String, val createdAt: Double, val handoff: String?) {
    companion object {
        fun from(o: JSONObject) = Draft(o.str("id"), o.str("chatTitle"), o.str("network"), o.str("incomingText"), o.str("text"), o.num("createdAt"), o.strOrNull("handoff"))
    }
}

data class Handoff(val id: String, val chatTitle: String, val network: String, val text: String, val category: String, val reason: String, val createdAt: Double) {
    companion object {
        fun from(o: JSONObject) = Handoff(o.str("id"), o.str("chatTitle"), o.str("network"), o.str("text"), o.str("category"), o.str("reason"), o.num("createdAt"))
    }
}

data class KeywordRule(
    val id: String = "", val name: String = "", val enabled: Boolean = true, val keywords: List<String> = emptyList(),
    val match: String = "contains", val action: String = "reply", val reply: String = "", val useAI: Boolean = false,
    val aiInstruction: String = "", val mode: String = "chat", val anyChat: Boolean = false,
) {
    fun problem(): String? = when {
        keywords.isEmpty() -> "Add at least one keyword."
        action == "reply" && reply.isBlank() && !useAI -> "Write a reply, or turn on \"AI writes it\"."
        else -> null
    }
    fun toJson(): JSONObject = JSONObject().put("id", id).put("name", name).put("enabled", enabled).put("keywords", JSONArray(keywords))
        .put("match", match).put("action", action).put("reply", reply).put("useAI", useAI).put("aiInstruction", aiInstruction).put("mode", mode).put("anyChat", anyChat)
    companion object {
        fun from(o: JSONObject) = KeywordRule(o.str("id"), o.str("name"), o.optBoolean("enabled", true), o.optJSONArray("keywords").strings(), o.str("match", "contains"),
            o.str("action", "reply"), o.str("reply"), o.optBoolean("useAI"), o.str("aiInstruction"), o.str("mode", "chat"), o.optBoolean("anyChat"))
    }
}

data class Fact(val id: Int, val scope: String, val kind: String, val text: String, val done: Boolean) {
    companion object {
        fun from(o: JSONObject) = Fact(o.optInt("id"), o.str("scope"), o.str("kind", "fact"), o.str("text"), o.optBoolean("done"))
    }
}

data class Contact(val chatID: String, val name: String, val network: String, val about: String, val factCount: Int, val promiseCount: Int) {
    companion object {
        fun from(o: JSONObject) = Contact(o.str("chatID"), o.str("name"), o.str("network"), o.str("about"), o.optInt("factCount"), o.optInt("promiseCount"))
    }
}

data class Summary(val id: Int, val text: String, val createdAt: Double)
data class Turn(val fromMe: Boolean, val text: String)
data class ContactDetail(val contact: Contact?, val facts: List<Fact>, val summaries: List<Summary>, val recent: List<Turn>)
data class MemoryOverview(val stats: JSONObject, val owner: List<Fact>, val contacts: List<Contact>)
data class Digest(val id: String, val createdAt: Double, val text: String)

data class Account(val accountID: String, val network: String, val status: String, val name: String, val bridgeID: String?, val loginID: String?) {
    val needsRelink get() = status in setOf("reconnect_required", "connection_required", "attention_required", "disconnected")
    companion object {
        fun from(o: JSONObject): Account {
            val u = o.optJSONObject("user")
            val name = u?.strOrNull("fullName") ?: u?.strOrNull("username") ?: u?.strOrNull("phoneNumber") ?: o.str("accountID")
            return Account(o.str("accountID"), o.str("network", o.optJSONObject("bridge")?.str("id") ?: "Account"), o.str("status"), name, o.optJSONObject("bridge")?.strOrNull("id"), o.strOrNull("loginID"))
        }
    }
}

data class Bridge(val id: String, val title: String, val activeAccounts: Int) {
    companion object {
        fun from(o: JSONObject) = Bridge(o.str("id"), o.strOrNull("displayName") ?: o.strOrNull("network") ?: o.str("id"), o.optInt("activeAccountCount"))
    }
}

data class LoginFlow(val id: String, val name: String, val description: String?)
data class LoginField(val id: String, val label: String?, val type: String?, val name: String?, val optional: Boolean, val initialValue: String?)
data class LoginStep(val type: String, val stepID: String, val instructions: String?, val fields: List<LoginField>, val url: String?, val userAgent: String?, val expectedFinalURLRegex: String?, val displayType: String?, val displayData: String?)
data class LoginSession(val id: String, val status: String, val step: LoginStep?, val error: String?) {
    val finished get() = status in setOf("complete", "cancelled", "failed")
    companion object {
        fun from(o: JSONObject): LoginSession {
            val s = o.optJSONObject("currentStep")
            val step = s?.let { st ->
                val d = st.optJSONObject("display")
                LoginStep(st.str("type"), st.str("stepID"), st.strOrNull("instructions"),
                    st.optJSONArray("fields").objects().map { f -> LoginField(f.str("id"), f.strOrNull("label"), f.strOrNull("type"), f.strOrNull("name"), f.optBoolean("optional"), f.strOrNull("initialValue")) },
                    st.strOrNull("url"), st.strOrNull("userAgent"), st.strOrNull("expectedFinalURLRegex"), d?.strOrNull("type"), d?.strOrNull("data"))
            }
            val err = o.opt("error")
            val errText = when (err) {
                is String -> err
                is JSONObject -> err.optString("message", err.toString())
                else -> null
            }
            return LoginSession(o.str("loginSessionID"), o.str("status"), step, errText)
        }
    }
}

data class BeeperState(val state: String, val userID: String?, val verification: JSONObject?)

// ---- client ---------------------------------------------------------------------------

class ApiClient(val base: String, private val secret: String, private val transport: Transport = HttpTransport()) {
    private fun enc(s: String) = URLEncoder.encode(s, "UTF-8").replace("+", "%20")

    fun call(method: String, path: String, body: JSONObject? = null): JSONObject {
        val headers = mutableMapOf("Authorization" to "Bearer ${secret}", "Accept" to "application/json")
        if (body != null) headers["Content-Type"] = "application/json"
        val (code, text) = transport.send(method, "${base.trimEnd('/')}/bot/api/${path}", headers, body?.toString())
        val json = try { if (text.isBlank()) JSONObject() else JSONObject(text) } catch (e: Exception) { null }
        if (code !in 200..299) {
            val msg = json?.optString("error")?.takeIf { it.isNotEmpty() }
                ?: if (code == 401) "Wrong access key" else if (code == 0) "Can't reach the server" else "Server error ${code}"
            throw ApiException(code, msg)
        }
        return json ?: throw ApiException(code, "The server sent something unexpected. Is this the SocialBot address?")
    }

    fun ping() = call("GET", "ping")
    fun overview() = call("GET", "overview")
    fun settings(): JSONObject = call("GET", "settings").optJSONObject("settings") ?: JSONObject()
    fun patchSettings(patch: JSONObject): JSONObject = call("PUT", "settings", JSONObject().put("settings", patch)).optJSONObject("settings") ?: JSONObject()
    fun setAway(status: String) { call("POST", "away", JSONObject().put("status", status)) }

    fun chats(refresh: Boolean) = call("GET", if (refresh) "chats?refresh=1" else "chats").optJSONArray("chats").objects().map(Chat::from)
    fun updateChat(id: String, patch: JSONObject) = Chat.from(call("PUT", "chats/${enc(id)}", patch).optJSONObject("chat") ?: JSONObject())

    fun drafts() = call("GET", "drafts").optJSONArray("drafts").objects().map(Draft::from)
    fun sendDraft(id: String, text: String?) { call("POST", "drafts/${enc(id)}/send", JSONObject().apply { if (text != null) put("text", text) }) }
    fun rejectDraft(id: String) { call("POST", "drafts/${enc(id)}/reject", JSONObject()) }
    fun handoffs() = call("GET", "handoffs").optJSONArray("handoffs").objects().map(Handoff::from)
    fun resolveHandoff(id: String) { call("POST", "handoffs/${enc(id)}/resolve", JSONObject()) }

    fun rules() = call("GET", "rules").optJSONArray("rules").objects().map(KeywordRule::from)
    fun saveRules(rules: List<KeywordRule>) = call("PUT", "rules", JSONObject().put("rules", JSONArray(rules.map { it.toJson() }))).optJSONArray("rules").objects().map(KeywordRule::from)
    fun digests() = call("GET", "digests").optJSONArray("digests").objects().map { Digest(it.str("id"), it.num("createdAt"), it.str("text")) }
    fun runDigest() { call("POST", "digests/run", JSONObject()) }

    fun memory(): MemoryOverview {
        val o = call("GET", "memory")
        return MemoryOverview(o.optJSONObject("stats") ?: JSONObject(), o.optJSONArray("owner").objects().map(Fact::from), o.optJSONArray("contacts").objects().map(Contact::from))
    }
    fun addFact(scope: String, chatID: String?, text: String) = Fact.from(call("POST", "memory/facts", JSONObject().put("scope", scope).put("kind", "fact").put("text", text).apply { if (chatID != null) put("chatID", chatID) }).optJSONObject("fact") ?: JSONObject())
    fun updateFact(id: Int, text: String, done: Boolean) { call("PUT", "memory/facts/${id}", JSONObject().put("text", text).put("done", done)) }
    fun deleteFact(id: Int) { call("DELETE", "memory/facts/${id}") }
    fun contact(chatID: String): ContactDetail {
        val o = call("GET", "memory/contacts/${enc(chatID)}")
        return ContactDetail(o.optJSONObject("contact")?.let(Contact::from), o.optJSONArray("facts").objects().map(Fact::from),
            o.optJSONArray("summaries").objects().map { Summary(it.optInt("id"), it.str("text"), it.num("createdAt")) },
            o.optJSONArray("recent").objects().map { Turn(it.optBoolean("fromMe"), it.str("text")) })
    }
    fun setAbout(chatID: String, about: String) { call("PUT", "memory/contacts/${enc(chatID)}", JSONObject().put("about", about)) }
    fun forgetContact(chatID: String) { call("DELETE", "memory/contacts/${enc(chatID)}") }
    fun summarize(chatID: String) { call("POST", "memory/contacts/${enc(chatID)}/summarize", JSONObject()) }

    fun backup(): JSONObject = call("GET", "backup").optJSONObject("backup") ?: JSONObject()
    fun configureBackup(patch: JSONObject): JSONObject = call("PUT", "backup", patch).optJSONObject("backup") ?: JSONObject()
    fun runBackup(): JSONObject = call("POST", "backup/run", JSONObject()).optJSONObject("backup") ?: JSONObject()
    fun restoreBackup() { call("POST", "backup/restore", JSONObject()) }
    fun testAI(text: String): String = call("POST", "test-ai", JSONObject().put("text", text)).optString("reply", "(no reply)")

    fun beeperState(): BeeperState {
        val s = call("GET", "link/state").optJSONObject("state") ?: JSONObject()
        return BeeperState(s.str("state"), s.optJSONObject("matrix")?.strOrNull("userID"), s.optJSONObject("verification"))
    }
    fun beeperEmail(email: String): String = call("POST", "link/email", JSONObject().put("email", email)).str("setupRequestID")
    fun beeperCode(reqID: String, code: String, username: String?): Boolean {
        val b = JSONObject().put("setupRequestID", reqID).put("code", code)
        if (username != null) b.put("username", username).put("acceptTerms", true)
        return call("POST", "link/code", b).optBoolean("ok")
    }
    fun beeperVerify() { call("POST", "link/verify", JSONObject()) }
    fun beeperVerifyAction(id: String, action: String) { call("POST", "link/verify/${enc(id)}/${action}", JSONObject()) }
    fun beeperRecovery(key: String) { call("POST", "link/recovery-key", JSONObject().put("recoveryKey", key)) }

    fun accounts() = call("GET", "accounts").list("accounts").map(Account::from)
    fun bridges() = call("GET", "bridges").list("bridges").map(Bridge::from)
    fun flows(bridgeID: String) = call("GET", "bridges/${enc(bridgeID)}/flows").list("flows").map { LoginFlow(it.str("id"), it.strOrNull("name") ?: it.str("id"), it.strOrNull("description")) }
    fun startLogin(bridgeID: String, flowID: String?, accountID: String? = null, loginID: String? = null): LoginSession {
        val b = JSONObject()
        if (flowID != null) b.put("flowID", flowID)
        if (accountID != null) b.put("accountID", accountID)
        if (loginID != null) b.put("loginID", loginID)
        return LoginSession.from(call("POST", "bridges/${enc(bridgeID)}/login", b).optJSONObject("session") ?: JSONObject())
    }
    fun loginState(bridgeID: String, sid: String) = LoginSession.from(call("GET", "bridges/${enc(bridgeID)}/login/${enc(sid)}").optJSONObject("session") ?: JSONObject())
    fun submitStep(bridgeID: String, sid: String, step: String, type: String, fields: Map<String, String>?): LoginSession {
        val b = JSONObject().put("type", type)
        if (fields != null) b.put("fields", JSONObject(fields as Map<*, *>))
        return LoginSession.from(call("POST", "bridges/${enc(bridgeID)}/login/${enc(sid)}/steps/${enc(step)}", b).optJSONObject("session") ?: JSONObject())
    }
    fun cancelLogin(bridgeID: String, sid: String) { call("DELETE", "bridges/${enc(bridgeID)}/login/${enc(sid)}") }
}
