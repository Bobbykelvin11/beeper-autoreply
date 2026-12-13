@file:OptIn(ExperimentalMaterial3Api::class)

package com.bobbymedia.socialbot

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.bobbymedia.socialbot.core.Format
import kotlinx.coroutines.launch

val Brand = Color(0xFF6366F1)

class MainActivity : ComponentActivity() {
    private val state: AppState by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        state.load(this)
        setContent {
            MaterialTheme(colorScheme = lightColorScheme(primary = Brand, secondary = Color(0xFFA855F7))) {
                Surface(Modifier.fillMaxSize()) {
                    if (state.client == null) ConnectScreen(state) else MainTabs(state)
                }
            }
        }
    }
}

@Composable
fun ErrorBanner(state: AppState) {
    val e = state.error ?: return
    Row(
        Modifier.fillMaxWidth().padding(8.dp).background(Color(0xFFDC2626), MaterialTheme.shapes.medium).padding(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Filled.Warning, null, tint = Color.White)
        Spacer(Modifier.width(8.dp))
        Text(e, color = Color.White, style = MaterialTheme.typography.bodySmall, modifier = Modifier.weight(1f))
        IconButton(onClick = { state.error = null }) { Icon(Icons.Filled.Close, null, tint = Color.White) }
    }
}

/** First screen: paste the server address and access key. */
@Composable
fun ConnectScreen(state: AppState) {
    val ctx = LocalContext.current
    val uri = LocalUriHandler.current
    val scope = rememberCoroutineScope()
    var server by remember { mutableStateOf(state.serverText) }
    var key by remember { mutableStateOf("") }
    var show by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    Column(Modifier.fillMaxSize().systemBarsPadding().imePadding().verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("SocialBot", style = MaterialTheme.typography.displaySmall, fontWeight = FontWeight.Bold, color = Brand)
        Text("Your personal bot for WhatsApp, Messenger, Instagram, Telegram and more. Connect it to your server to start.", style = MaterialTheme.typography.bodyMedium)
        OutlinedTextField(server, { server = it }, label = { Text("Server address") }, placeholder = { Text("socialbot-xxxx.onrender.com") },
            singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri), modifier = Modifier.fillMaxWidth())
        OutlinedTextField(key, { key = it }, label = { Text("Access key") }, singleLine = true,
            visualTransformation = if (show) VisualTransformation.None else PasswordVisualTransformation(),
            trailingIcon = { TextButton(onClick = { show = !show }) { Text(if (show) "Hide" else "Show") } },
            modifier = Modifier.fillMaxWidth())
        Text("Server: your Render address (https://….onrender.com) or your VM's IP. Access key: the CONTROL_SECRET you set when you created the server.", style = MaterialTheme.typography.bodySmall)
        err?.let { Text(it, color = Color(0xFFDC2626), style = MaterialTheme.typography.bodySmall) }
        Button(onClick = {
            busy = true; err = null
            scope.launch {
                try { state.connect(ctx, server, key) } catch (e: Exception) { err = e.message }
                busy = false
            }
        }, enabled = !busy && server.isNotBlank() && key.isNotBlank(), modifier = Modifier.fillMaxWidth()) {
            if (busy) CircularProgressIndicator(Modifier.size(18.dp), color = Color.White, strokeWidth = 2.dp) else Text("Connect")
        }
        HorizontalDivider()
        Text("No server yet? Follow setup/README-render-phone.md in the GitHub repo: free Render server, no card, all from your phone.", style = MaterialTheme.typography.bodySmall)
        TextButton(onClick = { uri.openUri("https://github.com/Bobbykelvin11/beeper-autoreply/blob/main/setup/README-render-phone.md") }) { Text("Open the setup guide") }
    }
}

