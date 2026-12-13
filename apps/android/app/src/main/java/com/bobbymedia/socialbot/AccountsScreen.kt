@file:OptIn(ExperimentalMaterial3Api::class)

package com.bobbymedia.socialbot

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Bitmap
import android.webkit.CookieManager
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import com.bobbymedia.socialbot.core.Account
import com.bobbymedia.socialbot.core.BeeperState
import com.bobbymedia.socialbot.core.Bridge
import com.bobbymedia.socialbot.core.CookieCollector
import com.bobbymedia.socialbot.core.LoginFlow
import com.bobbymedia.socialbot.core.LoginSession
import com.bobbymedia.socialbot.core.LoginStep
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

data class LoginTarget(val bridgeID: String, val title: String, val accountID: String? = null, val loginID: String? = null)

@Composable
fun AccountsScreen(state: AppState) {
    var beeper by remember { mutableStateOf<BeeperState?>(null) }
    var accounts by remember { mutableStateOf<List<Account>>(emptyList()) }
    var bridges by remember { mutableStateOf<List<Bridge>>(emptyList()) }
    var target by remember { mutableStateOf<LoginTarget?>(null) }
    var reloadTick by remember { mutableIntStateOf(0) }
    LaunchedEffect(reloadTick, target) {
        if (target != null) return@LaunchedEffect
        val c = state.client ?: return@LaunchedEffect
        try {
            val b = state.io { c.beeperState() }
            beeper = b
            if (b.state == "ready" || state.overview.pBool("status", "signedIn")) {
                accounts = try { state.io { c.accounts() } } catch (e: Exception) { emptyList() }
                bridges = state.io { c.bridges() }
            }
        } catch (e: Exception) { state.error = e.message }
    }
    target?.let { t -> LoginSessionScreen(state, t) { target = null }; return }
    val ready = beeper?.state == "ready" || state.overview.pBool("status", "signedIn")
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        ErrorBanner(state)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Accounts", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            TextButton(onClick = { reloadTick++ }) { Text("Refresh") }
        }
        SectionTitle("1 · Beeper account")
        BeeperSignIn(state, beeper) { reloadTick++ }
        if (ready) {
            SectionTitle("Linked accounts")
            if (accounts.isEmpty()) Text("Nothing linked yet. Pick a network below.", style = MaterialTheme.typography.bodySmall)
            accounts.forEach { a ->
                Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(a.network, fontWeight = FontWeight.Bold)
                        Text(a.name, style = MaterialTheme.typography.bodySmall)
                        if (a.status.isNotEmpty()) Text(a.status.replace('_', ' '), color = if (a.needsRelink) Color(0xFFDC2626) else Color(0xFF16A34A), style = MaterialTheme.typography.labelSmall)
                    }
                    a.bridgeID?.let { bid -> OutlinedButton(onClick = { target = LoginTarget(bid, a.network, a.accountID, a.loginID) }) { Text("Re-link") } }
                }
            }
            SectionTitle("2 · Link a network")
            val order = listOf("whatsapp", "messenger", "facebook", "instagram", "telegram", "signal")
            bridges.sortedBy { b -> order.indexOfFirst { (b.title + b.id).lowercase().contains(it) }.let { if (it < 0) 99 else it } }.forEach { b ->
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    TextButton(onClick = { target = LoginTarget(b.id, b.title) }, modifier = Modifier.weight(1f)) { Text(b.title, modifier = Modifier.fillMaxWidth()) }
                    if (b.activeAccounts > 0) Text("linked", color = Color(0xFF16A34A), style = MaterialTheme.typography.labelSmall)
                }
            }
            Text("Beeper's free plan allows one account per network. WhatsApp and Meta (Facebook/Instagram) don't allow unofficial apps — they can lock or ban an account. Keep replies human and auto-reply only to people you know.", style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 8.dp))
        }
    }
}

