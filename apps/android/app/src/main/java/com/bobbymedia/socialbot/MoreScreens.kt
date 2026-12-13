@file:OptIn(ExperimentalMaterial3Api::class)

package com.bobbymedia.socialbot

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.bobbymedia.socialbot.core.ContactDetail
import com.bobbymedia.socialbot.core.Digest
import com.bobbymedia.socialbot.core.Fact
import com.bobbymedia.socialbot.core.Format
import com.bobbymedia.socialbot.core.KeywordRule
import com.bobbymedia.socialbot.core.Keywords
import com.bobbymedia.socialbot.core.MemoryOverview
import com.bobbymedia.socialbot.core.TimeCheck
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

@Composable
fun MoreScreen(state: AppState) {
    var page by remember { mutableStateOf<String?>(null) }
    val ctx = LocalContext.current
    val back = { page = null }
    when (page) {
        "away" -> { AwayPage(state, back); return }
        "rules" -> { RulesPage(state, back); return }
        "handoff" -> { HandoffPage(state, back); return }
        "digest" -> { DigestPage(state, back); return }
        "memory" -> { MemoryPage(state, back); return }
        "backup" -> { BackupPage(state, back); return }
        "ai" -> { AIPage(state, back); return }
        "push" -> { PushPage(state, back); return }
    }
    var confirm by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        ErrorBanner(state)
        Text("More", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        SectionTitle("Automations")
        MenuRow("Away & busy") { page = "away" }
        MenuRow("Keyword replies") { page = "rules" }
        MenuRow("Send to me (money, emergencies…)") { page = "handoff" }
        MenuRow("Daily digest") { page = "digest" }
        SectionTitle("Memory")
        MenuRow("What the bot remembers") { page = "memory" }
        MenuRow("Cloud backup") { page = "backup" }
        SectionTitle("Bot")
        MenuRow("AI & personality") { page = "ai" }
        MenuRow("Notifications") { page = "push" }
        SectionTitle("This phone")
        Text("Server: " + state.serverText, style = MaterialTheme.typography.bodySmall)
        Text("App 1.0.0", style = MaterialTheme.typography.bodySmall)
        TextButton(onClick = { confirm = true }) { Text("Disconnect this phone", color = Color(0xFFDC2626)) }
    }
    if (confirm) AlertDialog(onDismissRequest = { confirm = false }, title = { Text("Disconnect?") },
        text = { Text("Forget the server address and key on this phone? The bot keeps running.") },
        confirmButton = { TextButton(onClick = { confirm = false; state.disconnect(ctx) }) { Text("Disconnect") } },
        dismissButton = { TextButton(onClick = { confirm = false }) { Text("Cancel") } })
}

@Composable
fun MenuRow(label: String, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(vertical = 12.dp)) {
        Text(label, Modifier.weight(1f))
        Text("›")
    }
    HorizontalDivider()
}

@Composable
fun Page(title: String, state: AppState, onBack: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    BackHandler(onBack = onBack)
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        TextButton(onClick = onBack) { Text("‹ Back") }
        ErrorBanner(state)
        Text(title, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        content()
    }
}

@Composable
fun ToggleRow(label: String, value: Boolean, onChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f))
        Switch(value, onChange)
    }
}

@Composable
fun TimeInput(label: String, value: String, onChange: (String) -> Unit) {
    OutlinedTextField(value, onChange, label = { Text(label) }, singleLine = true, isError = !TimeCheck.valid(value),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.width(140.dp))
}

@Composable
fun SaveButton(onClick: () -> Unit) {
    var saved by remember { mutableStateOf(false) }
    Button(onClick = { onClick(); saved = true }, modifier = Modifier.padding(top = 8.dp)) { Text(if (saved) "Saved ✓" else "Save") }
}

