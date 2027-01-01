package com.kupur.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Log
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
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale

class MainActivity : AppCompatActivity(), TextToSpeech.OnInitListener {

    private lateinit var rootLayout: FrameLayout
    private lateinit var webView: WebView
    private lateinit var feedEngine: FeedEngine
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private val bgExecutor = java.util.concurrent.Executors.newSingleThreadExecutor()
    private val ttsExecutor = java.util.concurrent.Executors.newSingleThreadExecutor()
    private val ttsSessionSeq = java.util.concurrent.atomic.AtomicInteger(0)
    @Volatile
    private var refreshingFeeds = false
    private var pendingArticleIdFromNotif: String? = null
    private var pendingArticleUrlFromNotif: String? = null

    companion object {
        private const val REQ_POST_NOTIF = 1042
        private const val POCKET_TTS_SPACE_API = "https://wite-tech-pocket-tts-turkish.hf.space/gradio_api/call/synthesize"
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Suppress("DEPRECATION")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Ensure content never renders behind system status bar / notch / nav bar (Android 15 edge-to-edge fix)
        WindowCompat.setDecorFitsSystemWindows(window, true)
        window.statusBarColor = Color.parseColor("#111110")
        window.navigationBarColor = Color.parseColor("#111110")

        feedEngine = FeedEngine(applicationContext)
        tts = TextToSpeech(this, this)
        NotificationHelper.ensureChannels(applicationContext)
        KupurSyncWorker.schedulePeriodicSync(applicationContext)
        initFirebaseMessagingToken()
        pendingArticleIdFromNotif = intent?.getStringExtra("article_id")
        pendingArticleUrlFromNotif = intent?.getStringExtra("article_url")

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
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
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
                val aurl = pendingArticleUrlFromNotif ?: ""
                if (!aid.isNullOrBlank()) {
                    pendingArticleIdFromNotif = null
                    pendingArticleUrlFromNotif = null
                    openArticleInWebView(aid, aurl)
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
                val scheme = (uri.scheme ?: "").lowercase(Locale.US)
                if (scheme == "http" || scheme == "https") {
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, uri))
                    } catch (_: Exception) {
                    }
                }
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
        val aurl = intent.getStringExtra("article_url") ?: ""
        if (!aid.isNullOrBlank()) {
            openArticleInWebView(aid, aurl)
        }
    }

    private fun openArticleInWebView(articleId: String, articleUrl: String = "") {
        val quotedId = JSONObject.quote(articleId)
        val quotedUrl = JSONObject.quote(articleUrl)
        webView.postDelayed({
            webView.evaluateJavascript(
                "window.__kupurOpenArticleById && window.__kupurOpenArticleById($quotedId, $quotedUrl);",
                null
            )
        }, 450)
    }

    private fun initFirebaseMessagingToken() {
        try {
            if (FirebaseApp.getApps(this).isEmpty()) {
                return
            }
            FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
                if (!task.isSuccessful) return@addOnCompleteListener
                val token = task.result ?: return@addOnCompleteListener
                if (token.isBlank()) return@addOnCompleteListener
                getSharedPreferences(NotificationHelper.PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putString("fcm_token", token)
                    .apply()
                bgExecutor.execute {
                    NotificationHelper.syncFcmSubscriptionToWorker(applicationContext, token)
                }
                val qToken = JSONObject.quote(token)
                runOnUiThread {
                    webView.evaluateJavascript(
                        "window.__kupurOnFcmToken && window.__kupurOnFcmToken($qToken);",
                        null
                    )
                }
            }
        } catch (e: Exception) {
            Log.i("KupurFCM", "Firebase not configured yet; using WorkManager fallback (${e.message})")
        }
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_POST_NOTIF) {
            val granted = grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
            runOnUiThread {
                webView.evaluateJavascript(
                    "window.__kupurOnNotificationPermissionResult && window.__kupurOnNotificationPermissionResult(${if (granted) "true" else "false"});",
                    null
                )
            }
        }
    }

    override fun onDestroy() {
        ttsSessionSeq.incrementAndGet()
        bgExecutor.shutdownNow()
        ttsExecutor.shutdownNow()
        tts?.stop()
        tts?.shutdown()
        super.onDestroy()
    }

    private fun normalizeTurkishForPocket(text: String): String {
        var s = text.trim()
        s = s.replace(Regex("https?://\\S+"), "")
        s = s.replace(Regex("[*_`#>~]+"), "")
        s = s.replace('“', '"').replace('”', '"').replace('’', '\'').replace('‘', '\'')
        s = s.replace("–", " - ").replace("—", ", ").replace("…", ".")
        s = s.replace(Regex("%\\s*(\\d+(?:[.,]\\d+)?)"), "yüzde $1")
        s = s.replace(Regex("(\\d+(?:[.,]\\d+)?)\\s*%"), "yüzde $1")
        s = s.replace(Regex("\\bTL\\b"), "Türk lirası")
        s = s.replace(Regex("\\s*[|•·↗]\\s*"), ", ")
        s = s.replace(Regex("[ \\t]+"), " ")
        return s.trim()
    }

    private fun splitPocketChunks(text: String): List<String> {
        val clean = normalizeTurkishForPocket(text).take(24000)
        if (clean.isBlank()) return emptyList()
        val firstMax = 125
        val bodyMax = 270
        val sentences = clean
            .split(Regex("\\n+"))
            .flatMap { p -> p.trim().split(Regex("(?<=[.!?])\\s+")) }
            .map { it.trim() }
            .filter { it.isNotEmpty() }

        val out = mutableListOf<String>()
        var buf = ""
        fun flush() {
            if (buf.isNotBlank()) out.add(buf.trim())
            buf = ""
        }
        for (sent in sentences) {
            val limit = if (out.isEmpty()) firstMax else bodyMax
            if (sent.length > limit) {
                flush()
                for (w in sent.split(Regex("\\s+"))) {
                    val curLim = if (out.isEmpty()) firstMax else bodyMax
                    if (buf.length + w.length + 1 > curLim && buf.isNotBlank()) flush()
                    buf = if (buf.isEmpty()) w else "$buf $w"
                }
                if (out.isEmpty()) flush()
            } else {
                if (buf.length + sent.length + 1 > limit && buf.isNotBlank()) flush()
                buf = if (buf.isEmpty()) sent else "$buf $sent"
                if (out.isEmpty() && buf.length >= 35) flush()
            }
        }
        flush()
        return out
    }

    private fun callPocketSpaceChunk(chunkText: String, voice: String, emotion: String): String {
        val submitConn = (URL(POCKET_TTS_SPACE_API).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 8000
            readTimeout = 15000
            doOutput = true
            setRequestProperty("Content-Type", "application/json; charset=utf-8")
            setRequestProperty("User-Agent", "Mozilla/5.0 KupurAndroid/1.5")
        }
        val bodyJson = org.json.JSONObject()
            .put("data", JSONArray().put(chunkText).put(voice).put(emotion))
            .toString()
        submitConn.outputStream.use { it.write(bodyJson.toByteArray(Charsets.UTF_8)) }
        if (submitConn.responseCode !in 200..299) {
            val code = submitConn.responseCode
            submitConn.disconnect()
            throw RuntimeException("HTTP $code")
        }
        val submitResp = submitConn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        submitConn.disconnect()
        val eventId = org.json.JSONObject(submitResp).optString("event_id")
        if (eventId.isBlank()) throw RuntimeException("event_id missing")

        val sseConn = (URL("$POCKET_TTS_SPACE_API/$eventId").openConnection() as HttpURLConnection).apply {
            connectTimeout = 8000
            readTimeout = 35000
            setRequestProperty("Accept", "text/event-stream")
            setRequestProperty("User-Agent", "Mozilla/5.0 KupurAndroid/1.5")
        }
        var lastEvent = ""
        var audioUrl = ""
        try {
            sseConn.inputStream.bufferedReader(Charsets.UTF_8).use { reader ->
                while (true) {
                    val line = reader.readLine() ?: break
                    if (line.startsWith("event:")) {
                        lastEvent = line.substringAfter("event:").trim()
                    } else if (line.startsWith("data:")) {
                        val payload = line.substringAfter("data:").trim()
                        if (lastEvent == "error") {
                            throw RuntimeException("Space synthesis error")
                        }
                        if (lastEvent == "complete" && payload.startsWith("[")) {
                            val arr = JSONArray(payload)
                            val obj = arr.optJSONObject(0)
                            val u = obj?.optString("url") ?: ""
                            if (u.startsWith("http")) {
                                audioUrl = u
                                break
                            }
                        }
                    }
                }
            }
        } finally {
            sseConn.disconnect()
        }
        if (audioUrl.isBlank()) throw RuntimeException("Audio URL missing")
        return audioUrl
    }

    inner class KupurJsBridge {
        @JavascriptInterface
        fun getAppVersion(): String {
            return try {
                val pInfo = packageManager.getPackageInfo(packageName, 0)
                pInfo.versionName ?: "1.9.1"
            } catch (_: Exception) {
                "1.9.1"
            }
        }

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
         * Network-independent Pocket TTS Turkish (female_3) progressive streaming.
         * Works on ANY network (5G/4G/Wi-Fi) without needing the PC on the same LAN.
         */
        @JavascriptInterface
        fun startCloudPocketSession(text: String, voice: String, emotion: String): String {
            val chunks = splitPocketChunks(text)
            if (chunks.isEmpty()) {
                return org.json.JSONObject().put("ok", false).put("error", "Metin boş").toString()
            }
            val sid = ttsSessionSeq.incrementAndGet()
            val v = voice.ifBlank { "female_3" }
            val em = emotion.ifBlank { "sakin" }
            val total = chunks.size

            ttsExecutor.execute {
                for (idx in chunks.indices) {
                    if (ttsSessionSeq.get() != sid) break
                    try {
                        val url = callPocketSpaceChunk(chunks[idx], v, em)
                        if (ttsSessionSeq.get() != sid) break
                        val qUrl = org.json.JSONObject.quote(url)
                        runOnUiThread {
                            webView.evaluateJavascript(
                                "window.__kupurOnCloudTtsChunk && window.__kupurOnCloudTtsChunk($sid, $idx, $qUrl, $total, '');",
                                null
                            )
                        }
                    } catch (e: Exception) {
                        if (ttsSessionSeq.get() != sid) break
                        val qErr = org.json.JSONObject.quote(e.message ?: "Hata")
                        runOnUiThread {
                            webView.evaluateJavascript(
                                "window.__kupurOnCloudTtsChunk && window.__kupurOnCloudTtsChunk($sid, $idx, '', $total, $qErr);",
                                null
                            )
                        }
                        if (idx == 0) break
                    }
                }
            }

            return org.json.JSONObject()
                .put("ok", true)
                .put("sessionId", sid)
                .put("totalChunks", total)
                .toString()
        }

        @JavascriptInterface
        fun cancelCloudPocketSession() {
            ttsSessionSeq.incrementAndGet()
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
        @Suppress("DEPRECATION")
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
                getSharedPreferences(NotificationHelper.PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putString("prefs_json", prefsJson)
                    .apply()
                KupurSyncWorker.schedulePeriodicSync(applicationContext)
                bgExecutor.execute {
                    NotificationHelper.syncFcmSubscriptionToWorker(applicationContext)
                }
            } catch (_: Exception) {
            }
        }

        @JavascriptInterface
        fun syncSeenAlertIdsJson(idsJson: String) {
            try {
                getSharedPreferences(NotificationHelper.PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putString("seen_ids_json", idsJson)
                    .apply()
            } catch (_: Exception) {
            }
        }

        @JavascriptInterface
        fun getDeviceId(): String {
            return NotificationHelper.getOrCreateDeviceId(applicationContext)
        }

        @JavascriptInterface
        fun getFcmToken(): String {
            return getSharedPreferences(NotificationHelper.PREFS_NAME, Context.MODE_PRIVATE)
                .getString("fcm_token", "") ?: ""
        }

        @JavascriptInterface
        fun drainBackgroundInboxJson(): String {
            return NotificationHelper.drainBackgroundInboxJson(applicationContext)
        }

        @JavascriptInterface
        fun scheduleDelayedBackgroundTest(delaySec: Int) {
            KupurSyncWorker.scheduleDelayedTest(applicationContext, delaySec)
        }

        @JavascriptInterface
        fun getNotificationDiagnosticsJson(): String {
            val prefs = getSharedPreferences(NotificationHelper.PREFS_NAME, Context.MODE_PRIVATE)
            val permOk = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
            } else {
                true
            }
            val notifEnabled = NotificationManagerCompat.from(this@MainActivity).areNotificationsEnabled()
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
            val ignoringBat = pm?.isIgnoringBatteryOptimizations(packageName) ?: true
            val fcmReady = try { FirebaseApp.getApps(this@MainActivity).isNotEmpty() } catch (_: Exception) { false }
            val fcmToken = prefs.getString("fcm_token", "") ?: ""
            return JSONObject()
                .put("permissionGranted", permOk)
                .put("notificationsEnabled", notifEnabled)
                .put("ignoringBatteryOptimizations", ignoringBat)
                .put("fcmReady", fcmReady)
                .put("fcmToken", fcmToken)
                .put("fcmSyncedOk", prefs.getBoolean("fcm_synced_ok", false))
                .put("fcmLastError", prefs.getString("fcm_last_error", "") ?: "")
                .put("workManagerScheduled", prefs.getBoolean("work_manager_scheduled", false))
                .put("alarmScheduled", prefs.getBoolean("alarm_scheduled", false))
                .put("lastSyncAtMs", prefs.getLong("last_sync_at_ms", 0L))
                .put("lastSyncStatus", prefs.getString("last_sync_status", "") ?: "")
                .put("lastSyncError", prefs.getString("last_sync_error", "") ?: "")
                .toString()
        }

        @JavascriptInterface
        fun openNotificationSettings() {
            runOnUiThread {
                try {
                    val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                        putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                    }
                    startActivity(intent)
                } catch (_: Exception) {
                    val fallback = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))
                    startActivity(fallback)
                }
            }
        }

        @SuppressLint("BatteryLife")
        @JavascriptInterface
        fun requestIgnoreBatteryOptimizations() {
            runOnUiThread {
                try {
                    val intent = Intent(
                        Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                        Uri.parse("package:$packageName")
                    )
                    startActivity(intent)
                } catch (_: Exception) {
                    try {
                        startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                    } catch (_: Exception) {
                    }
                }
            }
        }

        @JavascriptInterface
        fun openOemAutoStartSettings() {
            runOnUiThread {
                val oemIntents = listOf(
                    // Honor (MagicOS) / Huawei (EMUI) App Launch Manager
                    Intent().setComponent(ComponentName("com.hihonor.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity")),
                    Intent().setComponent(ComponentName("com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity")),
                    Intent().setComponent(ComponentName("com.huawei.systemmanager", "com.huawei.systemmanager.optimize.process.ProtectActivity")),
                    Intent().setComponent(ComponentName("com.huawei.systemmanager", "com.huawei.systemmanager.appcontrol.activity.StartupAppControlActivity")),
                    // Xiaomi / Redmi / POCO (MIUI / HyperOS)
                    Intent().setComponent(ComponentName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity")),
                    // Oppo / Realme / OnePlus (ColorOS)
                    Intent().setComponent(ComponentName("com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity")),
                    Intent().setComponent(ComponentName("com.oplus.battery", "com.oplus.powermanager.fuelgaue.PowerUsageModelActivity")),
                    // Vivo
                    Intent().setComponent(ComponentName("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity")),
                    // Samsung
                    Intent().setComponent(ComponentName("com.samsung.android.lool", "com.samsung.android.sm.battery.ui.BatteryActivity"))
                )
                for (cand in oemIntents) {
                    try {
                        cand.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        if (packageManager.resolveActivity(cand, PackageManager.MATCH_DEFAULT_ONLY) != null) {
                            startActivity(cand)
                            return@runOnUiThread
                        }
                    } catch (_: Exception) {
                    }
                }
                try {
                    startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
                } catch (_: Exception) {
                }
            }
        }

        @JavascriptInterface
        fun checkAppUpdateAsync(isManual: Boolean) {
            bgExecutor.execute {
                val curVer = getAppVersion()
                val res = KupurSyncJobService.checkLatestGithubRelease(curVer)
                if (res.optBoolean("hasUpdate", false)) {
                    val tag = res.optString("tagName")
                    val prefs = getSharedPreferences(NotificationHelper.PREFS_NAME, Context.MODE_PRIVATE)
                    val notifiedTag = prefs.getString("notified_update_tag", "")
                    if (!isManual && tag.isNotBlank() && tag != notifiedTag) {
                        val dlUrl = res.optString("apkUrl", res.optString("releaseUrl"))
                        if (NotificationHelper.postUpdateNotification(applicationContext, tag, dlUrl)) {
                            prefs.edit().putString("notified_update_tag", tag).apply()
                        }
                    }
                }
                val qJson = JSONObject.quote(res.toString())
                runOnUiThread {
                    webView.evaluateJavascript(
                        "window.__kupurOnUpdateInfo && window.__kupurOnUpdateInfo($qJson, ${if (isManual) "true" else "false"});",
                        null
                    )
                }
            }
        }

        @JavascriptInterface
        fun sendTopicNotification(title: String, body: String, articleId: String, topicLabel: String) {
            if (!NotificationHelper.canPostNotifications(this@MainActivity)) {
                requestNotificationPermission()
                return
            }
            NotificationHelper.postArticleNotification(
                context = applicationContext,
                title = title,
                body = body,
                articleId = articleId,
                topicLabel = topicLabel,
                sourceName = "KÜPÜR",
                recordInInbox = false
            )
        }

        @JavascriptInterface
        fun openExternal(url: String) {
            val clean = url.trim()
            if (!clean.startsWith("https://", ignoreCase = true) && !clean.startsWith("http://", ignoreCase = true)) {
                return
            }
            runOnUiThread {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(clean)))
                } catch (_: Exception) {
                }
            }
        }
    }
}
