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

/**
 * Native Android TV / Fire TV / Google TV WebView ad & popup blocker + Media3 ExoPlayer HLS interceptor.
 *
 * - Never injects or requires an iframe `sandbox` attribute.
 * - Enforces a strict main-frame allowlist in `shouldOverrideUrlLoading` (blocks 100% of popunders).
 * - Blocks ad-network & tracker domains at the network layer via `shouldInterceptRequest`.
 * - Automatically captures ONLY HLS manifests (.m3u8), never .mp4 (eliminating 5s pre-roll bet ads).
 * - Tracks failed/rejected URLs and ad hosts per session via `blockHostAndUrl(...)`.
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
        private val AD_VIDEO_EXCLUSION_PATTERN = Regex(
            "(?:vast|vpaid|preroll|midroll|postroll|ad_|/ads/|adserver|adservice|commercial|promo|trailer|preview|intro|doubleclick|googlesyndication|ima3|pixel|tracking|banner|sprite|thumbnail)",
            RegexOption.IGNORE_CASE
        )
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val captureLock = Any()

    @Volatile var playerActive: Boolean = false
    @Volatile var currentTitle: String = "KKMovies"
    @Volatile var currentIsLive: Boolean = false

    private val failedUrls = mutableSetOf<String>()
    private val blockedSessionHosts = mutableSetOf<String>()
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
            lastCapturedUrl = ""
            lastCapturedAtMs = 0L
        }
    }

    /** Captures ONLY valid HLS manifests (.m3u8) — never .mp4 (avoids 5s pre-roll ads). */
    private fun isCapturableHls(uri: Uri): Boolean {
        val scheme = uri.scheme?.lowercase() ?: return false
        if (scheme != "https" && scheme != "http") return false
        val host = uri.host?.lowercase() ?: return false
        if (KKMoviesAdShield.isAdHost(host)) return false

        val fullUrl = uri.toString()
        if (AD_VIDEO_EXCLUSION_PATTERN.containsMatchIn(fullUrl)) return false

        val path = uri.path?.lowercase().orEmpty()
        if (path.endsWith(".ts") || path.endsWith(".m4s") || path.endsWith(".vtt") || path.endsWith(".mp4")) {
            return false
        }
        return path.endsWith(".m3u8") || path.contains(".m3u8")
    }

    private fun headerIgnoreCase(headers: Map<String, String>?, name: String): String? {
        if (headers.isNullOrEmpty()) return null
        return headers.entries.firstOrNull { it.key.equals(name, ignoreCase = true) }?.value
    }

    private fun tryLaunchNativePlayer(request: WebResourceRequest) {
        if (!playerActive || ExoPlayerActivity.isRunning()) return
        val uri = request.url ?: return
        if (!isCapturableHls(uri)) return

        val urlStr = uri.toString()
        val host = uri.host?.lowercase().orEmpty()
        val now = SystemClock.elapsedRealtime()
        synchronized(captureLock) {
            if (ExoPlayerActivity.isRunning()) return
            if (failedUrls.contains(urlStr) || blockedSessionHosts.contains(host)) return
            if (urlStr == lastCapturedUrl && (now - lastCapturedAtMs) < CAPTURE_COOLDOWN_MS) return
            lastCapturedUrl = urlStr
            lastCapturedAtMs = now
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
        val title = currentTitle
        val isLive = currentIsLive

        mainHandler.post {
            if (!playerActive || ExoPlayerActivity.isRunning()) return@post
            val intent = ExoPlayerActivity.createIntent(
                context = context,
                streamUrl = urlStr,
                title = title,
                isLive = isLive,
                userAgent = userAgent,
                referer = referer,
                origin = origin,
                cookie = cookie
            )
            onLaunchPlayer(intent)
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
            tryLaunchNativePlayer(request)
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
