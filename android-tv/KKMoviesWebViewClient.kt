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
 * Why this works without breaking WarezCDN:
 * - Never injects or requires an iframe `sandbox` attribute (so `__Y.detectSandbox` passes cleanly).
 * - Blocks ad-network & popunder domains at the network layer via `shouldInterceptRequest`.
 * - Blocks all `window.open` / `_blank` popups at the WebView layer via `onCreateWindow`.
 */
object KKMoviesAdShield {
    private val BLOCKED_HOST_PATTERNS = listOf(
        "popads.net",
        "popcash.net",
        "propellerads.com",
        "exoclick.com",
        "adsterra.com",
        "highperformanceformat.com",
        "topcreativeformat.com",
        "profitablegate.com",
        "hilltopads.net",
        "clickadu.com",
        "acscdn.com",
        "monetag.com",
        "alwingulla.com",
        "juicyads.com",
        "trafficjunky.net",
        "doubleclick.net",
        "googlesyndication.com",
        "googleadservices.com",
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
        "betteradsystem.com"
    )

    fun isAdHost(host: String?): Boolean {
        if (host.isNullOrBlank()) return false
        val lower = host.lowercase()
        return BLOCKED_HOST_PATTERNS.any { pattern ->
            lower == pattern || lower.endsWith(".$pattern")
        }
    }

    fun emptyBlockedResponse(): WebResourceResponse =
        WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))
}

class KKMoviesWebViewClient : WebViewClient() {
    override fun shouldInterceptRequest(
        view: WebView?,
        request: WebResourceRequest?
    ): WebResourceResponse? {
        val url: Uri = request?.url ?: return super.shouldInterceptRequest(view, request)
        if (KKMoviesAdShield.isAdHost(url.host)) {
            return KKMoviesAdShield.emptyBlockedResponse()
        }
        return super.shouldInterceptRequest(view, request)
    }

    override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
        val url: Uri = request?.url ?: return false
        // Block top-level ad redirects while allowing app navigation and WarezCDN embed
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
