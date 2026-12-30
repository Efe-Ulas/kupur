package com.kupur.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONArray
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.Base64
import java.util.Locale

class MainActivity : AppCompatActivity(), TextToSpeech.OnInitListener {

    private lateinit var rootLayout: FrameLayout
    private lateinit var webView: WebView
    private lateinit var feedEngine: FeedEngine
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private val bgExecutor = java.util.concurrent.Executors.newSingleThreadExecutor()
    @Volatile
    private var refreshingFeeds = false
    private var pendingArticleIdFromNotif: String? = null

    companion object {
        private const val NOTIF_CHANNEL_ID = "kupur_topic_alerts"
        private const val REQ_POST_NOTIF = 1042
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Ensure content never renders behind system status bar / notch / nav bar (Android 15 edge-to-edge fix)
        WindowCompat.setDecorFitsSystemWindows(window, true)
        window.statusBarColor = Color.parseColor("#111110")
        window.navigationBarColor = Color.parseColor("#111110")

        feedEngine = FeedEngine(applicationContext)
        tts = TextToSpeech(this, this)
        createNotificationChannel()
        pendingArticleIdFromNotif = intent?.getStringExtra("article_id")

        rootLayout = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#111110"))
        }

        webView = WebView(this)
        rootLayout.addView(
            webView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )
        setContentView(rootLayout)