@Composable
fun AwayPage(state: AppState, onBack: () -> Unit) {
    val s = state.settings
    var status by remember { mutableStateOf(s.pStr("away", "status", d = "off")) }
    var sched by remember { mutableStateOf(s.pBool("away", "scheduleEnabled")) }
    var start by remember { mutableStateOf(s.pStr("away", "start", d = "22:00")) }
    var end by remember { mutableStateOf(s.pStr("away", "end", d = "07:00")) }
    var days by remember { mutableStateOf((s.path("away", "days") as? JSONArray)?.let { a -> (0 until a.length()).map { a.optInt(it) }.toSet() } ?: setOf(1, 2, 3, 4, 5)) }
    var tz by remember { mutableStateOf(s.pStr("away", "timeZone", d = "America/New_York")) }
    var msg by remember { mutableStateOf(s.pStr("away", "message")) }
    var busyMsg by remember { mutableStateOf(s.pStr("away", "busyMessage")) }
    var useAI by remember { mutableStateOf(s.pBool("away", "useAI")) }
    var cooldown by remember { mutableIntStateOf(s.pInt("away", "cooldownHours", d = 6)) }
    var allDirect by remember { mutableStateOf(s.pBool("away", "includeAllDirectChats")) }
    var quiet by remember { mutableStateOf(s.pBool("quietHours", "enabled")) }
    var qStart by remember { mutableStateOf(s.pStr("quietHours", "start", d = "23:00")) }
    var qEnd by remember { mutableStateOf(s.pStr("quietHours", "end", d = "07:00")) }
    val names = listOf("Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat")
    Page("Away & busy", state, onBack) {
        Choice(listOf("off" to "Available", "away" to "Away", "busy" to "Busy"), status) { status = it }
        Text("While away or busy, people get one short note (at most every $cooldown h per chat).", style = MaterialTheme.typography.bodySmall)
        SectionTitle("Schedule")
        ToggleRow("Away on a schedule", sched) { sched = it }
        if (sched) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { TimeInput("From", start) { start = it }; TimeInput("Until", end) { end = it } }
            Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                names.forEachIndexed { i, n -> FilterChip(selected = i in days, onClick = { days = if (i in days) days - i else days + i }, label = { Text(n.take(2)) }) }
            }
            OutlinedTextField(tz, { tz = it }, label = { Text("Time zone") }, singleLine = true)
        }
        SectionTitle("Messages")
        OutlinedTextField(msg, { msg = it }, label = { Text("Away message ({name} = first name)") }, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(busyMsg, { busyMsg = it }, label = { Text("Busy message") }, modifier = Modifier.fillMaxWidth())
        ToggleRow("Let AI word it (follows the chat's language)", useAI) { useAI = it }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Repeat at most every $cooldown h", Modifier.weight(1f))
            TextButton(onClick = { if (cooldown > 1) cooldown-- }) { Text("−") }
            TextButton(onClick = { if (cooldown < 72) cooldown++ }) { Text("+") }
        }
        ToggleRow("Answer every direct chat while away", allDirect) { allDirect = it }
        SectionTitle("Quiet hours (no auto-sending)")
        ToggleRow("Quiet hours", quiet) { quiet = it }
        if (quiet) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { TimeInput("From", qStart) { qStart = it }; TimeInput("Until", qEnd) { qEnd = it } }
        SaveButton {
            val away = JSONObject().put("status", status).put("scheduleEnabled", sched).put("start", start).put("end", end).put("days", JSONArray(days.sorted()))
                .put("timeZone", tz).put("message", msg).put("busyMessage", busyMsg).put("useAI", useAI).put("cooldownHours", cooldown).put("includeAllDirectChats", allDirect)
            state.patchSettings(JSONObject().put("away", away).put("quietHours", JSONObject().put("enabled", quiet).put("start", qStart).put("end", qEnd)))
        }
    }
}

