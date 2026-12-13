package com.bobbymedia.socialbot

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.bobbymedia.socialbot.core.ApiClient
import com.bobbymedia.socialbot.core.ApiException
import com.bobbymedia.socialbot.core.Chat
import com.bobbymedia.socialbot.core.Draft
import com.bobbymedia.socialbot.core.Handoff
import com.bobbymedia.socialbot.core.ServerAddress
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

class AppState : ViewModel() {
    var client by mutableStateOf<ApiClient?>(null)
    var serverText by mutableStateOf("")
    var overview by mutableStateOf(JSONObject())
    var settings by mutableStateOf(JSONObject())
    var drafts by mutableStateOf<List<Draft>>(emptyList())
    var handoffs by mutableStateOf<List<Handoff>>(emptyList())
    var chats by mutableStateOf<List<Chat>>(emptyList())
    var error by mutableStateOf<String?>(null)
    private var poll: Job? = null

    private fun prefs(ctx: Context) = ctx.getSharedPreferences("socialbot", Context.MODE_PRIVATE)

    fun load(ctx: Context) {
        val p = prefs(ctx)
        serverText = p.getString("server", "") ?: ""
        val key = p.getString("key", null)
        if (serverText.isNotEmpty() && key != null) client = ApiClient(serverText, key)
    }

    suspend fun connect(ctx: Context, server: String, key: String) {
        val url = ServerAddress.normalize(server)
        val k = key.trim()
        if (k.length < 12) throw ApiException(0, "The access key is at least 12 characters (the CONTROL_SECRET you set on the server).")
        val c = ApiClient(url, k)
        io {
            try { c.ping() } catch (e: ApiException) { throw e } catch (e: Exception) {
                throw ApiException(0, "Can't reach the server. If it's on Render's free plan it may be waking up — wait a minute and try again.")
            }
            c.overview()
        }
        prefs(ctx).edit().putString("server", url).putString("key", k).apply()
        serverText = url
        client = c
        refresh()
    }

    fun disconnect(ctx: Context) {
        poll?.cancel(); poll = null
        prefs(ctx).edit().remove("key").apply()
        client = null
        drafts = emptyList(); handoffs = emptyList(); chats = emptyList(); overview = JSONObject()
    }

    suspend fun <T> io(block: () -> T): T = withContext(Dispatchers.IO) { block() }

    /** Runs a call off the main thread; shows errors in the banner. */
    fun run(after: (() -> Unit)? = null, block: (ApiClient) -> Unit) {
        val c = client ?: return
        viewModelScope.launch {
            try { io { block(c) }; error = null; after?.invoke() } catch (e: Exception) { error = e.message ?: e.toString() }
        }
    }

    suspend fun refresh() {
        val c = client ?: return
        try {
            val r = io { listOf(c.overview(), c.settings()) to (c.drafts() to c.handoffs()) }
            overview = r.first[0]; settings = r.first[1]; drafts = r.second.first; handoffs = r.second.second
            error = null
        } catch (e: Exception) { error = e.message }
    }

    fun refreshAsync() { viewModelScope.launch { refresh() } }

    fun loadChats(refresh: Boolean) {
        val c = client ?: return
        viewModelScope.launch { try { chats = io { c.chats(refresh) } } catch (e: Exception) { error = e.message } }
    }

    fun updateChat(id: String, patch: JSONObject) {
        val c = client ?: return
        viewModelScope.launch {
            try {
                val updated = io { c.updateChat(id, patch) }
                chats = chats.map { if (it.chatID == id) updated else it }
            } catch (e: Exception) { error = e.message }
        }
    }

    /** Saves a partial settings change, e.g. {"away":{"status":"busy"}}. */
    fun patchSettings(patch: JSONObject, onDone: (() -> Unit)? = null) {
        val c = client ?: return
        viewModelScope.launch {
            try { settings = io { c.patchSettings(patch) }; error = null; onDone?.invoke() } catch (e: Exception) { error = e.message }
        }
    }

    fun startPolling() {
        if (poll != null) return
        poll = viewModelScope.launch {
            while (isActive) { refresh(); delay(20_000) }
        }
    }

    fun stopPolling() { poll?.cancel(); poll = null }
}

/** Nested lookups on settings JSON: s.path("away","status") */
fun JSONObject.path(vararg keys: String): Any? {
    var cur: Any? = this
    for (k in keys) cur = (cur as? JSONObject)?.opt(k)
    return cur
}
fun JSONObject.pStr(vararg keys: String, d: String = "") = (path(*keys) as? String) ?: d
fun JSONObject.pBool(vararg keys: String) = (path(*keys) as? Boolean) ?: false
fun JSONObject.pInt(vararg keys: String, d: Int = 0) = (path(*keys) as? Number)?.toInt() ?: d
/** Builds {"a":{"b":value}} for a partial settings save. */
fun patchOf(vararg keys: String, value: Any): JSONObject {
    var o: Any = value
    for (k in keys.reversed()) o = JSONObject().put(k, o)
    return o as JSONObject
}
