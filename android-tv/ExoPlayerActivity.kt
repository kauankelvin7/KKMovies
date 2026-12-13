package com.kkmovies.tv

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.annotation.OptIn
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.dash.DashMediaSource
import androidx.media3.exoplayer.hls.HlsMediaSource
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import java.util.concurrent.atomic.AtomicBoolean

@OptIn(UnstableApi::class)
class ExoPlayerActivity : AppCompatActivity() {

    companion object {
        const val EXTRA_STREAM_URL = "stream_url"
        const val EXTRA_TITLE = "title"
        const val EXTRA_IS_LIVE = "is_live"
        const val EXTRA_MIME_TYPE = "mime_type"
        const val EXTRA_USER_AGENT = "user_agent"
        const val EXTRA_REFERER = "referer"
        const val EXTRA_ORIGIN = "origin"
        const val EXTRA_COOKIE = "cookie"
        const val EXTRA_FAILED_URL = "failed_url"
        const val EXTRA_REJECTED_AD = "rejected_ad"
        private const val MIN_CONTENT_DURATION_MS = 45_000L

        private val running = AtomicBoolean(false)

        fun isRunning(): Boolean = running.get()

        fun createIntent(
            context: Context,
            streamUrl: String,
            title: String,
            isLive: Boolean,
            mimeType: String? = null,
            userAgent: String? = null,
            referer: String? = null,
            origin: String? = null,
            cookie: String? = null
        ): Intent = Intent(context, ExoPlayerActivity::class.java).apply {
            putExtra(EXTRA_STREAM_URL, streamUrl)
            putExtra(EXTRA_TITLE, title)
            putExtra(EXTRA_IS_LIVE, isLive)
            if (!mimeType.isNullOrBlank()) putExtra(EXTRA_MIME_TYPE, mimeType)
            if (!userAgent.isNullOrBlank()) putExtra(EXTRA_USER_AGENT, userAgent)
            if (!referer.isNullOrBlank()) putExtra(EXTRA_REFERER, referer)
            if (!origin.isNullOrBlank()) putExtra(EXTRA_ORIGIN, origin)
            if (!cookie.isNullOrBlank()) putExtra(EXTRA_COOKIE, cookie)
            addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
        }
    }

