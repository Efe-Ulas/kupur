<p align="center">
  <img src="public/icons/icon.svg" alt="KÜPÜR" width="64" height="64" />
</p>

<h1 align="center">KÜPÜR — Bağımsız Medya Masası</h1>

<p align="center">
  Sol/sosyalist mecra, Türkiye, muhalif yerel basın, dünya basını ve TÖP &amp; Alanlar akışını tek uygulamada bir araya getiren Windows, Android ve Web medya takip programı.
</p>

<p align="center">
  <a href="https://efe-ulas.github.io/kupur/"><img src="https://img.shields.io/badge/GitHub%20Pages-Canl%C4%B1%20Web-B92820?logo=githubpages&logoColor=white" alt="GitHub Pages" /></a>
  <a href="https://github.com/Efe-Ulas/kupur/releases/latest"><img src="https://img.shields.io/github/v/release/Efe-Ulas/kupur?label=S%C3%BCr%C3%BCm&color=151412" alt="Son Sürüm" /></a>
  <a href="https://github.com/Efe-Ulas/kupur/releases/latest/download/KUPUR.apk"><img src="https://img.shields.io/badge/Android-KUPUR.apk%20%C4%B0ndir-256B41?logo=android&logoColor=white" alt="Android APK İndir" /></a>
  <a href="https://github.com/Efe-Ulas/kupur/actions/workflows/update-feeds.yml"><img src="https://github.com/Efe-Ulas/kupur/actions/workflows/update-feeds.yml/badge.svg" alt="Haber Akışı ve Pages Durumu" /></a>
  <a href="https://github.com/Efe-Ulas/kupur/actions/workflows/build-apk.yml"><img src="https://github.com/Efe-Ulas/kupur/actions/workflows/build-apk.yml/badge.svg" alt="Android APK Derleme Durumu" /></a>
  <a href="https://github.com/Efe-Ulas/kupur/actions/workflows/security.yml"><img src="https://github.com/Efe-Ulas/kupur/actions/workflows/security.yml/badge.svg" alt="Güvenlik Denetimi" /></a>
  <a href="https://www.elyazmalari.com"><img src="https://img.shields.io/badge/Geli%C5%9Ftirici-El%20Yazmalar%C4%B1-A31D3B" alt="Geliştirici: El Yazmaları" /></a>
</p>

---

## Öne Çıkan Özellikler (`v2.1.1`)

