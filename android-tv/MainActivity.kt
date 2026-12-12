package com.kkmovies.tv

import android.os.Bundle
import android.os.SystemClock
import android.view.MotionEvent
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import androidx.activity.OnBackPressedCallback
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {

    private var kkmWebViewClient: KKMoviesWebViewClient? = null
    private var webViewConfigured: Boolean = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val webView = bridge?.webView
                if (webView != null && webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })
    }

    override fun onStart() {
        super.onStart()
        val webView = bridge?.webView ?: return
        if (!webViewConfigured) {
            webViewConfigured = true
            val client = KKMoviesWebViewClient(this)
            kkmWebViewClient = client
            webView.settings.mediaPlaybackRequiresUserGesture = false
            webView.settings.setSupportMultipleWindows(true)
            webView.settings.javaScriptCanOpenWindowsAutomatically = false
            if (!webView.settings.userAgentString.contains("Android TV", ignoreCase = true)) {
                webView.settings.userAgentString = "${webView.settings.userAgentString} Android TV"
            }
            webView.addJavascriptInterface(KKMoviesTVBridge(), "KKMoviesTV")
            webView.webViewClient = client
            webView.webChromeClient = KKMoviesWebChromeClient()
        }
    }

    inner class KKMoviesTVBridge {
        @JavascriptInterface
        fun setPlayerActive(active: Boolean, title: String?, isLive: Boolean) {
            kkmWebViewClient?.setPlayerState(active, title.orEmpty(), isLive)
        }

        @JavascriptInterface
        fun openNativePlayer(url: String?, title: String?, isLive: Boolean, referer: String?) {
            val streamUrl = url?.trim().orEmpty()
            if (streamUrl.isBlank()) return
            if (!streamUrl.startsWith("https://") && !streamUrl.startsWith("http://")) return

            runOnUiThread {
                if (ExoPlayerActivity.isRunning()) return@runOnUiThread
                val userAgent = bridge?.webView?.settings?.userAgentString
                val cookie = try {
                    CookieManager.getInstance().getCookie(streamUrl)
                } catch (_: Exception) {
                    null
                }
                val intent = ExoPlayerActivity.createIntent(
                    context = this@MainActivity,
                    streamUrl = streamUrl,
                    title = title.orEmpty().ifBlank { "KKMovies" },
                    isLive = isLive,
                    userAgent = userAgent,
                    referer = referer?.takeIf { it.isNotBlank() },
                    cookie = cookie
                )
                startActivity(intent)
            }
        }

        @JavascriptInterface
        fun tapCenter() {
            runOnUiThread {
                val webView = bridge?.webView ?: return@runOnUiThread
                val cx = webView.width / 2f
                val cy = webView.height / 2f
                if (cx <= 0f || cy <= 0f) return@runOnUiThread

                val downTime = SystemClock.uptimeMillis()
                val downEvent = MotionEvent.obtain(downTime, downTime, MotionEvent.ACTION_DOWN, cx, cy, 0)
                val upEvent = MotionEvent.obtain(downTime, downTime + 60L, MotionEvent.ACTION_UP, cx, cy, 0)
                try {
                    webView.dispatchTouchEvent(downEvent)
                    webView.dispatchTouchEvent(upEvent)
                } finally {
                    downEvent.recycle()
                    upEvent.recycle()
                }
            }
        }
    }
}