@Composable
fun BeeperSignIn(state: AppState, beeper: BeeperState?, reload: () -> Unit) {
    var email by remember { mutableStateOf("") }
    var reqID by remember { mutableStateOf<String?>(null) }
    var code by remember { mutableStateOf("") }
    var needsUser by remember { mutableStateOf(false) }
    var username by remember { mutableStateOf("") }
    var terms by remember { mutableStateOf(false) }
    var recovery by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    when (beeper?.state) {
        null -> Text("Checking Beeper…")
        "ready" -> Text("✅ Beeper linked" + (beeper?.userID?.let { " ($it)" } ?: ""), color = Color(0xFF16A34A))
        "needs-login" -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (reqID == null) {
                Text("Sign in with your Beeper account (free). We'll email you a code.", style = MaterialTheme.typography.bodySmall)
                OutlinedTextField(email, { email = it }, label = { Text("Email") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email), modifier = Modifier.fillMaxWidth())
                Button(onClick = {
                    val c = state.client ?: return@Button
                    scope.launch { try { reqID = state.io { c.beeperEmail(email.trim()) } } catch (e: Exception) { state.error = e.message } }
                }, enabled = email.contains("@")) { Text("Send code") }
            } else {
                OutlinedTextField(code, { code = it }, label = { Text("Code from the email") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
                if (needsUser) {
                    Text("That email has no Beeper account yet. Pick a username to create one.", style = MaterialTheme.typography.bodySmall)
                    OutlinedTextField(username, { username = it }, label = { Text("Username") }, singleLine = true)
                    Row(verticalAlignment = Alignment.CenterVertically) { Checkbox(terms, { terms = it }); Text("I accept the Beeper terms (beeper.com/terms)") }
                }
                Button(onClick = {
                    val c = state.client ?: return@Button
                    val r = reqID ?: return@Button
                    scope.launch {
                        try {
                            val ok = state.io { c.beeperCode(r, code.trim(), if (needsUser) username.trim() else null) }
                            if (ok) { reload(); state.refresh() } else needsUser = true
                        } catch (e: Exception) { state.error = e.message }
                    }
                }, enabled = code.isNotBlank() && (!needsUser || (username.isNotBlank() && terms))) { Text(if (needsUser) "Create account" else "Sign in") }
                TextButton(onClick = { reqID = null; code = ""; needsUser = false }) { Text("Start over") }
            }
        }
        else -> Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("Signed in. Now confirm this server from the Beeper app on your phone.", style = MaterialTheme.typography.bodySmall)
            val v = beeper?.verification
            if (v == null) {
                Button(onClick = { state.run(after = reload) { it.beeperVerify() } }) { Text("Start verification") }
            } else {
                val id = v.optString("id")
                val acts = v.optJSONArray("availableActions")?.let { a -> (0 until a.length()).map { a.optString(it) } }?.toSet() ?: emptySet()
                Text("Verification: " + v.optString("state"))
                val emojis = v.optJSONObject("sas")?.optString("emojis")?.takeIf { it.isNotEmpty() }
                emojis?.let { Text(it, fontSize = 30.sp); Text("Do these match the emoji in your Beeper app?", style = MaterialTheme.typography.bodySmall) }
                val act = { a: String -> state.run(after = { scope.launch { delay(800); reload() } }) { it.beeperVerifyAction(id, a) } }
                if ("accept" in acts) Button(onClick = { act("accept") }) { Text("Accept request") }
                if ("sas.start" in acts) Button(onClick = { act("sas.start") }) { Text("Compare emoji") }
                if ("sas.confirm" in acts) Button(onClick = { act("sas.confirm") }) { Text("They match") }
                if ("cancel" in acts) OutlinedButton(onClick = { act("cancel") }) { Text(if (emojis != null) "They don't match" else "Cancel") }
                v.optJSONObject("error")?.optString("reason")?.let { Text(it, color = Color(0xFFDC2626)) }
            }
            OutlinedTextField(recovery, { recovery = it }, label = { Text("Or paste your recovery code") }, visualTransformation = PasswordVisualTransformation(), singleLine = true)
            TextButton(onClick = { state.run(after = reload) { it.beeperRecovery(recovery.trim()) } }, enabled = recovery.isNotBlank()) { Text("Submit recovery code") }
            TextButton(onClick = reload) { Text("Refresh") }
        }
    }
}

fun qrBitmap(text: String, size: Int = 600): Bitmap {
    val m = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, size, size)
    val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    for (x in 0 until size) for (y in 0 until size) bmp.setPixel(x, y, if (m[x, y]) android.graphics.Color.BLACK else android.graphics.Color.WHITE)
    return bmp
}

