package com.kkmovies.tv

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.os.SystemClock
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import java.io.ByteArrayInputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Native Android TV / Mobile WebView ad & popup blocker + Web Video Caster-grade Media3 stream detector.
 *
 * Detection pipeline (runs across ALL frames, including cross-origin iframes):
 * 1. Blocks ad-network & tracker domains immediately via `KKMoviesAdShield`.
 * 2. Fast-path: instantly captures explicit HLS (.m3u8) and DASH (.mpd) manifests.
 * 3. Async sniffer (background thread pool, never blocks WebView): probes extensionless / .txt / .php /
 *    .mp4 / .mkv / .webm stream candidates using `Range: bytes=0-1023` with the WebView's Referer/Origin/
 *    User-Agent/Cookie:
 *    - Recognizes HLS even without .m3u8 extension (Content-Type `mpegurl` or body starting with `#EXTM3U`).
 *    - Recognizes DASH manifests (`dash+xml` or `<MPD`).
 *    - Recognizes real movie MP4/WebM/MKV ONLY when total size >= 8 MB (blocks 5s bet pre-roll ads).
 */
object KKMoviesAdShield {
    private val ALLOWED_MAIN_FRAME_HOSTS = setOf(
        "kkmoviesonline.vercel.app",
        "warezcdn.sbs",
        "localhost",
        "127.0.0.1"
    )

    private val PROTECTED_RESOURCE_HOSTS = setOf(
        "kkmoviesonline.vercel.app",
        "warezcdn.sbs",
        "image.tmdb.org",
        "localhost",
        "127.0.0.1"
    )

    private val MEDIA_EXTENSIONS = listOf(
        ".m3u8",
        ".mpd",
        ".ts",
        ".mp4",
        ".vtt"
    )

    private val BLOCKED_HOST_PATTERNS = listOf(
        "popads.net",
        "popcash.net",
        "propellerads.com",
        "propellerclick.com",
        "exoclick.com",
        "exosrv.com",
        "adsterra.com",
        "highperformanceformat.com",
        "topcreativeformat.com",
        "profitablegate.com",
        "profitabledisplaynetwork.com",
        "hilltopads.net",
        "clickadu.com",
        "acscdn.com",
        "monetag.com",
        "alwingulla.com",
        "juicyads.com",
        "trafficjunky.net",
        "trafficstars.com",
        "doubleclick.net",
        "googlesyndication.com",
        "googleadservices.com",
        "googletagmanager.com",
        "google-analytics.com",
        "histats.com",
        "amung.us",
        "mc.yandex.ru",
        "tsyndicate.com",
        "realsrv.com",
        "onclickalgo.com",
        "onclickmax.com",
        "onclkds.com",
        "pushame.com",
        "notifpush.com",
        "betteradsystem.com",
        "a-ads.com",
        "admaven.com",
        "adskeeper.com",
        "mgid.com",
        "taboola.com",
        "outbrain.com",
        "revcontent.com",
        "adnxs.com",
        "criteo.com",
        "pubmatic.com",
        "rubiconproject.com",
        "openx.net",
        "smartadserver.com",
        "richpush.co",
        "evadav.com",
        "galaksion.com",
        "zeropark.com",
        "popunder.net",
        "adcash.com",
        "bidvertiser.com",
        "undertone.com",
        "adroll.com"
    )

    private fun hostMatches(host: String?, candidates: Collection<String>): Boolean {
        if (host.isNullOrBlank()) return false
        val lower = host.lowercase()
        return candidates.any { pattern ->
            lower == pattern || lower.endsWith(".$pattern")
        }
    }

    fun isAllowedMainFrameHost(host: String?): Boolean =
        hostMatches(host, ALLOWED_MAIN_FRAME_HOSTS)

    fun isProtectedResource(uri: Uri): Boolean {
        if (hostMatches(uri.host, PROTECTED_RESOURCE_HOSTS)) return true
        val path = uri.path?.lowercase().orEmpty()
        return MEDIA_EXTENSIONS.any { ext -> path.endsWith(ext) }
    }

    fun isAdHost(host: String?): Boolean =
        hostMatches(host, BLOCKED_HOST_PATTERNS)

    fun emptyBlockedResponse(): WebResourceResponse =
        WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))
}