- **5 Sekme · 87 Doğrulanmış Canlı Kaynak**
  - **Sol / Sosyalist (25):** BirGün, Evrensel, soL Haber, Bianet, Sendika.Org, Artı Gerçek, 1+1 Express, Umut-Sen, Deniz İşçileri, Kadın İşçi, UİD-DER, DİSK, KESK, Polen Ekoloji, İklim Haber, PİRHA, 5Harfliler, Ayrıntı Dergi, Ekmek ve Gül, Çatlak Zemin, Marksist.org, Yeşil Gazete, Kaos GL, İlke TV (+ YouTube), Yeni Yaşam
  - **Türkiye (14):** T24, Diken, Medyascope, Cumhuriyet, Sözcü, NTV, Halk TV, Kısa Dalga, KRT TV, Koza TV (YouTube), TELE1, Gazete Oksijen, Anadolu Ajansı (AA), **Resmî Gazete** (doğrudan günlük mevzuat ve karar fihristi)
  - **Yerel Basın (25 · 16 il):** İstanbul *(İstanbul Gerçeği, Gazete Kadıköy, Kent Yaşam)*, Kocaeli *(Bağımsız Kocaeli, Ses Kocaeli, Kocaeli Koz)*, İzmir *(İz Gazete, Ege'de Sonsöz, Dokuz Eylül)*, Bursa *(Bursa Muhalif)*, Mersin *(İmece Gazetesi, Mersin Times)*, Adana *(Küçük Saat, 5 Ocak Gazetesi)*, Hatay *(Antakya Gazetesi, Asi Gazetesi)*, Ankara *(Anayurt)*, Diyarbakır *(Tigris Haber)*, Eskişehir *(2 Eylül)*, Antalya *(Antalya Körfez)*, Muğla *(Muğla Gazetesi)*, Çanakkale *(Çanakkale Kalem)*, Gaziantep *(Telgraf)*, Trabzon *(Kuzey Ekspres)*, Dersim *(Dersim Gazetesi)*
  - **Dünya (15):** BBC Türkçe, DW Türkçe, Euronews Türkçe + The Guardian, BBC World, Al Jazeera, France 24, Jacobin, Democracy Now!, Novara Media, Tribune, Monthly Review, The New York Times, Financial Times, The Economist *(Orijinal / Türkçe Çeviri anahtarıyla)*
  - **TÖP & Alanlar (8):** Toplumsal Özgürlük Partisi, El Yazmaları, Mor Dayanışma, Özgürlükçü Gençlik, Kampüs Cadıları, Her Yer Çocuk (+ YouTube), Ekmek ve Onur, Yol Erenleri
- **Ağdan Bağımsız Hızlı Parçalı TR & EN Tam Metin Seslendirme:**
  - Hem Windows'ta hem Android'de (mobil veri veya herhangi bir Wi-Fi üzerinde) **Pocket TTS `female_3`** sesiyle ilk cümleden itibaren hızlı parçalı ses akışı.
  - Yabancı haberlerde aktif dile göre **İngilizce** veya **Türkçe** seslendirme, **Tam Metni Dinle / Kısa Dinle**, tekli ve çoklu **Sesli Özet Masası**, oynatma hızı ve anında durdurma.
- **Uygulama Kapalıyken de Çalışan Konu Bildirimleri:**
  - **5 grup altında 27 hazır konu** *(Dünya, Orta Doğu, ABD, AB, NATO, İşçi Sınıfı Direnişleri, Ekonomi, Hukuk & Cezaevleri, Kadın & Feminist Mücadele, LGBTİ+, Gençlik, Çocuk Hakları, Ekoloji, TÖP & Alanlar vb.)* + **özel anahtar kelimeler**.
  - İster tümünü seçin, ister tek bir konu seçin, ister tek tıkla kapatın. **Cloudflare Worker Cron + KV** üzerinden **Web Push (VAPID)** ve **Android FCM** + hafif **WorkManager** RSS yedeğiyle, Windows'ta ise `kupur_bg_agent.py` ile uygulama tamamen kapalıyken bile bildirim gelir.
  - Bildirim çekmecesinde canlı **Arka Plan Bildirim Durumu (Tanı)**, **5 sn Arka Plan Testi**, **Bildirim Ayarlarını Aç** ve **Pil Kısıtlamasını Kaldır** araçları yer alır.
- **Otomatik GitHub Sürüm Denetimi & Güncelleme:**
  - Yeni sürüm yayınlandığında hem PC hem Android'de bildirim ve uygulama içi **Güncelle** çubuğu çıkar; Android'de doğrudan yeni `KUPUR.apk` indirilir, Windows'ta tek tıkla uygulama güncellenir.
- **Gerçek Site Görselleri & Temiz Bağlamsal Fotoğraf Havuzu:**
  - Hem Windows hem Android'de kalıcı önbellekli `og:image` çekiciyle El Yazmaları, Mor Dayanışma, Özgürlükçü Gençlik, Yol Erenleri ve tüm diğer sitelerin gerçek kapak fotoğrafları gösterilir; görselsiz basın yansımaları için 8 kategoride 76 farklı yüksek çözünürlüklü telifsiz fotoğraf atanır.
- **Anında Açılış & Editoryal Tasarım:**
  - Kağıt (aydınlık) ve Gece Baskısı (karanlık) temaları, gazete ön sayfa / liste görünümü, küpür kaydetme, tam metin okuma modu ve önbellekten anında açılış.

---

## Kurulum ve Kullanım

### 1. Web Uygulaması / PWA — Ana Ekrana Ekle *(Önerilen — Mağaza ve APK Gerektirmez)*

KÜPÜR'ü **Android, iPhone/iPad, Windows ve macOS** cihazlarda hiçbir mağaza onayı veya "bilinmeyen kaynak" uyarısı olmadan, tek bağlantıyla tam ekran uygulama gibi kurabilirsiniz:

👉 **[https://efe-ulas.github.io/kupur/](https://efe-ulas.github.io/kupur/)**

- **Android (Chrome / Brave / Edge):**
  1. [efe-ulas.github.io/kupur](https://efe-ulas.github.io/kupur/) adresini açın.
  2. Üstteki **"Ana Ekrana Ekle"** çubuğuna veya tarayıcının sağ üstündeki **⋮ (Menü) → "Ana ekrana ekle" / "Uygulamayı yükle"** seçeneğine dokunun.
  3. **Yükle** dediğinizde KÜPÜR simgesi ana ekranınıza eklenir, tam ekran çalışır ve uzun basıldığında hızlı bölüm kısayolları *(Sol Mecra, Dünya, TÖP, Küpürlerim)* açılır.
- **iPhone / iPad (Safari — iOS 16.4+):**
  1. Adresi **Safari** ile açın.
  2. Alt çubuktaki **Paylaş (`□↑`)** düğmesine dokunun.
  3. Aşağı kaydırıp **"Ana Ekrana Ekle"** → sağ üstten **"Ekle"** deyin.
  4. *(Not: iPhone'da konu bildirimleri yalnızca Ana Ekrana eklenmiş KÜPÜR simgesinden açıldığında etkinleşir.)*
- **Windows / macOS / Linux (Chrome / Edge):**
  1. Adresi tarayıcıda açın ve adres çubuğunun sağındaki **Uygulamayı Yükle (`⊕` / ekran)** simgesine tıklayın.
  2. KÜPÜR kendi masaüstü penceresinde çalışır ve görev çubuğuna sabitlenebilir.
- **Sıfır Cron / Canlı Yenileme:** Web/PWA sürümü, aktif **Cloudflare Worker kenar proxy'si** (`cloudflare-worker/rss-proxy.js`, 5 dk kenar önbellekli) üzerinden tüm 87 kaynağı ve Resmî Gazete'yi doğrudan kullanıcının tarayıcısında canlı yeniler ve çevrimdışı önbellek sunar.

### 2. Android Yerel Uygulama (`KUPUR.apk` — Alternatif)
- Doğrudan APK kurmak isteyen Android kullanıcıları için: [**KUPUR.apk (v2.1.1)**](https://github.com/Efe-Ulas/kupur/releases/latest/download/KUPUR.apk)
- Sunucu veya bilgisayar bağlantısı gerektirmez; 87 kaynaktan canlı haberleri, gerçek görselleri, çevirileri, Firebase FCM arka plan konu bildirimlerini ve ağdan bağımsız `female_3` seslendirmeyi doğrudan telefonda çalıştırır.

### 3. Windows Masaüstü (`KUPUR.exe` — Alternatif)
- Klasördeki **`KUPUR.exe`** dosyasına çift tıklamanız yeterlidir.
- Tarayıcı açmadan kendi masaüstü penceresinde (WebView2) çalışır; pencere kapatıldığında arka plan bildirim ajanı (`kupur_bg_agent.py`) hafif biçimde çalışmaya devam eder.

---

## Sürüm Geçmişi

### `v2.1.1` — Güvenlik Sertleştirmesi (SSRF, Rate-Limit, CSP) & Otomatik CI Güvenlik Tarayıcıları
- **Cloudflare Worker Güvenlik Sertleştirmesi (`rss-proxy.js`):** Web Push `endpoint` için resmi sağlayıcı beyaz listesi (`fcm.googleapis.com`, `web.push.apple.com`, `updates.push.services.mozilla.com`, `*.notify.windows.com`) ile SSRF engellendi; IP + uç nokta bazlı rate limiting, `16 KB` POST boyut limiti, cihaz başına SHA-256 `deviceSecret` abonelik sahipliği doğrulaması, açık yönlendirme (open-redirect) engelleyici `safeFetchAllowed()` ve `/health` dahili bilgi temizliği eklendi.
- **PWA & Hosting Sertleştirmesi:** `kupur-web-pwa.zip` içindeki `.htaccess` dosyasına sıkı `Content-Security-Policy` (CSP), `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy` ve `Permissions-Policy` eklendi; `index.html` içindeki satır içi `onload` kaldırıldı; `app.js`'teki güncelleme `window.open` çağrıları `safeHttpUrl(..., 'noopener,noreferrer')` ile kapatıldı.
- **Otomatik Güvenlik Workflow'ları:** `.github/workflows/security.yml` (**Gitleaks**, **Semgrep**, **OSV-Scanner**, **CodeQL**, **Bandit** ve **35 birim/güvenlik testi**) + `.github/dependabot.yml` (GitHub Actions & Gradle) ve `build-apk.yml` en az yetki (`permissions: contents: read`) eklendi.

### `v2.1.0` — Birincil PWA Deneyimi, Ana Ekrana Ekle Rehberi & Yeni Yüksek Çözünürlüklü İkonlar
- **Tam Teşekküllü PWA Paketi:** `manifest.webmanifest` içine `id`, `categories`, uygulama ikonu hızlı kısayolları (`Sol Mecra`, `Dünya`, `TÖP`, `Küpürlerim`), Android uyumlu güvenli kenar boşluklu `icon-maskable-512.png`, iOS `apple-touch-icon.png` (180×180) ve paylaşım kartı `og-card.png` (1200×630) eklendi.
- **Uygulama İçi & README "Ana Ekrana Ekle" Rehberi:** Tarayıcıdan açıldığında (kurulu değilse) 14 gün ertelenebilir sade kurulum bandı, tek tıkla kurulum (`beforeinstallprompt`), iPhone/iPad Safari yönlendirmesi ve adım adım platform rehberi eklendi.
- **Tam Çevrimdışı (Offline) PWA Desteği:** Service Worker (`kupur-v31`) ile uygulama kabuğu, `feeds.json`, kısayol navigasyonları (`?tab=...`, `?view=bookmarks`), Google Fonts tipografisi, son **120 haber fotoğrafı** (`kupur-media-v1`), son **80 tam metin makalesi** (`kupur-articles-v1`) ve Türkçe çevirileri (`localStorage` son 40 tam metin + sınırsız **Küpürlerim**) internet yokken bile açılır; çevrimdışı bantta tek tıkla **Küpürlerimi Aç** kısayolu sunulur.
- **Kısayol & iOS Bildirim Uyumu:** `?tab=...` ve `?view=bookmarks` uygulama kısayolu yönlendirmeleri ile iOS Safari kullanıcıları için Ana Ekrana Ekle bildirim ipucu eklendi.

### `v2.0.4` — France 24 / DW Türkçe Tam Metin Düzeltmesi & Doğrudan Site Çekimi (Sendika.Org, Ekmek ve Gül, Çatlak Zemin, Yeni Yaşam, Yerel)
- **Açık Erişimli Dünya Basını Tam Metin Düzeltmesi:** `fetcher.py`, `FeedEngine.kt`, `ArchiveRecoveryEngine.kt` ve `rss-proxy.js` içine standart tarayıcı navigasyon başlıkları (`Sec-Fetch-*`), UTF-8 Türkçe karakterli URL kodlaması ve otomatik `gzip` çözümü eklendi — **France 24** (`38 paragraf / 5.100+ karakter`) ve **DW Türkçe** (`31 paragraf / 7.100+ karakter`) artık `Kısmi İçerik` yerine doğrudan **`Orijinal Kaynak · Tam Metin`** olarak açılır.
- **"Basın Yansıması" Sorunu Giderildi:** **Çatlak Zemin** doğrudan RSS akışına (`catlakzemin.com/feed/`), **Sendika.Org**, **Ekmek ve Gül**, **Yeni Yaşam** (`yeniyasamgazetesi.com.tr`), **İstanbul Gerçeği** ve **Bursa Muhalif** ise doğrudan site HTML haber çıkarıcısına (`parse_html_listing`) geçirildi; bu kaynaklarda artık gerçek makale bağlantıları, kapak fotoğrafları, özetler ve okuyucuda otomatik tam metin açılır.
- **Okuyucu İyileştirmeleri:** Tekrarlanan `[Kısmi İçerik] Kısmi İçerik` rozeti temizlendi; kısa veya özetsiz tüm haberlerde okuyucu açılır açılmaz tam metin otomatik getirilir.

### `v2.0.3` — Tüm Dünya Basınında "Arşivde Aç" & Gerçek Kısmi İçerik Doğrulaması
- **Tüm Dünya Basınında "Arşivde Aç ↗":** Yalnızca NY Times değil, Financial Times, The Economist, The Guardian, BBC, DW, Al Jazeera, Jacobin vb. tüm Dünya sekmesi haberlerinde okuma ekranında harici **Arşivde Aç ↗** düğmesi aktif edildi.
- **Kısmi İçerik / Tam Metin Doğrulaması:** Financial Times / Economist gibi Wayback önizlemelerindeki kısa giriş ve abonelik tanıtım metinlerinin yanlışlıkla `Tam Metin` görünmesi giderildi; tüm platformlarda (`archive_recovery.py`, `ArchiveRecoveryEngine.kt`, `rss-proxy.js`, `app.js`) 900+ karakter / 4+ paragraf ve HTML paywall işaretçisi kontrolü ile önbellek sürüm yenilemesi (`v2:`) eklendi.

### `v2.0.2` — Okuyucu "Arşivde Aç" Harici Bağlantısı & URL Takip Parametresi Temizliği
- **Kısmi İçerikte "Arşivde Aç ↗" Bağlantısı:** Okuma ekranında yalnızca kısmi içerik veya kısa özet (< 500 karakter / kesilme ibareli / RSS özeti) göründüğünde, takip parametreleri (`utm_*`, `fbclid`, `gclid`, `ref`, `smid`, `#hash`) temizlenmiş harici `archive.is` bağlantısını yeni sekmede açan **Arşivde Aç ↗** düğmesi eklendi.

### `v2.0.1` — TÖP & Alanlar Resmî Bağlantı Denetimi & Platform İkonları
- **Tüm TÖP & Alanlar Bağlantıları Doğrulandı:** TÖP (`tplmslzgrlkprts`, `toplumsal.ozgurluk.partisi`, YouTube, Facebook), El Yazmaları (`elyazmalaricom`, YouTube, Facebook), Mor Dayanışma (`mor_dayanisma`, YouTube, Facebook), Özgürlükçü Gençlik (`ozgurlukcugnclk`, YouTube), Kampüs Cadıları (`kampuscadilari`, `kampus.cadilari`, YouTube), Her Yer Çocuk (`HerYerCocuk`), Ekmek ve Onur (YouTube) ve Yol Erenleri (Instagram, Facebook) bağlantıları denetlenip güncellendi; kırık 404 ve üçüncü parti linkler temizlendi.
- **Platform İkonları:** Alan dizinindeki ve boş durum kartındaki tüm harici kanallara eşleşen platform ikonları eklendi (`target="_blank" rel="noopener noreferrer"`).

### `v2.0.0` — TÖP & Alanlar Resmî Kaynak Mimarisi, Akıllı Arşiv Kurtarma Motoru & Ses/Çeviri İyileştirmeleri
- **TÖP & Alanlar Yalnızca Resmî Kanallar:** Google News / Bing News üçüncü parti aramaları TÖP & Alanlar sekmesinden tamamen kaldırıldı. Yalnızca her alanın doğrulanmış resmî kanalları (`Resmî Web`, `YouTube`, `Telegram`, `Instagram`, `X`, `Facebook`) kabul edilir; eski üçüncü parti önbellek kayıtları otomatik temizlenir; yeni paylaşım olmayan alanlarda üçüncü parti haber yerine doğrudan resmî sosyal medya bağlantılı temiz boş durum gösterilir. *(Sol/Sosyalist, Türkiye, Yerel Basın ve Dünya sekmeleri değişmeden korunur.)*
- **Akıllı Arşiv & Tam Metin Kurtarma Motoru (Windows, Android, Web/PWA):** Özellikle **Dünya** sekmesinde açılan haberlerde 5 aşamalı kurtarma hattı (*Orijinal Kaynak → Wayback Machine CDX Arşivi → Archive.today → RSS Açık Erişim → Dürüst Kısmi İçerik / Erişim Sağlanamadı*) çalışır. Paywall/CAPTCHA asla atlatılmaz; akıllı TTL önbelleği (tam 7 gün, kısmi 24 saat, başarısız 30 dk), başlık/URL uyum doğrulaması, kaynak durum şeridi, çevrimdışı yer imi kaydı, Türkçe çeviri ve `female_3` seslendirme tam uyumludur.
- **Donma Giderimi & Türkçe TTS Telaffuz Düzeltmeleri:** Android'de tam metin çekimi ve çeviri köprüleri arka plan iş parçacıklarına (`translateAsync`, `extractArticleAsync`) taşındı; Türkçe kısaltma (`ABD`, `TBMM`, `TÖP`, `SGK`, `DİSK` vb.) ve yabancı özel isim (`Eisenkot` → `Ayzenkot` vb.) seslendirme kuralları genişletildi.

### `v1.9.2` — Akıllı Editoryal Bildirim Motoru, Clickbait Temizleyici & `InboxStyle`
- **Tık Tuzağı (Clickbait) Okuyucu & Yeniden Başlıklandırıcı:** Cloudflare Worker (`rss-proxy.js`) belirsiz/tık tuzağı manşetleri algılayıp haberin içeriğini okur; boş spekülasyonları eler, önemli haberleri ise **Cloudflare Workers AI (Llama 3.1)** ve yerleşik Türkçe özetleyiciyle net, açıklayıcı manşete dönüştürür.
- **En Çarpıcı 1–3 Manşet + `InboxStyle`:** 87 kaynağın tamamı 15 dakikalık turda puanlanarak farklı kaynaklardan en çarpıcı 1–3 haber seçilir; Android kilit ekranında `InboxStyle` ile madde madde okunabilir biçimde gösterilir (son dakika haberleri beklemeden anında iletilir).
- **Keskin Konu Eşleştirme:** `topics.json` içindeki yanlış eşleşmeye yol açan genel kelimeler (`kongre`, `zam`, `barış`, `çevre`, `belediye` vb.) temizlendi ve 14 birim testiyle doğrulandı.

### `v1.9.1` — Canlı FCM Push Aktivasyonu, Doze-Delici AlarmManager & Uçtan Uca Bildirim İyileştirmeleri
- **Canlı FCM Yüksek Öncelikli Push:** Firebase Cloud Messaging + Cloudflare Worker Cron/KV entegrasyonu doğrulandı; telefon ekranı saatlerce kilitli ve uygulama tamamen kapalıyken dahi seçili konularda anında bildirim gelir.
- **Doze-Delici Yedek + Üretici Kısayolu:** `KupurAlarmReceiver` (`AlarmManager.setAndAllowWhileIdle`) + hızlandırılmış `WorkManager` yedeği ve Honor/Huawei/Xiaomi/Samsung **Arka Plan Başlatma İzni** kısayolu eklendi.
- **Çift Bildirim & Tıklama Düzeltmeleri:** Kotlin ve WebView için tek kanonik `deviceId`, `KupurFirebaseMessagingService` içinde `seen_ids` tekilleştirmesi, FCM aktifken gereksiz yerel taramanın kapatılması, Cloudflare Worker'da tek KV anahtarlı (`state:cron`) dilim bazlama + `fallbackUrls` desteği, `sw.js` `pushsubscriptionchange` ve yeni haber bildirimine tıklayınca otomatik akış yenileyip haberi açma desteği eklendi.

### `v1.9.0` — Hibrit Push (FCM + Web Push VAPID), WorkManager & Tam Güvenlik Sertleştirmesi
- **Kapalı Uygulama Push Mimarisi:** Cloudflare Worker'a (`cloudflare-worker/rss-proxy.js`) 5 dk döner Cron tarayıcısı, KV abonelik/tekilleştirme deposu, RFC 8291 Web Push (VAPID) ve FCM HTTP v1 yüksek öncelikli push gönderici eklendi ([PUSH_SETUP.md](cloudflare-worker/PUSH_SETUP.md)).
- **Android WorkManager + FCM + Tanı Paneli:** Ağır `JobScheduler` yerine hafif RSS-only `KupurSyncWorker` (`WorkManager`), `KupurFirebaseMessagingService`, tek renkli bildirim ikonu (`ic_stat_kupur`), açılışta otomatik konu/kaynak senkronizasyonu, uygulama içi gelen kutusu (`alertInbox`) aktarımı, **5 sn Arka Plan Testi**, pil optimizasyonu ve sistem bildirim ayarları kısayolu eklendi.
- **Web/PWA Push & Offline:** `sw.js` içine `push` ve `notificationclick` dinleyicileri ile çevrimdışı `feeds.json` önbellek eşleştirme düzeltmesi (`ignoreSearch: true`), çevrimdışı uyarı bandı, `fallbackUrls` desteği ve tüm platformlarla uyumlu SHA-1 haber ID tekilleştirmesi eklendi.
- **Güvenlik & Testler:** Cloudflare Worker için sıkı CORS + 80+ kaynak domain beyaz listesi; Python sunucusunda `127.0.0.1` bağlama, SSRF engeli (`is_safe_public_url`) ve doğrulanmış TLS; Android'de `usesCleartextTraffic="false"` + URL şema doğrulaması + `JSONObject.quote()` kaçışı; sabit release keystore CI desteği ve otomatik birim testleri (`tests/test_kupur.py`) eklendi.

### `v1.8.0` — Arka Plan Bildirimleri, Otomatik Güncelleme & Hakkında
- **Android Arka Plan Servisi:** `KupurSyncJobService` (`JobScheduler`) ve `BootReceiver` ile uygulama kapalıyken ve yeniden başlatma sonrası ~15 dakikada bir otomatik akış yenileme, konu bildirimi ve sürüm kontrolü.
- **Windows Arka Plan Ajanı:** `kupur_bg_agent.py` ile pencere kapalıyken de haber güncelleme, yerel Windows 10/11 bildirimleri ve Ayarlar'dan açılıp kapatılabilen başlangıç entegrasyonu.
- **GitHub Otomatik Sürüm Denetimi:** Hem Windows hem Android'de yeni sürüm algılandığında sistem bildirimi, uygulama içi güncelleme çubuğu, Android için doğrudan APK indirme ve Windows için tek tıkla güncelleme (`/api/update/apply`).
- **Hakkında & Geliştirici Künyesi:** Uygulama sürümü, platform bilgisi, manuel **Güncellemeleri Denetle** düğmesi ve resmi logosuyla **El Yazmaları** künyesi.

### `v1.6.0` — Gerçek Site Görselleri & Bağlamsal Fotoğraf Havuzu
- Android `FeedEngine.kt` içine kalıcı önbellekli paralel `og:image` çekicisi eklendi (El Yazmaları, Mor Dayanışma, Özgürlükçü Gençlik, Yol Erenleri vb. tüm sitelerin gerçek kapak görselleri).
- Görselsiz haberler için 8 kategoride 76 farklı yüksek çözünürlüklü telifsiz fotoğraf havuzu baştan derlendi.

### `v1.5.0` — Ağdan Bağımsız Pocket TTS `female_3` & Mobil Düzeltmeler
- Android'de bilgisayarla aynı Wi-Fi'de olma şartı kaldırılarak her ağdan doğrudan çalışan parçalı Pocket TTS `female_3` akışına geçildi.
- Yenileme düğmesi durum satırındaki **Güncelleme** bilgisinin yanına taşındı; mobildeki yatay taşma giderildi.
- GitHub Pages dağıtım iş akışı (`actions/upload-pages-artifact@v4` + ayrı `build` / `deploy` işleri) düzeltildi.

### `v1.4.0` — Yerel Basın Sekmesi, Büyük Mecralar & Konu Bildirimleri
- 16 ilden 25 muhalif yerel basın kaynağıyla yeni **Yerel Basın** sekmesi eklendi.
- **Anadolu Ajansı (AA)**, doğrudan günlük fihristten çeken **Resmî Gazete**, **The New York Times**, **Financial Times** ve **The Economist** eklendi (toplam 87 canlı kaynak).
- 5 grup · 27 konu + özel anahtar kelimelerle **Konu Bildirimleri** (Windows & Android) eklendi.

### `v1.2.0 – v1.2.1` — Hızlı Parçalı TR/EN Tam Metin Seslendirme & Anında Açılış
- Yabancı haberler için İngilizce seslendirme, parçalı akış hızlandırması ve **Tam Metni Dinle** özelliği eklendi.
- Önbellekten anında açılış + arka plan yenileme, HTML karakter kodu (`&#x27;`, `&nbsp;` vb.) temizliği ve HTML5 tam metin çıkarıcı düzeltmesi yapıldı.

### `v1.0.0 – v1.1.0` — İlk Sürüm & Mobil Düzen
- Sol/Sosyalist, Türkiye, Dünya ve özel amblemli TÖP & Alanlar sekmeleri, yüksek kaliteli fotoğraf yükseltici, Türkçe çeviri, Sesli Özet Masası, yerel Windows (`KUPUR.exe`) ve Android (`KUPUR.apk`) sürümleri yayınlandı.

---

<p align="center">
  <a href="https://www.elyazmalari.com">
    <img src="public/icons/elyazmalari-amblem.png" alt="El Yazmaları" width="24" height="24" align="absmiddle" />
  </a>
  &nbsp;<strong>Geliştirici: <a href="https://www.elyazmalari.com">El Yazmaları</a></strong>
</p>
