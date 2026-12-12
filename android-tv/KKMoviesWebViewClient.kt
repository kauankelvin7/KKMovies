package com.kkmovies.tv

import android.net.Uri
import android.os.Message
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import java.io.ByteArrayInputStream

/**
 * Native Android TV / Fire TV / Google TV WebView ad & popup blocker.
 *
 * Why this works without breaking the video player:
 * - Never injects or requires an iframe `sandbox` attribute.
 * - Enforces a strict main-frame allowlist in `shouldOverrideUrlLoading` (blocks 100% of popunders).
 * - Blocks ad-network & tracker domains at the network layer via `shouldInterceptRequest`,
 *   while strictly protecting app/provider/TMDB hosts and media segments (.m3u8, .ts, .mp4, .vtt).
 * - Blocks all `window.open` / `_blank` popups at the WebView layer via `onCreateWindow`.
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

class KKMoviesWebViewClient : WebViewClient() {
    override fun shouldInterceptRequest(
        view: WebView?,
        request: WebResourceRequest?
    ): WebResourceResponse? {
        val url: Uri = request?.url ?: return super.shouldInterceptRequest(view, request)
        if (KKMoviesAdShield.isProtectedResource(url)) {
            return super.shouldInterceptRequest(view, request)
        }
        if (KKMoviesAdShield.isAdHost(url.host)) {
            return KKMoviesAdShield.emptyBlockedResponse()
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