class KKMoviesWebViewClient(
    private val context: Context,
    private val onLaunchPlayer: (Intent) -> Unit
) : WebViewClient() {

    companion object {
        private const val CAPTURE_COOLDOWN_MS = 4_000L
        private const val MIN_MP4_SIZE_BYTES = 8L * 1024L * 1024L // 8 MB — filters out 5-15s bet pre-roll ads
        private const val MIME_HLS = "application/x-mpegURL"
        private const val MIME_DASH = "application/dash+xml"
        private const val MIME_MP4 = "video/mp4"

        private val AD_VIDEO_EXCLUSION_PATTERN = Regex(
            "(?:vast|vpaid|preroll|midroll|postroll|ad_|/ads/|adserver|adservice|commercial|promo|trailer|preview|intro|doubleclick|googlesyndication|ima3|pixel|tracking|banner|sprite|thumbnail)",
            RegexOption.IGNORE_CASE
        )

        private val STATIC_ASSET_EXTENSIONS = listOf(
            ".js", ".mjs", ".css", ".png", ".jpg", ".jpeg", ".webp", ".avif",
            ".gif", ".svg", ".ico", ".woff", ".woff2", ".ttf", ".otf",
            ".json", ".vtt", ".srt", ".ts", ".m4s", ".aac", ".mp3", ".map", ".wasm"
        )

        private val IGNORED_SNIFF_HOSTS = listOf(
            "kkmoviesonline.vercel.app",
            "image.tmdb.org",
            "api.themoviedb.org",
            "fonts.googleapis.com",
            "fonts.gstatic.com",
            "cdnjs.cloudflare.com",
            "cdn.jsdelivr.net",
            "unpkg.com",
            "localhost",
            "127.0.0.1"
        )
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val probeExecutor = Executors.newFixedThreadPool(3)
    private val captureLock = Any()

    @Volatile var playerActive: Boolean = false
    @Volatile var currentTitle: String = "KKMovies"
    @Volatile var currentIsLive: Boolean = false

    private val failedUrls = mutableSetOf<String>()
    private val blockedSessionHosts = mutableSetOf<String>()
    private val probedUrls = mutableSetOf<String>()
    private var lastCapturedUrl: String = ""
    private var lastCapturedAtMs: Long = 0L

    fun setPlayerState(active: Boolean, title: String, isLive: Boolean) {
        playerActive = active
        currentTitle = title.ifBlank { "KKMovies" }
        currentIsLive = isLive
        if (!active) {
            clearFailedUrls()
        }
    }

    fun blockHostAndUrl(url: String?, alsoBlockHost: Boolean = false) {
        val clean = url?.trim().orEmpty()
        if (clean.isBlank()) return
        val host = try {
            Uri.parse(clean).host?.lowercase()
        } catch (_: Exception) {
            null
        }
        synchronized(captureLock) {
            failedUrls.add(clean)
            if (alsoBlockHost && !host.isNullOrBlank() && !KKMoviesAdShield.isAllowedMainFrameHost(host)) {
                blockedSessionHosts.add(host)
            }
            if (lastCapturedUrl == clean) {
                lastCapturedUrl = ""
                lastCapturedAtMs = 0L
            }
        }
    }

    fun markUrlFailed(url: String?) {
        blockHostAndUrl(url, alsoBlockHost = false)
    }

    fun clearFailedUrls() {
        synchronized(captureLock) {
            failedUrls.clear()
            blockedSessionHosts.clear()
            probedUrls.clear()
            lastCapturedUrl = ""
            lastCapturedAtMs = 0L
        }
    }

    private fun isIgnoredSniffHost(host: String): Boolean =
        IGNORED_SNIFF_HOSTS.any { h -> host == h || host.endsWith(".$h") }

    private fun headerIgnoreCase(headers: Map<String, String>?, name: String): String? {
        if (headers.isNullOrEmpty()) return null
        return headers.entries.firstOrNull { it.key.equals(name, ignoreCase = true) }?.value
    }

    /** Fast-path classification for explicit manifest URLs (.m3u8 / .mpd). */
    private fun fastClassifyManifest(uri: Uri): String? {
        val path = uri.path?.lowercase().orEmpty()
        val full = uri.toString().lowercase()
        if (path.endsWith(".m3u8") || full.contains(".m3u8")) return MIME_HLS
        if (path.endsWith(".mpd") || full.contains(".mpd")) return MIME_DASH
        return null
    }

    /** Determines whether a URL is worth probing asynchronously for hidden HLS/DASH/MP4 streams. */
    private fun isProbeCandidate(uri: Uri, method: String?): Boolean {
        if (method != null && !method.equals("GET", ignoreCase = true)) return false
        val host = uri.host?.lowercase() ?: return false
        if (isIgnoredSniffHost(host)) return false
        val path = uri.path?.lowercase().orEmpty()
        // Never probe root HTML embed pages on warezcdn.sbs (/filme/, /serie/, /canal/, /evento/)
        if ((host == "warezcdn.sbs" || host.endsWith(".warezcdn.sbs")) &&
            (path.startsWith("/filme/") || path.startsWith("/serie/") || path.startsWith("/canal/") || path.startsWith("/evento/") || path == "/" || path.isEmpty())
        ) {
            return false
        }
        if (STATIC_ASSET_EXTENSIONS.any { ext -> path.endsWith(ext) }) return false
        if (path.endsWith(".html") || path.endsWith(".htm")) return false

        // Explicit video/playlist extensions OR extensionless / .txt / .php stream endpoints
        val lastSeg = path.substringAfterLast('/')
        val hasExtension = lastSeg.contains('.')
        if (!hasExtension) return path.length > 1
        return path.endsWith(".mp4") ||
            path.endsWith(".mkv") ||
            path.endsWith(".webm") ||
            path.endsWith(".m3u") ||
            path.endsWith(".txt") ||
            path.endsWith(".php") ||
            path.endsWith(".bin") ||
            path.endsWith(".dat") ||
            path.endsWith(".key") == false && (path.contains("master") || path.contains("playlist") || path.contains("manifest") || path.contains("hls") || path.contains("stream") || path.contains("video"))
    }

    private fun launchDetectedStream(
        urlStr: String,
        mimeType: String,
        userAgent: String?,
        referer: String?,
        origin: String?,
        cookie: String?
    ) {
        val host = try {
            Uri.parse(urlStr).host?.lowercase().orEmpty()
        } catch (_: Exception) {
            ""
        }
        val now = SystemClock.elapsedRealtime()
        synchronized(captureLock) {
            if (!playerActive || ExoPlayerActivity.isRunning()) return
            if (failedUrls.contains(urlStr) || blockedSessionHosts.contains(host)) return
            if (urlStr == lastCapturedUrl && (now - lastCapturedAtMs) < CAPTURE_COOLDOWN_MS) return
            lastCapturedUrl = urlStr
            lastCapturedAtMs = now
        }

        val title = currentTitle
        val isLive = currentIsLive

        mainHandler.post {
            if (!playerActive || ExoPlayerActivity.isRunning()) return@post
            val intent = ExoPlayerActivity.createIntent(
                context = context,
                streamUrl = urlStr,
                title = title,
                isLive = isLive,
                mimeType = mimeType,
                userAgent = userAgent,
                referer = referer,
                origin = origin,
                cookie = cookie
            )
            onLaunchPlayer(intent)
        }
    }

    private fun probeStreamAsync(
        urlStr: String,
        userAgent: String?,
        referer: String?,
        origin: String?,
        cookie: String?
    ) {
        synchronized(captureLock) {
            if (probedUrls.size > 120) probedUrls.clear()
            if (!probedUrls.add(urlStr)) return
        }

        probeExecutor.execute {
            if (!playerActive || ExoPlayerActivity.isRunning()) return@execute
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    instanceFollowRedirects = true
                    connectTimeout = 4_000
                    readTimeout = 4_000
                    setRequestProperty("Range", "bytes=0-1023")
                    if (!userAgent.isNullOrBlank()) setRequestProperty("User-Agent", userAgent)
                    if (!referer.isNullOrBlank()) setRequestProperty("Referer", referer)
                    if (!origin.isNullOrBlank()) setRequestProperty("Origin", origin)
                    if (!cookie.isNullOrBlank()) setRequestProperty("Cookie", cookie)
                }

                val code = conn.responseCode
                if (code !in 200..299 && code != 206) return@execute

                val contentType = conn.contentType?.lowercase().orEmpty()
                val contentRange = conn.getHeaderField("Content-Range").orEmpty()
                val contentLength = conn.contentLengthLong

                // Parse total resource size from Content-Range ("bytes 0-1023/123456789") or Content-Length
                val totalBytes: Long = run {
                    val slashIdx = contentRange.lastIndexOf('/')
                    if (slashIdx > 0) {
                        contentRange.substring(slashIdx + 1).trim().toLongOrNull() ?: contentLength
                    } else {
                        contentLength
                    }
                }

                // 1. Check Content-Type for HLS / DASH
                if (contentType.contains("mpegurl") || contentType.contains("m3u8")) {
                    launchDetectedStream(urlStr, MIME_HLS, userAgent, referer, origin, cookie)
                    return@execute
                }
                if (contentType.contains("dash+xml")) {
                    launchDetectedStream(urlStr, MIME_DASH, userAgent, referer, origin, cookie)
                    return@execute
                }

                // 2. Check Content-Type for direct video (MP4/WebM/MKV) with 8 MB minimum size guard
                if (contentType.startsWith("video/") && !contentType.contains("mp2t")) {
                    if (totalBytes >= MIN_MP4_SIZE_BYTES || (currentIsLive && totalBytes <= 0L)) {
                        val mime = contentType.substringBefore(';').trim().ifBlank { MIME_MP4 }
                        launchDetectedStream(urlStr, mime, userAgent, referer, origin, cookie)
                    }
                    return@execute
                }

                // 3. Magic-bytes body inspection (catches disguised HLS `.txt` / extensionless manifests!)
                if (contentType.isBlank() || contentType.contains("text") || contentType.contains("octet-stream") || contentType.contains("xml")) {
                    val buf = ByteArray(512)
                    val read = conn.inputStream?.use { it.read(buf) } ?: 0
                    if (read > 6) {
                        val head = String(buf, 0, read, Charsets.UTF_8).trimStart()
                        if (head.startsWith("#EXTM3U")) {
                            launchDetectedStream(urlStr, MIME_HLS, userAgent, referer, origin, cookie)
                            return@execute
                        }
                        if (head.contains("<MPD", ignoreCase = true)) {
                            launchDetectedStream(urlStr, MIME_DASH, userAgent, referer, origin, cookie)
                            return@execute
                        }
                    }
                }
            } catch (_: Exception) {
                // Ignore probe failures silently
            } finally {
                conn?.disconnect()
            }
        }
    }

    private fun inspectRequestForVideo(request: WebResourceRequest) {
        if (!playerActive || ExoPlayerActivity.isRunning()) return
        val uri = request.url ?: return
        val scheme = uri.scheme?.lowercase() ?: return
        if (scheme != "https" && scheme != "http") return
        val host = uri.host?.lowercase() ?: return
        if (KKMoviesAdShield.isAdHost(host)) return

        val urlStr = uri.toString()
        if (AD_VIDEO_EXCLUSION_PATTERN.containsMatchIn(urlStr)) return

        synchronized(captureLock) {
            if (failedUrls.contains(urlStr) || blockedSessionHosts.contains(host)) return
        }

        val headers = request.requestHeaders
        val referer = headerIgnoreCase(headers, "Referer")
        val origin = headerIgnoreCase(headers, "Origin")
        val userAgent = headerIgnoreCase(headers, "User-Agent")
        val cookie = try {
            CookieManager.getInstance().getCookie(urlStr)
        } catch (_: Exception) {
            null
        }

        // Fast-path: explicit .m3u8 or .mpd
        val fastMime = fastClassifyManifest(uri)
        if (fastMime != null) {
            launchDetectedStream(urlStr, fastMime, userAgent, referer, origin, cookie)
            return
        }

        // Web Video Caster-style background sniffer for disguised HLS (.txt/extensionless), DASH, or large MP4s (>= 8MB)
        if (isProbeCandidate(uri, request.method)) {
            probeStreamAsync(urlStr, userAgent, referer, origin, cookie)
        }
    }

    override fun shouldInterceptRequest(
        view: WebView?,
        request: WebResourceRequest?
    ): WebResourceResponse? {
        val url: Uri = request?.url ?: return super.shouldInterceptRequest(view, request)
        if (!KKMoviesAdShield.isProtectedResource(url) && KKMoviesAdShield.isAdHost(url.host)) {
            return KKMoviesAdShield.emptyBlockedResponse()
        }
        if (playerActive) {
            inspectRequestForVideo(request)
        }
        return super.shouldInterceptRequest(view, request)
    }

    override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
        val url: Uri = request?.url ?: return false
        // Strict allowlist for main-frame navigations: blocks 100% of popunder redirects
        if (request.isForMainFrame) {
            return !KKMoviesAdShield.isAllowedMainFrameHost(url.host)
        }
        // Subframes: block known ad-network hosts
        if (KKMoviesAdShield.isAdHost(url.host)) {
            return true
        }
        return false
    }
}

class KKMoviesWebChromeClient : WebChromeClient() {
    override fun onCreateWindow(
        view: WebView?,
        isDialog: Boolean,
        isUserGesture: Boolean,
        resultMsg: Message?
    ): Boolean {
        // Silently block all popup/popunder windows triggered by window.open or target="_blank"
        return false
    }
}
