package com.bobbymedia.socialbot.core

import java.net.URI

class AddressException(message: String) : Exception(message)

object ServerAddress {
    /** "34.23.10.20" -> https://34-23-10-20.sslip.io ; "socialbot-ab12.onrender.com" -> https://socialbot-ab12.onrender.com */
    fun normalize(raw: String): String {
        var s = raw.trim()
        if (s.isEmpty()) throw AddressException("Paste your server address first.")
        s = s.trimEnd('/')
        for (suffix in listOf("/bot/api", "/bot", "/api/ping", "/api")) {
            if (s.lowercase().endsWith(suffix)) s = s.dropLast(suffix.length)
        }
        s = s.trimEnd('/')
        if (isIPv4(s)) s = "https://" + s.replace('.', '-') + ".sslip.io"
        val lower = s.lowercase()
        if (!lower.startsWith("http://") && !lower.startsWith("https://")) s = "https://$s"
        val uri = try { URI(s) } catch (e: Exception) { throw AddressException("That doesn't look like a server address.") }
        val host = uri.host ?: throw AddressException("That doesn't look like a server address.")
        if (!host.contains('.') && host != "localhost") throw AddressException("That doesn't look like a server address.")
        if (uri.scheme.equals("http", true) && !isLocal(host)) throw AddressException("Use an https:// address (http:// only works on your home Wi-Fi).")
        return s
    }

    fun isIPv4(s: String): Boolean {
        val p = s.split(".")
        return p.size == 4 && p.all { it.isNotEmpty() && it.length <= 3 && it.all(Char::isDigit) && it.toInt() <= 255 }
    }

    fun isLocal(host: String): Boolean {
        if (host == "localhost" || host.endsWith(".local")) return true
        if (!isIPv4(host)) return false
        val p = host.split(".").map { it.toInt() }
        return p[0] == 10 || p[0] == 127 || (p[0] == 192 && p[1] == 168) || (p[0] == 172 && p[1] in 16..31)
    }
}

/** The per-chat switch: Off / Ask first / Auto. */
enum class BotMode(val label: String, val patchValue: String) {
    OFF("Off", "off"), ASK("Ask first", "approve"), AUTO("Auto", "auto");

    companion object {
        fun of(allowed: Boolean, mode: String, defaultMode: String): BotMode = when {
            !allowed -> OFF
            mode == "auto" -> AUTO
            mode == "approve" -> ASK
            defaultMode == "auto" -> AUTO
            else -> ASK
        }
    }
}

object Keywords {
    fun parse(text: String): List<String> {
        val seen = HashSet<String>()
        val out = ArrayList<String>()
        for (part in text.split(',', '\n')) {
            val k = part.trim()
            if (k.isEmpty() || !seen.add(k.lowercase())) continue
            out.add(k)
        }
        return out
    }
    fun join(list: List<String>) = list.joinToString(", ")
}

object TimeCheck {
    fun valid(hhmm: String): Boolean {
        val p = hhmm.split(":")
        if (p.size != 2 || p[1].length != 2) return false
        val h = p[0].toIntOrNull() ?: return false
        val m = p[1].toIntOrNull() ?: return false
        return h in 0..23 && m in 0..59
    }
}

object CookieCollector {
    /** "a=1; b=2" (what Android's CookieManager returns) -> map */
    fun parseCookieHeader(header: String?): Map<String, String> {
        if (header.isNullOrBlank()) return emptyMap()
        val out = LinkedHashMap<String, String>()
        for (part in header.split(';')) {
            val i = part.indexOf('=')
            if (i <= 0) continue
            out[part.substring(0, i).trim()] = part.substring(i + 1).trim()
        }
        return out
    }

    data class Result(val values: Map<String, String>, val missing: List<String>)

    fun collect(fields: List<LoginField>, cookies: Map<String, String>, localStorage: Map<String, String> = emptyMap()): Result {
        val values = LinkedHashMap<String, String>()
        val missing = ArrayList<String>()
        for (f in fields) {
            val key = f.name ?: f.id
            val v = when (f.type) {
                "local_storage" -> localStorage[key]
                "header" -> null
                else -> cookies[key]
            }
            if (!v.isNullOrEmpty()) values[f.id] = v else if (!f.optional) missing.add(key)
        }
        return Result(values, missing)
    }

    fun finalUrlMatches(url: String, pattern: String?): Boolean {
        if (pattern.isNullOrEmpty()) return false
        return try { Regex(pattern).containsMatchIn(url) } catch (e: Exception) { false }
    }
}

object Format {
    fun timeAgo(ms: Double, nowMs: Long = System.currentTimeMillis()): String {
        if (ms <= 0) return "never"
        val s = ((nowMs - ms) / 1000).toLong()
        return when {
            s < 60 -> "${maxOf(0, s)}s ago"
            s < 3600 -> "${s / 60}m ago"
            s < 86400 -> "${s / 3600}h ago"
            else -> "${s / 86400}d ago"
        }
    }

    fun randomTopic(): String {
        val chars = "abcdefghijkmnpqrstuvwxyz23456789"
        return "socialbot_" + (1..16).map { chars.random() }.joinToString("")
    }
}
