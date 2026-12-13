@file:OptIn(ExperimentalMaterial3Api::class)

package com.bobbymedia.socialbot

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.bobbymedia.socialbot.core.BotMode
import com.bobbymedia.socialbot.core.Chat
import org.json.JSONObject

@Composable
fun ChatsScreen(state: AppState) {
    var search by remember { mutableStateOf("") }
    var filter by remember { mutableStateOf("all") }
    var open by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(state.client) { if (state.chats.isEmpty()) state.loadChats(false) }
    val defaultMode = state.settings.pStr("defaultMode", d = "approve")
    open?.let { id ->
        val chat = state.chats.firstOrNull { it.chatID == id }
        if (chat != null) { ChatDetail(state, chat) { open = null }; return }
    }
    val shown = state.chats.filter { c ->
        val m = BotMode.of(c.allowed, c.mode, defaultMode)
        val pass = when (filter) { "on" -> m != BotMode.OFF; "vip" -> c.tag == "vip"; "blocked" -> c.tag == "blocked"; else -> true }
        pass && (search.isBlank() || c.title.contains(search, true) || c.network.contains(search, true))
    }
    LazyColumn(Modifier.fillMaxSize().padding(horizontal = 12.dp)) {
        item {
            ErrorBanner(state)
            Row {
                Text("Chats", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f).padding(vertical = 8.dp))
                TextButton(onClick = { state.loadChats(true) }) { Text("Refresh") }
            }
            OutlinedTextField(search, { search = it }, placeholder = { Text("Search") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            Choice(listOf("all" to "All", "on" to "On", "vip" to "VIP", "blocked" to "Blocked"), filter) { filter = it }
            if (state.chats.isEmpty()) Text("No chats yet. Sign in to Beeper and link an account in Accounts, then tap Refresh.", style = MaterialTheme.typography.bodySmall)
        }
        items(shown, key = { it.chatID }) { c ->
            Card(Modifier.fillMaxWidth().padding(vertical = 4.dp).clickable { open = c.chatID }) {
                Column(Modifier.padding(12.dp)) {
                    Row {
                        Text(c.title + (if (c.tag == "vip") " ⭐" else if (c.tag == "blocked") " ⛔" else ""), fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                        Text(c.network, style = MaterialTheme.typography.labelSmall)
                    }
                    ModeSwitch(state, c, defaultMode)
                }
            }
        }
    }
}

@Composable
fun ModeSwitch(state: AppState, c: Chat, defaultMode: String) {
    val m = BotMode.of(c.allowed, c.mode, defaultMode)
    Choice(BotMode.values().map { it.name to it.label }, m.name) { v ->
        state.updateChat(c.chatID, JSONObject().put("mode", BotMode.valueOf(v).patchValue))
    }
}

@Composable
fun ChatDetail(state: AppState, chat: Chat, onBack: () -> Unit) {
    BackHandler(onBack = onBack)
    var instructions by remember(chat.chatID) { mutableStateOf(chat.instructions) }
    var tag by remember(chat.chatID) { mutableStateOf(chat.tag.ifEmpty { "normal" }) }
    var showMemory by remember { mutableStateOf(false) }
    if (showMemory) { ContactMemoryScreen(state, chat.chatID, chat.title) { showMemory = false }; return }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        TextButton(onClick = onBack) { Text("‹ Chats") }
        Text(chat.title, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        Text(chat.network, style = MaterialTheme.typography.bodySmall)
        SectionTitle("Bot in this chat")
        ModeSwitch(state, chat, state.settings.pStr("defaultMode", d = "approve"))
        Text("Ask first: the bot drafts, you approve in Inbox. Auto: it replies by itself (money, emergencies and other sensitive messages still come to you).", style = MaterialTheme.typography.bodySmall)
        SectionTitle("Who is this")
        Choice(listOf("normal" to "Normal", "vip" to "⭐ VIP", "blocked" to "Blocked"), tag) { tag = it }
        Text(when (tag) { "vip" -> "VIP: always ask you first and send you a push."; "blocked" -> "Blocked: the bot never answers this chat."; else -> "Normal rules apply." }, style = MaterialTheme.typography.bodySmall)
        SectionTitle("Special instructions")
        OutlinedTextField(instructions, { instructions = it }, placeholder = { Text("e.g. This is my cousin, reply in Pidgin and keep it short") }, minLines = 2, modifier = Modifier.fillMaxWidth())
        Button(onClick = { state.updateChat(chat.chatID, JSONObject().put("instructions", instructions).put("tag", tag)) }, modifier = Modifier.padding(top = 8.dp)) { Text("Save") }
        TextButton(onClick = { showMemory = true }) { Text("What the bot remembers ›") }
    }
}
