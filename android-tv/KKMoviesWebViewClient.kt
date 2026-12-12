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
 * Native Android TV / Fire TV / Google TV WebView ad & popup blocker + Media3 ExoPlayer stream interceptor.
 *
 * - Never injects or requires an iframe `sandbox` attribute.
 * - Enforces a strict main-frame allowlist in `shouldOverrideUrlLoading` (blocks 100% of popunders).
 * - Blocks ad-network & tracker domains at the network layer via `shouldInterceptRequest`.
 * - Excludes video ad streams (VAST/VPAID/preroll/midroll/etc.) on BOTH .m3u8 and .mp4.
 * - Prioritizes HLS (.m3u8) immediately and delays .mp4 launch by 2500ms (auto-cancelled if .m3u8 arrives).
 * - Tracks failed URLs per session so broken streams never reopen in a loop.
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
        private const val MP4_DELAY_MS = 2_500L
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
    private var lastCapturedUrl: String = ""
    private var lastCapturedAtMs: Long = 0L
    private var pendingMp4Runnable: Runnable? = null

    fun setPlayerState(active: Boolean, title: String, isLive: Boolean) {
        playerActive = active
        currentTitle = title.ifBlank { "KKMovies" }
        currentIsLive = isLive
        if (!active) {
            clearFailedUrls()
        }
    }

    fun markUrlFailed(url: String?) {
        val clean = url?.trim().orEmpty()
        if (clean.isBlank()) return
        synchronized(captureLock) {
            failedUrls.add(clean)
            if (lastCapturedUrl == clean) {
                lastCapturedUrl = ""
                lastCapturedAtMs = 0L
            }
        }
    }

    fun clearFailedUrls() {
        synchronized(captureLock) {
            failedUrls.clear()
            lastCapturedUrl = ""
            lastCapturedAtMs = 0L
            cancelPendingMp4Locked()
        }
    }

    private fun cancelPendingMp4Locked() {
        pendingMp4Runnable?.let { mainHandler.removeCallbacks(it) }
        pendingMp4Runnable = null
    }

    private fun classifyStream(uri: Uri): String? {
        val scheme = uri.scheme?.lowercase() ?: return null
        if (scheme != "https" && scheme != "http") return null
        if (KKMoviesAdShield.isAdHost(uri.host)) return null

        val fullUrl = uri.toString()
        if (AD_VIDEO_EXCLUSION_PATTERN.containsMatchIn(fullUrl)) return null

        val path = uri.path?.lowercase().orEmpty()
        if (path.endsWith(".ts") || path.endsWith(".m4s") || path.endsWith(".vtt")) return null

        val isHls = path.endsWith(".m3u8") || path.contains(".m3u8")
        if (isHls) return "hls"

        val isMp4 = path.endsWith(".mp4")
        if (isMp4) return "mp4"

        return null
    }

    private fun headerIgnoreCase(headers: Map<String, String>?, name: String): String? {
        if (headers.isNullOrEmpty()) return null
        return headers.entries.firstOrNull { it.key.equals(name, ignoreCase = true) }?.value
    }

    private fun tryLaunchNativePlayer(request: WebResourceRequest) {
        if (!playerActive || ExoPlayerActivity.isRunning()) return
        val uri = request.url ?: return
        val streamType = classifyStream(uri) ?: return

        val urlStr = uri.toString()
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

        if (streamType == "hls") {
            val now = SystemClock.elapsedRealtime()
            synchronized(captureLock) {
                if (ExoPlayerActivity.isRunning() || failedUrls.contains(urlStr)) return
                if (urlStr == lastCapturedUrl && (now - lastCapturedAtMs) < CAPTURE_COOLDOWN_MS) return
                // Valid HLS takes priority: cancel any delayed MP4 preroll candidate
                cancelPendingMp4Locked()
                lastCapturedUrl = urlStr
                lastCapturedAtMs = now
            }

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
        } else {
            // MP4 fallback: wait 2500ms so HLS (.m3u8) can supersede potential MP4 pre-roll ads
            synchronized(captureLock) {
                if (ExoPlayerActivity.isRunning() || failedUrls.contains(urlStr)) return
                if (urlStr == lastCapturedUrl && (SystemClock.elapsedRealtime() - lastCapturedAtMs) < CAPTURE_COOLDOWN_MS) return
                cancelPendingMp4Locked()
                val delayed = Runnable {
                    synchronized(captureLock) {
                        pendingMp4Runnable = null
                        if (!playerActive || ExoPlayerActivity.isRunning() || failedUrls.contains(urlStr)) return@Runnable
                        lastCapturedUrl = urlStr
                        lastCapturedAtMs = SystemClock.elapsedRealtime()
                    }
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
                pendingMp4Runnable = delayed
                mainHandler.postDelayed(delayed, MP4_DELAY_MS)
            }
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