@Composable
fun HandoffPage(state: AppState, onBack: () -> Unit) {
    val s = state.settings
    var on by remember { mutableStateOf(s.path("handoff", "enabled") as? Boolean ?: true) }
    val cats = listOf("money" to "Money & payments", "emergency" to "Emergencies & health", "security" to "Codes, passwords & account security", "legal" to "Legal & police")
    var catVals by remember { mutableStateOf(cats.associate { (k, _) -> k to (s.path("handoff", "categories", k) as? Boolean ?: true) }) }
    var extra by remember { mutableStateOf((s.path("handoff", "extraKeywords") as? JSONArray)?.let { a -> Keywords.join((0 until a.length()).map { a.optString(it) }) } ?: "") }
    var draftAnyway by remember { mutableStateOf(s.path("handoff", "draftAnyway") as? Boolean ?: true) }
    Page("Send to me", state, onBack) {
        ToggleRow("Flag sensitive messages for me", on) { on = it }
        cats.forEach { (k, label) -> ToggleRow(label, catVals[k] == true) { v -> catVals = catVals + (k to v) } }
        Text("These never get an automatic reply. You get a push and they show in Inbox › Needs you.", style = MaterialTheme.typography.bodySmall)
        OutlinedTextField(extra, { extra = it }, label = { Text("Extra words (comma separated)") }, modifier = Modifier.fillMaxWidth())
        ToggleRow("Still write a draft for me to approve", draftAnyway) { draftAnyway = it }
        SaveButton {
            val c = JSONObject(); catVals.forEach { (k, v) -> c.put(k, v) }
            state.patchSettings(patchOf("handoff", value = JSONObject().put("enabled", on).put("categories", c).put("extraKeywords", JSONArray(Keywords.parse(extra))).put("draftAnyway", draftAnyway)))
        }
    }
}

