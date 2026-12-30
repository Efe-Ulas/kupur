# KÜPÜR — Bağımsız Medya Takip Uygulaması (Windows & Android)

**KÜPÜR**, sol/sosyalist yayınları, Türkiye ve Dünya gündemini, bağımsız televizyon kanallarını (İlke TV, KRT TV, Koza TV, TELE1, Halk TV) ve **TÖP & Alanlar** (Toplumsal Özgürlük Partisi, El Yazmaları, Mor Dayanışma, Özgürlükçü Gençlik, Kampüs Cadıları, Her Yer Çocuk) akışını tek uygulamada toplayan, yüksek çözünürlüklü fotoğraflı, Türkçe çevirili ve sesli özet destekli medya takip programıdır.

## Windows Programı (`KUPUR.exe`)

- Klasördeki **`KUPUR.exe`** dosyasına çift tıklamanız yeterlidir.
- Tarayıcı açmadan doğrudan kendi masaüstü penceresinde (WebView2) çalışır; internet üzerinden 40 kaynaktan canlı haberleri, yüksek çözünürlüklü fotoğrafları, Türkçe çeviriyi, tekil/çoklu yapay zekâ özetlerini ve sesli okumayı doğrudan sunar.

## Android Uygulaması (`android-app/` → `KUPUR.apk`)

`android-app/` klasöründe internet üzerinden **doğrudan çalışan** (bilgisayara veya sunucuya bağlı olmadan 40 kaynaktan haber ve çeviri çeken) yerel Kotlin Android projesi hazırdır.

### `KUPUR.apk` Dosyasını Üretme
Bu bilgisayarda Android SDK / Java kurulu olmadığı için iki yol hazırdır:

1. **GitHub Actions ile Tek Tıkla Ücretsiz APK (Önerilen — Bilgisayara SDK kurmadan):**
   - Bu klasörü bir GitHub reposuna yükleyin (`main` dalına).
   - **Actions → Android APK Derle (KUPUR.apk)** iş akışı yaklaşık 2 dakikada otomatik çalışır ve indirilebilir **`KUPUR.apk`** dosyasını hazırlar.
   - `KUPUR.apk` dosyasını Android telefonunuza indirip kurabilirsiniz.
2. **Android Studio ile Yerel Derleme:**
   - Android Studio'da `android-app` klasörünü açıp **Build → Build APK(s)** demeniz yeterlidir.