@Composable
fun LoginSessionScreen(state: AppState, target: LoginTarget, onClose: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var flows by remember { mutableStateOf<List<LoginFlow>>(emptyList()) }
    var session by remember { mutableStateOf<LoginSession?>(null) }
    var values by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    var showWeb by remember { mutableStateOf(false) }

    fun close() {
        val c = state.client
        val s = session
        if (c != null && s != null && !s.finished) scope.launch { try { state.io { c.cancelLogin(target.bridgeID, s.id) } } catch (_: Exception) {} }
        onClose()
    }
    fun start(flowID: String) {
        val c = state.client ?: return
        busy = true
        scope.launch {
            try { session = state.io { c.startLogin(target.bridgeID, flowID, target.accountID, target.loginID) }; err = null } catch (e: Exception) { err = e.message }
            busy = false
        }
    }
    fun submit(step: LoginStep, type: String, fields: Map<String, String>?) {
        val c = state.client ?: return
        val s = session ?: return
        busy = true
        scope.launch {
            try { session = state.io { c.submitStep(target.bridgeID, s.id, step.stepID, type, fields) }; values = emptyMap(); err = null } catch (e: Exception) { err = e.message }
            busy = false
        }
    }
    BackHandler { if (showWeb) showWeb = false else close() }
    LaunchedEffect(Unit) {
        val c = state.client ?: return@LaunchedEffect
        busy = true
        try {
            flows = state.io { c.flows(target.bridgeID) }
            if (flows.size == 1) start(flows[0].id)
        } catch (e: Exception) { err = e.message }
        busy = false
    }
    // QR and pairing codes change while we wait, so keep asking the server.
    LaunchedEffect(session?.id) {
        while (true) {
            delay(2500)
            val c = state.client ?: break
            val s = session ?: break
            if (s.finished) break
            if (s.step == null || s.step.type == "display_and_wait") {
                try { session = state.io { c.loginState(target.bridgeID, s.id) } } catch (_: Exception) {}
            }
        }
    }

    val step = session?.step
    if (showWeb && step != null) {
        CookieLoginView(step, onCancel = { showWeb = false }) { fields -> showWeb = false; submit(step, "cookies", fields) }
        return
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        TextButton(onClick = { close() }) { Text(if (session?.status == "complete") "‹ Done" else "‹ Cancel") }
        Text((if (target.accountID == null) "Link " else "Re-link ") + target.title, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        err?.let { Text(it, color = Color(0xFFDC2626)) }
        val s = session
        if (s == null) {
            Text(loginTip(target.title), style = MaterialTheme.typography.bodySmall)
            if (busy && flows.isEmpty()) CircularProgressIndicator()
            flows.forEach { f ->
                OutlinedCard(onClick = { start(f.id) }, modifier = Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(12.dp)) {
                        Text(f.name, fontWeight = FontWeight.Bold)
                        f.description?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                    }
                }
            }
        } else if (s.status == "complete") {
            Text("✅ " + target.title + " is linked. The bot will see new messages in a minute.", color = Color(0xFF16A34A))
        } else if (s.status == "failed" || s.status == "cancelled") {
            Text(s.error ?: "Sign-in ${s.status}.", color = Color(0xFFDC2626))
            Button(onClick = { session = null; err = null }) { Text("Try again") }
        } else if (step != null) {
            step.instructions?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
            when (step.type) {
                "user_input" -> {
                    step.fields.forEach { f ->
                        OutlinedTextField(values[f.id] ?: f.initialValue ?: "", { v -> values = values + (f.id to v) }, label = { Text(f.label ?: f.id) }, singleLine = true,
                            visualTransformation = if (f.type == "password") PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
                            keyboardOptions = KeyboardOptions(keyboardType = when (f.type) { "phone_number" -> KeyboardType.Phone; "email" -> KeyboardType.Email; "password" -> KeyboardType.Password; else -> KeyboardType.Text }),
                            modifier = Modifier.fillMaxWidth())
                    }
                    Button(onClick = { submit(step, "user_input", step.fields.associate { it.id to (values[it.id] ?: it.initialValue ?: "") }) }, enabled = !busy) { Text("Continue") }
                }
                "cookies" -> {
                    Text("A web page opens. Sign in there like normal; SocialBot picks up the sign-in automatically.", style = MaterialTheme.typography.bodySmall)
                    Button(onClick = { showWeb = true }) { Text("Open sign-in page") }
                }
                "display_and_wait" -> {
                    val data = step.displayData
                    if (step.displayType == "qr" && data != null) {
                        val bmp = remember(data) { qrBitmap(data) }
                        Image(bmp.asImageBitmap(), "Login QR", filterQuality = FilterQuality.None, modifier = Modifier.size(280.dp).align(Alignment.CenterHorizontally))
                        Text("Scan this from the app on your other phone (Settings › Linked devices › Link a device). It refreshes by itself.", style = MaterialTheme.typography.bodySmall)
                    } else if (data != null) {
                        Text(data, fontSize = 34.sp, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold)
                        TextButton(onClick = {
                            (ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText("code", data))
                        }) { Text("Copy code") }
                        Text("Type this code in the app on your other phone (WhatsApp › Linked devices › Link with phone number instead).", style = MaterialTheme.typography.bodySmall)
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) { CircularProgressIndicator(Modifier.size(18.dp)); Spacer(Modifier.width(8.dp)); Text("Waiting…") }
                }
                else -> Text("Working… (" + step.type + ")")
            }
        } else {
            CircularProgressIndicator()
        }
    }
}