@Composable
fun MainTabs(state: AppState) {
    var tab by rememberSaveable { mutableIntStateOf(0) }
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val obs = LifecycleEventObserver { _, ev ->
            if (ev == Lifecycle.Event.ON_RESUME) state.startPolling()
            if (ev == Lifecycle.Event.ON_PAUSE) state.stopPolling()
        }
        owner.lifecycle.addObserver(obs)
        onDispose { owner.lifecycle.removeObserver(obs) }
    }
    val tabs = listOf("Home" to Icons.Filled.Home, "Inbox" to Icons.Filled.Email, "Chats" to Icons.Filled.List, "Accounts" to Icons.Filled.Person, "More" to Icons.Filled.Settings)
    Scaffold(bottomBar = {
        NavigationBar {
            tabs.forEachIndexed { i, (label, icon) ->
                NavigationBarItem(selected = tab == i, onClick = { tab = i }, label = { Text(label) }, icon = {
                    val n = state.drafts.size + state.handoffs.size
                    if (i == 1 && n > 0) BadgedBox(badge = { Badge { Text("$n") } }) { Icon(icon, label) } else Icon(icon, label)
                })
            }
        }
    }) { pad ->
        Box(Modifier.padding(pad).statusBarsPadding()) {
            when (tab) {
                0 -> HomeScreen(state)
                1 -> InboxScreen(state)
                2 -> ChatsScreen(state)
                3 -> AccountsScreen(state)
                else -> MoreScreen(state)
            }
        }
    }
}

@Composable
fun SectionTitle(text: String) {
    Text(text.uppercase(), style = MaterialTheme.typography.labelMedium, color = Brand, modifier = Modifier.padding(top = 14.dp, bottom = 4.dp))
}