        // Explicitly apply system bar + display cutout insets on Android 15+
        ViewCompat.setOnApplyWindowInsetsListener(rootLayout) { v, windowInsets ->
            val insets = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            v.setPadding(insets.left, insets.top, insets.right, insets.bottom)
            WindowInsetsCompat.CONSUMED
        }

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            cacheMode = WebSettings.LOAD_DEFAULT
            mediaPlaybackRequiresUserGesture = false
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            useWideViewPort = true
            loadWithOverviewMode = true
        }

        webView.addJavascriptInterface(KupurJsBridge(), "KupurAndroid")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                return assetLoader.shouldInterceptRequest(request.url)
            }

            override fun onPageFinished(view: WebView, url: String?) {
                super.onPageFinished(view, url)
                val aid = pendingArticleIdFromNotif
                if (!aid.isNullOrBlank()) {
                    pendingArticleIdFromNotif = null
                    openArticleInWebView(aid)
                }
            }

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val uri = request.url
                if (uri.host == "appassets.androidplatform.net") {
                    return false
                }
                startActivity(Intent(Intent.ACTION_VIEW, uri))
                return true
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript(
                    "(function(){var o=document.querySelector('.overlay:not(.hidden)');if(o){o.querySelector('[data-close]')?.click();return 'closed';}return 'exit';})()"
                ) { res ->
                    if (res != "\"closed\"") {
                        if (webView.canGoBack()) webView.goBack()
                        else finish()
                    }
                }
            }
        })

        webView.loadUrl("https://appassets.androidplatform.net/assets/www/index.html")
    }

    private fun selectVoiceForLang(langCode: String) {
        if (!ttsReady) return
        val isEn = langCode.lowercase(Locale.US).startsWith("en")
        val targetLocale = if (isEn) Locale.UK else Locale("tr", "TR")
        val res = tts?.setLanguage(targetLocale)
        if (isEn && (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED)) {
            tts?.setLanguage(Locale.US)
        }
        try {
            val langPrefix = if (isEn) "en" else "tr"
            val voices = tts?.voices?.filter {
                it.locale.language.equals(langPrefix, ignoreCase = true) && !it.isNetworkConnectionRequired
            }.orEmpty()
            val preferred = voices.firstOrNull {
                val n = it.name.lowercase(Locale.US)
                n.contains("ama") || n.contains("efu") || n.contains("sfg") || n.contains("female")
            } ?: voices.firstOrNull()
            if (preferred != null) {
                tts?.voice = preferred
            }
        } catch (_: Exception) {
        }
    }

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) {
            val trLocale = Locale("tr", "TR")
            val res = tts?.setLanguage(trLocale)
            ttsReady = res != TextToSpeech.LANG_MISSING_DATA && res != TextToSpeech.LANG_NOT_SUPPORTED
            if (ttsReady) {
                selectVoiceForLang("tr")
                tts?.setSpeechRate(1.0f)
                tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) {}
                    override fun onDone(utteranceId: String?) {
                        if (utteranceId == "kupur-tts-last") {
                            runOnUiThread {
                                webView.evaluateJavascript("window.__kupurOnNativeTtsEnded && window.__kupurOnNativeTtsEnded();", null)
                            }
                        }
                    }
                    @Deprecated("Deprecated in Java")
                    override fun onError(utteranceId: String?) {
                        runOnUiThread {
                            webView.evaluateJavascript("window.__kupurOnNativeTtsEnded && window.__kupurOnNativeTtsEnded();", null)
                        }
                    }
                })
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val aid = intent.getStringExtra("article_id")
        if (!aid.isNullOrBlank()) {
            openArticleInWebView(aid)
        }
    }

    private fun openArticleInWebView(articleId: String) {
        val safeId = articleId.replace("'", "").replace("\"", "")
        webView.postDelayed({
            webView.evaluateJavascript(
                "window.__kupurOpenArticleById && window.__kupurOpenArticleById('$safeId');",
                null
            )
        }, 450)
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                NOTIF_CHANNEL_ID,
                "Konu Bildirimleri",
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = "Seçtiğiniz konularda yeni haber geldiğinde bildirim verir."
            }
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.createNotificationChannel(channel)
        }
    }

    override fun onDestroy() {
        bgExecutor.shutdownNow()
        tts?.stop()
        tts?.shutdown()
        super.onDestroy()
    }

    inner class KupurJsBridge {
        @JavascriptInterface
        fun getCachedFeedsJson(): String {
            return feedEngine.getCachedFeedsOnly()
        }

        @JavascriptInterface
        fun isFeedsCacheStale(): Boolean {
            return feedEngine.isCacheStale()
        }

        @JavascriptInterface
        fun refreshFeedsAsync(isManual: Boolean) {
            if (refreshingFeeds) return
            refreshingFeeds = true
            bgExecutor.execute {
                val ok = try {
                    feedEngine.refreshFromInternetAndCache()
                } finally {
                    refreshingFeeds = false
                }
                runOnUiThread {
                    webView.evaluateJavascript(
                        "window.__kupurOnBackgroundFeeds && window.__kupurOnBackgroundFeeds(${if (ok) "true" else "false"}, ${if (isManual) "true" else "false"});",
                        null
                    )
                }
            }
        }

        @JavascriptInterface
        fun getFeedsJson(forceRefresh: Boolean): String {
            return feedEngine.getFeeds(forceRefresh)
        }

        @JavascriptInterface
        fun translateJson(textsJson: String): String {
            val arr = JSONArray(textsJson)
            val list = List(arr.length()) { arr.optString(it) }
            val translated = feedEngine.translateTextsToTr(list)
            return JSONArray(translated).toString()
        }

        @JavascriptInterface
        fun extractArticleJson(url: String): String {
            return feedEngine.extractArticleJson(url)
        }

        /**
         * Calls a reachable KÜPÜR audio server (TR Pocket TTS female_3 or EN neural voice)
         * and returns JSON { b64, mime }, or empty string if unreachable.
         */
        @JavascriptInterface
        fun fetchRemoteTtsJson(serverBaseUrl: String, text: String, lang: String): String {
            val base = serverBaseUrl.trim().trimEnd('/')
            if (!base.startsWith("http://") && !base.startsWith("https://")) return ""
            return try {
                val speakUrl = URL("$base/api/tts/speak")
                val conn = (speakUrl.openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 2500
                    readTimeout = 45000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                }
                val payload = org.json.JSONObject()
                    .put("text", text.take(12000))
                    .put("lang", lang)
                    .put("voice", "female_3")
                    .put("emotion", "sakin")
                    .toString()
                conn.outputStream.use { it.write(payload.toByteArray(Charsets.UTF_8)) }
                if (conn.responseCode != 200) {
                    conn.disconnect()
                    return ""
                }
                val respText = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                conn.disconnect()
                val obj = org.json.JSONObject(respText)
                if (!obj.optBoolean("ok", false)) return ""
                val audioPath = obj.optString("audioUrl")
                if (audioPath.isBlank()) return ""
                val mime = obj.optString("mime", if (audioPath.endsWith(".mp3")) "audio/mpeg" else "audio/wav")

                val audioUrl = if (audioPath.startsWith("http")) URL(audioPath) else URL("$base$audioPath")
                val aConn = (audioUrl.openConnection() as HttpURLConnection).apply {
                    connectTimeout = 3000
                    readTimeout = 25000
                }
                val bytes = aConn.inputStream.use { inp ->
                    val bos = ByteArrayOutputStream()
                    inp.copyTo(bos)
                    bos.toByteArray()
                }
                aConn.disconnect()
                if (bytes.size < 100) "" else org.json.JSONObject()
                    .put("b64", Base64.getEncoder().encodeToString(bytes))
                    .put("mime", mime)
                    .toString()
            } catch (_: Exception) {
                ""
            }
        }

        @JavascriptInterface
        fun speakWithLang(text: String, lang: String) {
            if (!ttsReady) return
            selectVoiceForLang(lang)
            // Split long full-article text into clean <= 2400 char chunks so nothing gets truncated
            val clean = text.trim().take(24000)
            val parts = mutableListOf<String>()
            var pos = 0
            while (pos < clean.length) {
                var end = (pos + 2200).coerceAtMost(clean.length)
                if (end < clean.length) {
                    val dot = clean.lastIndexOf('.', end)
                    if (dot > pos + 400) end = dot + 1
                }
                val seg = clean.substring(pos, end).trim()
                if (seg.isNotEmpty()) parts.add(seg)
                pos = end
            }
            parts.forEachIndexed { idx, seg ->
                val mode = if (idx == 0) TextToSpeech.QUEUE_FLUSH else TextToSpeech.QUEUE_ADD
                val uid = if (idx == parts.lastIndex) "kupur-tts-last" else "kupur-tts-$idx"
                tts?.speak(seg, mode, null, uid)
            }
        }

        @JavascriptInterface
        fun speakTurkish(text: String) {
            speakWithLang(text, "tr")
        }

        @JavascriptInterface
        fun setSpeechRate(rate: Float) {
            if (ttsReady) {
                tts?.setSpeechRate(rate.coerceIn(0.6f, 1.8f))
            }
        }

        @JavascriptInterface
        fun stopSpeech() {
            tts?.stop()
        }

        @JavascriptInterface
        fun setThemeColors(isDark: Boolean) {
            runOnUiThread {
                val bg = Color.parseColor(if (isDark) "#111110" else "#F4F0E6")
                rootLayout.setBackgroundColor(bg)
                window.statusBarColor = bg
                window.navigationBarColor = bg
                val ctrl = WindowCompat.getInsetsController(window, window.decorView)
                ctrl.isAppearanceLightStatusBars = !isDark
                ctrl.isAppearanceLightNavigationBars = !isDark
            }
        }

        @JavascriptInterface
        fun requestNotificationPermission() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    runOnUiThread {
                        ActivityCompat.requestPermissions(
                            this@MainActivity,
                            arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                            REQ_POST_NOTIF
                        )
                    }
                }
            }
        }

        @JavascriptInterface
        fun saveTopicPreferencesJson(prefsJson: String) {
            try {
                getSharedPreferences("kupur_alerts", Context.MODE_PRIVATE)
                    .edit()
                    .putString("prefs_json", prefsJson)
                    .apply()
            } catch (_: Exception) {
            }
        }

        @JavascriptInterface
        fun sendTopicNotification(title: String, body: String, articleId: String, topicLabel: String) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    requestNotificationPermission()
                    return
                }
            }
            try {
                val tapIntent = Intent(this@MainActivity, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                    if (articleId.isNotBlank()) putExtra("article_id", articleId)
                }
                val notifId = if (articleId.isNotBlank()) (articleId.hashCode() and 0x7FFFFFFF) else (System.currentTimeMillis() % 100000).toInt()
                val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                val pi = PendingIntent.getActivity(this@MainActivity, notifId, tapIntent, piFlags)

                val builder = NotificationCompat.Builder(this@MainActivity, NOTIF_CHANNEL_ID)
                    .setSmallIcon(R.mipmap.ic_launcher)
                    .setContentTitle(title.take(100))
                    .setContentText(body.take(180))
                    .setStyle(NotificationCompat.BigTextStyle().bigText(body.take(360)))
                    .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                    .setAutoCancel(true)
                    .setContentIntent(pi)

                NotificationManagerCompat.from(this@MainActivity).notify(notifId, builder.build())
            } catch (_: Exception) {
            }
        }

        @JavascriptInterface
        fun openExternal(url: String) {
            runOnUiThread {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
            }
        }
    }
}
