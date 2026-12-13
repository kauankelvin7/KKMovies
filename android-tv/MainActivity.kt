package com.kkmovies.tv

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.os.SystemClock
import android.view.MotionEvent
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {

    private var kkmWebViewClient: KKMoviesWebViewClient? = null
    private var webViewConfigured: Boolean = false
    private lateinit var exoPlayerLauncher: ActivityResultLauncher<Intent>

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        exoPlayerLauncher = registerForActivityResult(
            ActivityResultContracts.StartActivityForResult()
        ) { result ->
            if (result.resultCode == Activity.RESULT_OK) {
                kkmWebViewClient?.setPlayerState(false, "", false)
                bridge?.webView?.evaluateJavascript(
                    "window.KKMoviesTV?.onNativePlayerClosed?.('user')",
                    null
                )
            } else if (result.resultCode == Activity.RESULT_CANCELED) {
                val failedUrl = result.data?.getStringExtra(ExoPlayerActivity.EXTRA_FAILED_URL)
                val rejectedAd = result.data?.getBooleanExtra(ExoPlayerActivity.EXTRA_REJECTED_AD, false) ?: false
                kkmWebViewClient?.blockHostAndUrl(failedUrl, rejectedAd)
            }
        }

        val backCallback = object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val webView = bridge?.webView
                if (webView == null) {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                    return
                }
                webView.evaluateJavascript(
                    "Boolean(document.querySelector('dialog[open], [aria-modal=\"true\"], .tv-rail.expanded'))"
                ) { raw ->
                    val hasOverlay = raw?.trim() == "true"
                    if (hasOverlay) {
                        webView.evaluateJavascript(
                            "(function(){ if (window.KKMoviesTV && typeof window.KKMoviesTV.onBackPressed === 'function') { window.KKMoviesTV.onBackPressed(); } else { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true, cancelable: true })); } })()",
                            null
                        )
                    } else if (webView.canGoBack()) {
                        webView.goBack()
                    } else {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                    }
                }
            }
        }
        onBackPressedDispatcher.addCallback(this, backCallback)
    }

    override fun onStart() {
        super.onStart()
        val webView = bridge?.webView ?: return
        if (!webViewConfigured) {
            webViewConfigured = true
            val client = KKMoviesWebViewClient(this) { intent ->
                exoPlayerLauncher.launch(intent)
            }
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
                exoPlayerLauncher.launch(intent)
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