@Composable
fun StatRow(label: String, value: String) {
    Row(Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
        Text(label, Modifier.weight(1f))
        Text(value, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
fun Choice(options: List<Pair<String, String>>, selected: String, onSelect: (String) -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        options.forEach { (value, label) ->
            FilterChip(selected = selected == value, onClick = { onSelect(value) }, label = { Text(label) })
        }
    }
}

@Composable
fun HomeScreen(state: AppState) {
    val o = state.overview
    val s = state.settings
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        ErrorBanner(state)
        Text("SocialBot", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
            Column(Modifier.weight(1f)) {
                Text("Bot is " + if (s.pBool("enabled")) "ON" else "OFF", style = MaterialTheme.typography.titleMedium)
                Text(if (s.pStr("defaultMode") == "auto") "Replies by itself in Auto chats" else "Asks you first by default", style = MaterialTheme.typography.bodySmall)
            }
            Switch(checked = s.pBool("enabled"), onCheckedChange = { v -> state.patchSettings(patchOf("enabled", value = v)) { state.refreshAsync() } })
        }
        if (o.pBool("status", "signedIn").not() && o.has("status")) Text("Beeper is not signed in yet — open Accounts.", color = Color(0xFFEA580C))
        if (o.has("status") && !o.pBool("status", "provider", "hasKey")) Text("No AI key yet — add a free Groq key in More › AI.", color = Color(0xFFEA580C))
        SectionTitle("Status")
        Choice(listOf("off" to "Available", "away" to "Away", "busy" to "Busy"), s.pStr("away", "status", d = "off")) { v ->
            state.run(after = { state.refreshAsync() }) { it.setAway(v) }
        }
        SectionTitle("Today")
        StatRow("Waiting for you", "${o.optInt("pendingDrafts")}")
        StatRow("Needs a human", "${o.optInt("openHandoffs")}")
        StatRow("Chats on", "${o.optInt("chatsOn")} (${o.optInt("chatsAuto")} auto)")
        StatRow("Keyword rules", "${o.optInt("rules")}")
        o.optJSONObject("memory")?.let { StatRow("Memory", "${it.optInt("facts")} facts · ${it.optInt("contacts")} people") }
        o.optJSONObject("backup")?.takeIf { it.optBoolean("enabled") }?.let { StatRow("Cloud backup", Format.timeAgo(it.optDouble("lastBackupAt", 0.0))) }
        o.optJSONObject("lastDigest")?.let {
            SectionTitle("Latest digest · " + Format.timeAgo(it.optDouble("createdAt", 0.0)))
            Text(it.optString("text"), style = MaterialTheme.typography.bodySmall)
        }
        SectionTitle("Server")
        Text("v" + o.pStr("status", "version", d = "?") + " · " + state.serverText, style = MaterialTheme.typography.bodySmall)
        TextButton(onClick = { state.refreshAsync() }) { Text("Refresh") }
    }
}

@Composable
fun InboxScreen(state: AppState) {
    var editing by remember { mutableStateOf<com.bobbymedia.socialbot.core.Draft?>(null) }
    LazyColumn(Modifier.fillMaxSize().padding(horizontal = 12.dp)) {
        item { ErrorBanner(state); Text("Inbox", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold, modifier = Modifier.padding(vertical = 8.dp)) }
        if (state.drafts.isEmpty() && state.handoffs.isEmpty()) item { Text("All clear. Drafts the bot wants to send and messages that need you show here.", modifier = Modifier.padding(vertical = 24.dp)) }
        if (state.handoffs.isNotEmpty()) item { SectionTitle("Needs you (${state.handoffs.size})") }
        items(state.handoffs, key = { "h" + it.id }) { h ->
            Card(Modifier.fillMaxWidth().padding(vertical = 4.dp), colors = CardDefaults.cardColors(containerColor = Color(0xFFFEF2F2))) {
                Column(Modifier.padding(12.dp)) {
                    Text(h.category.uppercase() + " · " + h.chatTitle, fontWeight = FontWeight.Bold)
                    Text(h.text)
                    if (h.reason.isNotEmpty()) Text(h.reason, style = MaterialTheme.typography.bodySmall)
                    Text(h.network + " · " + Format.timeAgo(h.createdAt), style = MaterialTheme.typography.labelSmall)
                    TextButton(onClick = { state.run(after = { state.refreshAsync() }) { it.resolveHandoff(h.id) } }) { Text("Done") }
                }
            }
        }
        if (state.drafts.isNotEmpty()) item { SectionTitle("Approve replies (${state.drafts.size})") }
        items(state.drafts, key = { "d" + it.id }) { d ->
            Card(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(d.chatTitle + " · " + d.network, fontWeight = FontWeight.Bold)
                    Text("“" + d.incomingText + "”", style = MaterialTheme.typography.bodySmall)
                    Text(d.text, modifier = Modifier.fillMaxWidth().background(Brand.copy(alpha = 0.1f), MaterialTheme.shapes.small).padding(8.dp))
                    d.handoff?.let { Text("Sensitive: " + it, color = Color(0xFFDC2626), style = MaterialTheme.typography.bodySmall) }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = { state.run(after = { state.refreshAsync() }) { it.sendDraft(d.id, null) } }) { Text("Send") }
                        OutlinedButton(onClick = { editing = d }) { Text("Edit") }
                        Spacer(Modifier.weight(1f))
                        IconButton(onClick = { state.run(after = { state.refreshAsync() }) { it.rejectDraft(d.id) } }) { Icon(Icons.Filled.Delete, "Reject") }
                    }
                }
            }
        }
    }
    editing?.let { d ->
        var text by remember(d.id) { mutableStateOf(d.text) }
        AlertDialog(onDismissRequest = { editing = null }, title = { Text(d.chatTitle) }, text = {
            Column { Text(d.incomingText, style = MaterialTheme.typography.bodySmall); OutlinedTextField(text, { text = it }, minLines = 3) }
        }, confirmButton = {
            TextButton(onClick = { val t = text; editing = null; state.run(after = { state.refreshAsync() }) { it.sendDraft(d.id, t) } }, enabled = text.isNotBlank()) { Text("Send") }
        }, dismissButton = { TextButton(onClick = { editing = null }) { Text("Cancel") } })
    }
}