    private var player: ExoPlayer? = null
    private lateinit var playerView: PlayerView
    private lateinit var topOverlay: LinearLayout
    private lateinit var resizeBtn: TextView
    private var currentStreamUrl: String = ""
    private var isLive: Boolean = false
    private var zoomFill: Boolean = false
    private var fallbackTriggered: Boolean = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        running.set(true)

        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
        enableImmersiveFullscreen()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                exitByUser()
            }
        })

        currentStreamUrl = intent.getStringExtra(EXTRA_STREAM_URL).orEmpty().trim()
        val title = intent.getStringExtra(EXTRA_TITLE).orEmpty().ifBlank { "KKMovies" }
        isLive = intent.getBooleanExtra(EXTRA_IS_LIVE, false)
        val mimeType = intent.getStringExtra(EXTRA_MIME_TYPE).orEmpty()
        val userAgent = intent.getStringExtra(EXTRA_USER_AGENT).orEmpty()
        val referer = intent.getStringExtra(EXTRA_REFERER).orEmpty()
        val origin = intent.getStringExtra(EXTRA_ORIGIN).orEmpty()
        val cookie = intent.getStringExtra(EXTRA_COOKIE).orEmpty()

        if (currentStreamUrl.isBlank()) {
            setResult(Activity.RESULT_CANCELED)
            finish()
            return
        }

        val root = FrameLayout(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.BLACK)
        }

        playerView = PlayerView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.BLACK)
            resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
            useController = true
            controllerAutoShow = true
            controllerShowTimeoutMs = 4000
            keepScreenOn = true
        }
        root.addView(playerView)

        topOverlay = buildTopOverlay(title, isLive)
        root.addView(topOverlay)

        playerView.setControllerVisibilityListener(
            PlayerView.ControllerVisibilityListener { visibility ->
                topOverlay.visibility = visibility
            }
        )

        setContentView(root)
        initializePlayer(currentStreamUrl, mimeType, userAgent, referer, origin, cookie)
    }

    private fun enableImmersiveFullscreen() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, window.decorView).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
    }

    private fun toggleResizeMode() {
        zoomFill = !zoomFill
        playerView.resizeMode = if (zoomFill) {
            AspectRatioFrameLayout.RESIZE_MODE_ZOOM
        } else {
            AspectRatioFrameLayout.RESIZE_MODE_FIT
        }
        if (::resizeBtn.isInitialized) {
            resizeBtn.text = if (zoomFill) "Ajustar" else "Preencher"
        }
        playerView.showController()
    }

    private fun buildTopOverlay(title: String, live: Boolean): LinearLayout {
        val density = resources.displayMetrics.density
        val padH = (20 * density).toInt()
        val padTop = (16 * density).toInt()
        val padBottom = (24 * density).toInt()

        val gradient = GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            intArrayOf(Color.argb(200, 6, 7, 12), Color.TRANSPARENT)
        )

        val pillBg = {
            GradientDrawable().apply {
                setColor(Color.argb(180, 20, 22, 30))
                setStroke((1 * density).toInt(), Color.argb(60, 255, 255, 255))
                cornerRadius = 999 * density
            }
        }

        return LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = gradient
            setPadding(padH, padTop, padH, padBottom)
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.TOP
            )

            // Touch & D-Pad Back button
            val backBtn = TextView(this@ExoPlayerActivity).apply {
                text = "← Voltar"
                setTextColor(Color.parseColor("#F5F5F7"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
                background = pillBg()
                setPadding((14 * density).toInt(), (7 * density).toInt(), (14 * density).toInt(), (7 * density).toInt())
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { marginEnd = (12 * density).toInt() }
                setOnClickListener { exitByUser() }
            }
            addView(backBtn)

            if (live) {
                val badgeBg = GradientDrawable().apply {
                    setColor(Color.argb(195, 12, 13, 18))
                    setStroke((1 * density).toInt(), Color.argb(120, 239, 68, 68))
                    cornerRadius = 999 * density
                }
                val liveBadge = TextView(this@ExoPlayerActivity).apply {
                    text = "● AO VIVO"
                    setTextColor(Color.parseColor("#F5F5F7"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                    typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
                    background = badgeBg
                    setPadding((12 * density).toInt(), (5 * density).toInt(), (12 * density).toInt(), (5 * density).toInt())
                    layoutParams = LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.WRAP_CONTENT,
                        LinearLayout.LayoutParams.WRAP_CONTENT
                    ).apply { marginEnd = (12 * density).toInt() }
                }
                addView(liveBadge)
            }

            val titleView = TextView(this@ExoPlayerActivity).apply {
                text = title
                setTextColor(Color.parseColor("#F5F5F7"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 17f)
                typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.END
                layoutParams = LinearLayout.LayoutParams(
                    0,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    1f
                )
            }
            addView(titleView)

            resizeBtn = TextView(this@ExoPlayerActivity).apply {
                text = "Preencher"
                setTextColor(Color.parseColor("#F5F5F7"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
                background = pillBg()
                setPadding((14 * density).toInt(), (7 * density).toInt(), (14 * density).toInt(), (7 * density).toInt())
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { marginStart = (12 * density).toInt() }
                setOnClickListener { toggleResizeMode() }
            }
            addView(resizeBtn)
        }
    }

    private fun initializePlayer(
        streamUrl: String,
        mimeType: String,
        userAgent: String,
        referer: String,
        origin: String,
        cookie: String
    ) {
        val headers = mutableMapOf<String, String>()
        if (referer.isNotBlank()) headers["Referer"] = referer
        if (origin.isNotBlank()) headers["Origin"] = origin
        if (cookie.isNotBlank()) headers["Cookie"] = cookie

        val httpFactory = DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(15_000)
            .setReadTimeoutMs(20_000)

        if (userAgent.isNotBlank()) {
            httpFactory.setUserAgent(userAgent)
        }
        if (headers.isNotEmpty()) {
            httpFactory.setDefaultRequestProperties(headers)
        }

        val mediaSourceFactory = DefaultMediaSourceFactory(httpFactory)
        val exo = ExoPlayer.Builder(this)
            .setMediaSourceFactory(mediaSourceFactory)
            .build()

        exo.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                if (playbackState == Player.STATE_READY && !isLive && !fallbackTriggered) {
                    val durationMs = exo.duration
                    if (durationMs in 1..MIN_CONTENT_DURATION_MS) {
                        // Short pre-roll ad (< 45s): reject silently without interrupting web player
                        fallbackTriggered = true
                        releasePlayer()
                        val data = Intent().apply {
                            putExtra(EXTRA_FAILED_URL, currentStreamUrl)
                            putExtra(EXTRA_REJECTED_AD, true)
                        }
                        setResult(Activity.RESULT_CANCELED, data)
                        finish()
                    }
                }
            }

            override fun onPlayerError(error: PlaybackException) {
                if (fallbackTriggered) return
                fallbackTriggered = true
                releasePlayer()
                Toast.makeText(this@ExoPlayerActivity, "Alternando player…", Toast.LENGTH_SHORT).show()
                val data = Intent().apply {
                    putExtra(EXTRA_FAILED_URL, currentStreamUrl)
                }
                setResult(Activity.RESULT_CANCELED, data)
                finish()
            }
        })

        player = exo
        playerView.player = exo

        val lowerUrl = streamUrl.lowercase()
        val lowerMime = mimeType.lowercase()
        val isHls = lowerMime.contains("mpegurl") || lowerMime.contains("m3u8") || lowerUrl.contains(".m3u8")
        val isDash = lowerMime.contains("dash") || lowerUrl.contains(".mpd")

        val itemBuilder = MediaItem.Builder().setUri(Uri.parse(streamUrl))
        if (isHls) {
            itemBuilder.setMimeType(MimeTypes.APPLICATION_M3U8)
        } else if (isDash) {
            itemBuilder.setMimeType(MimeTypes.APPLICATION_MPD)
        } else if (mimeType.isNotBlank()) {
            itemBuilder.setMimeType(mimeType)
        }
        val mediaItem = itemBuilder.build()

        when {
            isHls -> exo.setMediaSource(HlsMediaSource.Factory(httpFactory).createMediaSource(mediaItem))
            isDash -> exo.setMediaSource(DashMediaSource.Factory(httpFactory).createMediaSource(mediaItem))
            else -> exo.setMediaItem(mediaItem)
        }

        exo.playWhenReady = true
        exo.prepare()
    }

    private fun exitByUser() {
        releasePlayer()
        setResult(Activity.RESULT_OK)
        finish()
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.action == KeyEvent.ACTION_DOWN) {
            val exo = player
            when (event.keyCode) {
                KeyEvent.KEYCODE_BACK,
                KeyEvent.KEYCODE_ESCAPE -> {
                    exitByUser()
                    return true
                }
                KeyEvent.KEYCODE_DPAD_UP -> {
                    toggleResizeMode()
                    return true
                }
                KeyEvent.KEYCODE_DPAD_CENTER,
                KeyEvent.KEYCODE_ENTER,
                KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> {
                    if (exo != null) {
                        if (exo.isPlaying) exo.pause() else exo.play()
                        playerView.showController()
                        return true
                    }
                }
                KeyEvent.KEYCODE_DPAD_LEFT -> {
                    if (exo != null && !isLive) {
                        exo.seekTo((exo.currentPosition - 10_000L).coerceAtLeast(0L))
                        playerView.showController()
                        return true
                    }
                }
                KeyEvent.KEYCODE_DPAD_RIGHT -> {
                    if (exo != null && !isLive) {
                        val maxPos = if (exo.duration > 0) exo.duration else Long.MAX_VALUE
                        exo.seekTo((exo.currentPosition + 10_000L).coerceAtMost(maxPos))
                        playerView.showController()
                        return true
                    }
                }
            }
        }
        return super.dispatchKeyEvent(event)
    }

    private fun releasePlayer() {
        player?.let {
            it.stop()
            it.release()
        }
        player = null
        if (::playerView.isInitialized) {
            playerView.player = null
        }
    }

    override fun onStop() {
        super.onStop()
        player?.pause()
    }

    override fun onDestroy() {
        releasePlayer()
        running.set(false)
        super.onDestroy()
    }
}