fun loginTip(title: String): String {
    val n = title.lowercase()
    return when {
        "whatsapp" in n -> "WhatsApp: pick QR or pairing code. Show the QR on another phone and scan it with WhatsApp › Linked devices, or type the pairing code there. WhatsApp may ban accounts that use unofficial apps."
        "messenger" in n || "facebook" in n -> "Messenger: if the web sign-in doesn't finish, try the username/password (\"Messenger Lite\") method. Turn on 2FA with an authenticator app first. Meta may ask for a checkpoint or lock the account."
        "instagram" in n -> "Instagram: sign in on the page that opens. Meta may ask you to confirm it was you."
        else -> "Pick a method to continue."
    }
}

/** Opens the network's sign-in page and hands back the cookies the bridge asked for. */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun CookieLoginView(step: LoginStep, onCancel: () -> Unit, onDone: (Map<String, String>) -> Unit) {
    var missing by remember { mutableStateOf<List<String>>(emptyList()) }
    var webRef by remember { mutableStateOf<WebView?>(null) }
    var finished by remember { mutableStateOf(false) }
    fun collect(web: WebView, manual: Boolean) {
        if (finished) return
        val cm = CookieManager.getInstance()
        val jar = HashMap<String, String>()
        listOfNotNull(step.url, web.url).forEach { u -> jar.putAll(CookieCollector.parseCookieHeader(cm.getCookie(u))) }
        val keys = step.fields.filter { it.type == "local_storage" }.map { it.name ?: it.id }
        val js = "JSON.stringify(Object.fromEntries(" + org.json.JSONArray(keys).toString() + ".map(k => [k, localStorage.getItem(k) || ''])))"
        web.evaluateJavascript(js) { raw ->
            val ls = HashMap<String, String>()
            try {
                val inner = org.json.JSONTokener(raw).nextValue() as? String
                if (inner != null) { val o = JSONObject(inner); o.keys().forEach { k -> ls[k] = o.optString(k) } }
            } catch (_: Exception) {}
            val r = CookieCollector.collect(step.fields, jar, ls)
            if (r.missing.isEmpty()) { finished = true; onDone(r.values) } else if (manual) missing = r.missing
        }
    }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onCancel) { Text("Cancel") }
            Spacer(Modifier.weight(1f))
            Button(onClick = { webRef?.let { collect(it, true) } }) { Text("Done") }
        }
        if (missing.isNotEmpty()) Text("Not signed in yet (missing ${missing.joinToString()}). Finish signing in, then tap Done.", style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(8.dp))
        AndroidView(factory = { c ->
            CookieManager.getInstance().removeAllCookies(null)
            WebView(c).apply {
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                step.userAgent?.takeIf { it.isNotBlank() }?.let { settings.userAgentString = it }
                CookieManager.getInstance().setAcceptCookie(true)
                CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
                webViewClient = object : WebViewClient() {
                    override fun onPageFinished(view: WebView, url: String) {
                        if (CookieCollector.finalUrlMatches(url, step.expectedFinalURLRegex)) collect(view, false)
                    }
                }
                webRef = this
                step.url?.let { loadUrl(it) }
            }
        }, modifier = Modifier.fillMaxSize())
    }
}