@Composable
fun AIPage(state: AppState, onBack: () -> Unit) {
    val s = state.settings
    val scope = rememberCoroutineScope()
    var mode by remember { mutableStateOf(s.pStr("defaultMode", d = "approve")) }
    var allDirect by remember { mutableStateOf(s.pBool("allowAllDirectChats")) }
    var groups by remember { mutableStateOf(s.pBool("allowGroups")) }
    var owner by remember { mutableStateOf(s.pStr("ownerName")) }
    var persona by remember { mutableStateOf(s.pStr("persona")) }
    var style by remember { mutableStateOf(s.pStr("style")) }
    var lang by remember { mutableStateOf(s.path("languageAware") as? Boolean ?: true) }
    var baseURL by remember { mutableStateOf(s.pStr("provider", "baseURL", d = "https://api.groq.com/openai/v1")) }
    var model by remember { mutableStateOf(s.pStr("provider", "model", d = "openai/gpt-oss-120b")) }
    var key by remember { mutableStateOf("") }
    var test by remember { mutableStateOf("How far, you dey come today?") }
    var reply by remember { mutableStateOf<String?>(null) }
    Page("AI & personality", state, onBack) {
        SectionTitle("Reply mode for new chats")
        Choice(listOf("approve" to "Ask me first", "auto" to "Auto-reply"), mode) { mode = it }
        ToggleRow("Answer every direct chat (not only ones I switch on)", allDirect) { allDirect = it }
        ToggleRow("Group chats too", groups) { groups = it }
        SectionTitle("You")
        OutlinedTextField(owner, { owner = it }, label = { Text("Your name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(persona, { persona = it }, label = { Text("About you / persona") }, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(style, { style = it }, label = { Text("How you write") }, modifier = Modifier.fillMaxWidth())
        ToggleRow("Match Pidgin when they write Pidgin (otherwise clean English)", lang) { lang = it }
        SectionTitle("AI (free)")
        OutlinedTextField(baseURL, { baseURL = it }, label = { Text("Base URL") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(model, { model = it }, label = { Text("Model") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(key, { key = it }, label = { Text(if (state.overview.pBool("status", "provider", "hasKey")) "API key saved (paste to replace)" else "API key") },
            singleLine = true, visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth())
        Text("Free option: make a key at console.groq.com (no card). Any OpenAI-compatible server works.", style = MaterialTheme.typography.bodySmall)
        SaveButton {
            val p = JSONObject().put("baseURL", baseURL).put("model", model)
            if (key.isNotBlank()) p.put("apiKey", key.trim())
            state.patchSettings(JSONObject().put("defaultMode", mode).put("allowAllDirectChats", allDirect).put("allowGroups", groups).put("ownerName", owner)
                .put("persona", persona).put("style", style).put("languageAware", lang).put("provider", p)) { key = ""; state.refreshAsync() }
        }
        SectionTitle("Try it")
        OutlinedTextField(test, { test = it }, label = { Text("Test message") }, modifier = Modifier.fillMaxWidth())
        OutlinedButton(onClick = {
            val c = state.client ?: return@OutlinedButton
            scope.launch { reply = try { state.io { c.testAI(test) } } catch (e: Exception) { e.message } }
        }) { Text("Test AI reply") }
        reply?.let { Text(it) }
    }
}

@Composable
fun PushPage(state: AppState, onBack: () -> Unit) {
    val s = state.settings
    var on by remember { mutableStateOf(s.pBool("push", "ntfyEnabled")) }
    var topic by remember { mutableStateOf(s.pStr("push", "ntfyTopic").ifEmpty { Format.randomTopic() }) }
    var server by remember { mutableStateOf(s.pStr("push", "ntfyServer", d = "https://ntfy.sh")) }
    var withText by remember { mutableStateOf(s.pBool("push", "includeText")) }
    Page("Notifications", state, onBack) {
        ToggleRow("Push to my phone (ntfy, free)", on) { on = it }
        OutlinedTextField(topic, { topic = it }, label = { Text("Topic") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        TextButton(onClick = { topic = Format.randomTopic() }) { Text("New random topic") }
        OutlinedTextField(server, { server = it }, label = { Text("Server") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        ToggleRow("Include message text in the push", withText) { withText = it }
        Text("Install the free ntfy app (Play Store / F-Droid), tap +, and subscribe to the same topic. Anyone who knows the topic can read it, so keep it random and leave \"include text\" off.", style = MaterialTheme.typography.bodySmall)
        SaveButton { state.patchSettings(patchOf("push", value = JSONObject().put("ntfyEnabled", on).put("ntfyTopic", topic.trim()).put("ntfyServer", server.trim()).put("includeText", withText))) }
    }
}

@Composable
fun RulesPage(state: AppState, onBack: () -> Unit) {
    var rules by remember { mutableStateOf<List<KeywordRule>>(emptyList()) }
    var editing by remember { mutableStateOf<KeywordRule?>(null) }
    val scope = rememberCoroutineScope()
    fun save(list: List<KeywordRule>) {
        val c = state.client ?: return
        scope.launch { try { rules = state.io { c.saveRules(list) }; state.error = null } catch (e: Exception) { state.error = e.message } }
    }
    LaunchedEffect(Unit) { val c = state.client ?: return@LaunchedEffect; try { rules = state.io { c.rules() } } catch (e: Exception) { state.error = e.message } }
    editing?.let { r -> RuleEditor(state, r, onCancel = { editing = null }) { u -> editing = null; save(if (u.id.isNotEmpty() && rules.any { it.id == u.id }) rules.map { if (it.id == u.id) u else it } else rules + u) }; return }
    Page("Keyword replies", state, onBack) {
        Button(onClick = { editing = KeywordRule() }) { Text("+ New rule") }
        if (rules.isEmpty()) Text("No keyword replies yet. Example: “price, how much” → “Prices are on my page: …”", style = MaterialTheme.typography.bodySmall)
        rules.forEach { r ->
            Card(Modifier.fillMaxWidth().clickable { editing = r }) {
                Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(r.name.ifEmpty { Keywords.join(r.keywords) }, fontWeight = FontWeight.Bold)
                        Text(when (r.action) { "handoff" -> "→ send to me"; "ignore" -> "→ stay silent"; else -> "→ " + if (r.useAI) "AI answers" else r.reply }, style = MaterialTheme.typography.bodySmall, maxLines = 2)
                        if (!r.enabled) Text("paused", style = MaterialTheme.typography.labelSmall)
                    }
                    TextButton(onClick = { save(rules.filter { it !== r }) }) { Text("Delete", color = Color(0xFFDC2626)) }
                }
            }
        }
        Text("Rules are checked before the AI. Money/emergency messages still come to you.", style = MaterialTheme.typography.bodySmall)
    }
}

@Composable
fun RuleEditor(state: AppState, rule: KeywordRule, onCancel: () -> Unit, onSave: (KeywordRule) -> Unit) {
    var r by remember { mutableStateOf(rule) }
    var words by remember { mutableStateOf(Keywords.join(rule.keywords)) }
    Page(if (rule.id.isEmpty()) "New rule" else "Edit rule", state, onCancel) {
        SectionTitle("When a message")
        Choice(listOf("contains" to "Contains", "exact" to "Is exactly", "starts-with" to "Starts with"), r.match) { r = r.copy(match = it) }
        OutlinedTextField(words, { words = it; r = r.copy(keywords = Keywords.parse(it)) }, label = { Text("Keywords, comma separated") }, modifier = Modifier.fillMaxWidth())
        ToggleRow("Any chat (not only chats I switched on)", r.anyChat) { r = r.copy(anyChat = it) }
        SectionTitle("Then")
        Choice(listOf("reply" to "Reply", "handoff" to "Send to me", "ignore" to "Stay silent"), r.action) { r = r.copy(action = it) }
        if (r.action == "reply") {
            ToggleRow("AI writes it", r.useAI) { r = r.copy(useAI = it) }
            if (r.useAI) OutlinedTextField(r.aiInstruction, { r = r.copy(aiInstruction = it) }, label = { Text("Tell the AI what to say") }, modifier = Modifier.fillMaxWidth())
            else OutlinedTextField(r.reply, { r = r.copy(reply = it) }, label = { Text("Reply text ({name} = first name)") }, modifier = Modifier.fillMaxWidth())
            Choice(listOf("chat" to "Like the chat", "approve" to "Ask first", "auto" to "Auto"), r.mode) { r = r.copy(mode = it) }
        }
        OutlinedTextField(r.name, { r = r.copy(name = it) }, label = { Text("Name (optional)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        ToggleRow("On", r.enabled) { r = r.copy(enabled = it) }
        r.problem()?.let { Text(it, color = Color(0xFFEA580C)) }
        Button(onClick = { onSave(r) }, enabled = r.problem() == null) { Text("Save rule") }
    }
}


@Composable
fun DigestPage(state: AppState, onBack: () -> Unit) {
    val s = state.settings
    val scope = rememberCoroutineScope()
    var digests by remember { mutableStateOf<List<Digest>>(emptyList()) }
    var on by remember { mutableStateOf(s.path("digest", "enabled") as? Boolean ?: true) }
    var time by remember { mutableStateOf(s.pStr("digest", "time", d = "21:00")) }
    var push by remember { mutableStateOf(s.path("digest", "push") as? Boolean ?: true) }
    var note by remember { mutableStateOf(s.pBool("digest", "sendToNoteToSelf")) }
    suspend fun load() { val c = state.client ?: return; try { digests = state.io { c.digests() } } catch (e: Exception) { state.error = e.message } }
    LaunchedEffect(Unit) { load() }
    Page("Daily digest", state, onBack) {
        ToggleRow("Daily digest", on) { on = it }
        TimeInput("Time", time) { time = it }
        ToggleRow("Push it to my phone", push) { push = it }
        ToggleRow("Also post it to my Beeper Note to Self", note) { note = it }
        SaveButton { state.patchSettings(patchOf("digest", value = JSONObject().put("enabled", on).put("time", time).put("push", push).put("sendToNoteToSelf", note))) }
        OutlinedButton(onClick = { state.run(after = { scope.launch { load() } }) { it.runDigest() } }) { Text("Make one now") }
        digests.reversed().forEach { d ->
            SectionTitle(Format.timeAgo(d.createdAt))
            Text(d.text, style = MaterialTheme.typography.bodySmall)
        }
    }
}

@Composable
fun MemoryPage(state: AppState, onBack: () -> Unit) {
    val scope = rememberCoroutineScope()
    var mem by remember { mutableStateOf<MemoryOverview?>(null) }
    var newFact by remember { mutableStateOf("") }
    var contact by remember { mutableStateOf<Pair<String, String>?>(null) }
    var editing by remember { mutableStateOf<Fact?>(null) }
    suspend fun load() { val c = state.client ?: return; try { mem = state.io { c.memory() } } catch (e: Exception) { state.error = e.message } }
    LaunchedEffect(contact) { if (contact == null) load() }
    contact?.let { (id, name) -> ContactMemoryScreen(state, id, name) { contact = null }; return }
    Page("Memory", state, onBack) {
        mem?.stats?.let { st -> Text("${st.optInt("facts")} facts · ${st.optInt("contacts")} people · ${st.optInt("summaries")} summaries · ${st.optInt("promises")} open promises", style = MaterialTheme.typography.bodySmall) }
        SectionTitle("About you")
        mem?.owner?.forEach { f -> Text("• " + f.text, Modifier.fillMaxWidth().clickable { editing = f }.padding(vertical = 4.dp)) }
        Row(verticalAlignment = Alignment.CenterVertically) {
            OutlinedTextField(newFact, { newFact = it }, placeholder = { Text("Add a fact about you") }, modifier = Modifier.weight(1f))
            TextButton(onClick = { val t = newFact; newFact = ""; state.run(after = { scope.launch { load() } }) { it.addFact("owner", null, t) } }, enabled = newFact.isNotBlank()) { Text("Add") }
        }
        Text("The bot uses these when it replies. Tap to edit or delete. It never stores passwords or codes.", style = MaterialTheme.typography.bodySmall)
        SectionTitle("People")
        if (mem?.contacts.isNullOrEmpty()) Text("Nothing yet. The bot learns as chats happen.", style = MaterialTheme.typography.bodySmall)
        mem?.contacts?.forEach { c ->
            MenuRow(c.name.ifEmpty { c.chatID } + " · " + c.network + " · " + c.factCount + " facts") { contact = c.chatID to c.name }
        }
    }
    editing?.let { f -> FactDialog(state, f, onDone = { editing = null; scope.launch { load() } }) }
}

@Composable
fun FactDialog(state: AppState, f: Fact, onDone: () -> Unit) {
    var text by remember(f.id) { mutableStateOf(f.text) }
    var done by remember(f.id) { mutableStateOf(f.done) }
    AlertDialog(onDismissRequest = onDone, title = { Text(if (f.kind == "promise") "Promise" else "Fact") }, text = {
        Column {
            OutlinedTextField(text, { text = it }, minLines = 2)
            if (f.kind == "promise") ToggleRow("Done", done) { done = it }
            TextButton(onClick = { state.run(after = onDone) { it.deleteFact(f.id) } }) { Text("Delete", color = Color(0xFFDC2626)) }
        }
    }, confirmButton = { TextButton(onClick = { state.run(after = onDone) { it.updateFact(f.id, text, done) } }) { Text("Save") } },
        dismissButton = { TextButton(onClick = onDone) { Text("Cancel") } })
}

@Composable
fun ContactMemoryScreen(state: AppState, chatID: String, title: String, onBack: () -> Unit) {
    val scope = rememberCoroutineScope()
    var detail by remember { mutableStateOf<ContactDetail?>(null) }
    var about by remember { mutableStateOf("") }
    var newFact by remember { mutableStateOf("") }
    var editing by remember { mutableStateOf<Fact?>(null) }
    var confirm by remember { mutableStateOf(false) }
    suspend fun load() {
        val c = state.client ?: return
        try { detail = state.io { c.contact(chatID) }; about = detail?.contact?.about ?: "" } catch (e: Exception) { state.error = e.message }
    }
    LaunchedEffect(chatID) { load() }
    Page(title.ifEmpty { "Memory" }, state, onBack) {
        SectionTitle("About them")
        OutlinedTextField(about, { about = it }, placeholder = { Text("e.g. My cousin in Lagos, likes football") }, modifier = Modifier.fillMaxWidth())
        TextButton(onClick = { state.run { it.setAbout(chatID, about) } }) { Text("Save") }
        SectionTitle("Facts & promises")
        detail?.facts?.forEach { f -> Text((if (f.kind == "promise") (if (f.done) "✅ " else "⭕ ") else "• ") + f.text, Modifier.fillMaxWidth().clickable { editing = f }.padding(vertical = 4.dp)) }
        Row(verticalAlignment = Alignment.CenterVertically) {
            OutlinedTextField(newFact, { newFact = it }, placeholder = { Text("Add a fact") }, modifier = Modifier.weight(1f))
            TextButton(onClick = { val t = newFact; newFact = ""; state.run(after = { scope.launch { load() } }) { it.addFact("contact", chatID, t) } }, enabled = newFact.isNotBlank()) { Text("Add") }
        }
        SectionTitle("Summaries")
        detail?.summaries?.forEach { s -> Text(s.text + "  (" + Format.timeAgo(s.createdAt) + ")", style = MaterialTheme.typography.bodySmall) }
        TextButton(onClick = { state.run(after = { scope.launch { load() } }) { it.summarize(chatID) } }) { Text("Summarize now") }
        detail?.recent?.takeIf { it.isNotEmpty() }?.let { recent ->
            SectionTitle("Recent messages the bot saw")
            recent.takeLast(15).forEach { t -> Text((if (t.fromMe) "You: " else "Them: ") + t.text, style = MaterialTheme.typography.bodySmall) }
        }
        TextButton(onClick = { confirm = true }) { Text("Forget everything about this chat", color = Color(0xFFDC2626)) }
    }
    editing?.let { f -> FactDialog(state, f, onDone = { editing = null; scope.launch { load() } }) }
    if (confirm) AlertDialog(onDismissRequest = { confirm = false }, title = { Text("Delete all memory for this chat?") },
        confirmButton = { TextButton(onClick = { confirm = false; state.run(after = { scope.launch { load() } }) { it.forgetContact(chatID) } }) { Text("Forget") } },
        dismissButton = { TextButton(onClick = { confirm = false }) { Text("Cancel") } })
}

@Composable
fun BackupPage(state: AppState, onBack: () -> Unit) {
    val scope = rememberCoroutineScope()
    var st by remember { mutableStateOf<JSONObject?>(null) }
    var repo by remember { mutableStateOf("") }
    var token by remember { mutableStateOf("") }
    var hours by remember { mutableIntStateOf(12) }
    var on by remember { mutableStateOf(false) }
    var confirm by remember { mutableStateOf(false) }
    fun apply(b: JSONObject) { st = b; repo = b.optString("repo"); hours = b.optInt("intervalHours", 12); on = b.optBoolean("enabled") }
    fun call(block: (com.bobbymedia.socialbot.core.ApiClient) -> JSONObject) {
        val c = state.client ?: return
        scope.launch { try { apply(state.io { block(c) }); state.error = null } catch (e: Exception) { state.error = e.message } }
    }
    LaunchedEffect(Unit) { call { it.backup() } }
    Page("Cloud backup", state, onBack) {
        st?.let { b ->
            StatRow("Last backup", Format.timeAgo(b.optDouble("lastBackupAt", 0.0)))
            b.optString("lastError").takeIf { it.isNotEmpty() }?.let { Text(it, color = Color(0xFFDC2626), style = MaterialTheme.typography.bodySmall) }
        }
        SectionTitle("Private GitHub repo (free)")
        ToggleRow("Back up memory automatically", on) { on = it }
        OutlinedTextField(repo, { repo = it }, label = { Text("yourname/socialbot-memory") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(token, { token = it }, label = { Text(if (st?.optBoolean("hasToken") == true) "Token saved (paste to replace)" else "GitHub token") },
            singleLine = true, visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth())
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Every $hours h", Modifier.weight(1f))
            TextButton(onClick = { if (hours > 1) hours-- }) { Text("−") }
            TextButton(onClick = { if (hours < 168) hours++ }) { Text("+") }
        }
        Text("Make a PRIVATE repo, then a fine-grained token with Contents: read & write for that repo only. Backups are encrypted with your access key before they leave the server.", style = MaterialTheme.typography.bodySmall)
        SaveButton {
            val p = JSONObject().put("repo", repo).put("intervalHours", hours).put("enabled", on)
            if (token.isNotBlank()) p.put("token", token.trim())
            token = ""
            call { it.configureBackup(p) }
        }
        OutlinedButton(onClick = { call { it.runBackup() } }) { Text("Back up now") }
        TextButton(onClick = { confirm = true }) { Text("Restore from backup", color = Color(0xFFDC2626)) }
    }
    if (confirm) AlertDialog(onDismissRequest = { confirm = false }, title = { Text("Replace the server's memory with the last backup?") },
        confirmButton = { TextButton(onClick = { confirm = false; state.run(after = { call { it.backup() } }) { it.restoreBackup() } }) { Text("Restore") } },
        dismissButton = { TextButton(onClick = { confirm = false }) { Text("Cancel") } })
}
