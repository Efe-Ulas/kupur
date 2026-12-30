package com.kupur.app

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Color
import android.net.Uri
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

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Ensure content never renders behind system status bar / notch / nav bar (Android 15 edge-to-edge fix)
        WindowCompat.setDecorFitsSystemWindows(window, true)
        window.statusBarColor = Color.parseColor("#111110")
        window.navigationBarColor = Color.parseColor("#111110")

        feedEngine = FeedEngine(applicationContext)
        tts = TextToSpeech(this, this)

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

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) {
            val trLocale = Locale("tr", "TR")
            val res = tts?.setLanguage(trLocale)
            ttsReady = res != TextToSpeech.LANG_MISSING_DATA && res != TextToSpeech.LANG_NOT_SUPPORTED
            if (ttsReady) {
                // Select highest-quality Turkish female voice when falling back to on-device TTS
                try {
                    val voices = tts?.voices?.filter {
                        it.locale.language.equals("tr", ignoreCase = true) && !it.isNetworkConnectionRequired
                    }.orEmpty()
                    val preferred = voices.firstOrNull {
                        val n = it.name.lowercase(Locale.US)
                        n.contains("ama") || n.contains("efu") || n.contains("female")
                    } ?: voices.firstOrNull()
                    if (preferred != null) {
                        tts?.voice = preferred
                    }
                } catch (_: Exception) {
                }
                tts?.setSpeechRate(1.0f)
                tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) {}
                    override fun onDone(utteranceId: String?) {
                        runOnUiThread {
                            webView.evaluateJavascript("window.__kupurOnNativeTtsEnded && window.__kupurOnNativeTtsEnded();", null)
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

    override fun onDestroy() {
        tts?.stop()
        tts?.shutdown()
        super.onDestroy()
    }

    inner class KupurJsBridge {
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

        /**
         * Calls a reachable KÜPÜR Pocket TTS (female_3) server and returns base64 WAV audio,
         * or empty string if the server is not reachable right now.
         */
        @JavascriptInterface
        fun fetchPocketTtsBase64(serverBaseUrl: String, text: String): String {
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
                    .put("text", text.take(4000))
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

                val audioUrl = if (audioPath.startsWith("http")) URL(audioPath) else URL("$base$audioPath")
                val aConn = (audioUrl.openConnection() as HttpURLConnection).apply {
                    connectTimeout = 3000
                    readTimeout = 20000
                }
                val bytes = aConn.inputStream.use { inp ->
                    val bos = ByteArrayOutputStream()
                    inp.copyTo(bos)
                    bos.toByteArray()
                }
                aConn.disconnect()
                if (bytes.size < 100) "" else Base64.getEncoder().encodeToString(bytes)
            } catch (_: Exception) {
                ""
            }
        }

        @JavascriptInterface
        fun speakTurkish(text: String) {
            if (ttsReady) {
                tts?.speak(text.take(3800), TextToSpeech.QUEUE_FLUSH, null, "kupur-tts")
            }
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
        fun openExternal(url: String) {
            runOnUiThread {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
            }
        }
    }
}
