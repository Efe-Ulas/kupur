# KÜPÜR Arka Plan Push Kurulum Rehberi (Ücretsiz)

KÜPÜR, telefon ekranı kapalıyken ve uygulama tamamen kapatılmışken bile anında konu bildirimi göndermek için **Cloudflare Worker Cron + KV** üzerinden:
- **Web / PWA** için standart **Web Push (VAPID)**
- **Android APK** için **Firebase Cloud Messaging (FCM)** + yerel **WorkManager** yedeğini kullanır.

---

## 1. Cloudflare KV ve Cron Trigger (2 Dakika)

1. Cloudflare Dashboard → **Storage & Databases → Workers KV** → **Create a namespace** → Ad: `KUPUR_PUSH_KV`.
2. **Workers & Pages → `kupur-rss-proxy` → Settings → Bindings → Add → KV Namespace**:
   - Variable name: `KUPUR_PUSH_KV`
   - KV namespace: `KUPUR_PUSH_KV`
3. **Settings → Triggers → Cron Triggers → Add Cron Trigger**:
   - Cron: `*/5 * * * *` (her 5 dakikada 28 kaynak tarar, 15 dakikada tüm 87 kaynak tamamlanır).
4. `cloudflare-worker/rss-proxy.js` dosyasının güncel içeriğini Worker'a yapıştırıp **Deploy** edin.

---

## 2. Web Push (VAPID Anahtarları — 1 Dakika)

Terminalde (veya Node/Python ile) tek seferlik VAPID anahtar çifti üretin:
```bash
npx web-push generate-vapid-keys
```
Cloudflare Dashboard → `kupur-rss-proxy` → **Settings → Variables and Secrets** altına 3 secret ekleyin:
- `VAPID_PUBLIC_KEY` (üretilen Public Key)
- `VAPID_PRIVATE_KEY` (üretilen Private Key)
- `VAPID_SUBJECT` (ör. `mailto:iletisim@elyazmalari.com`)

---

## 3. Android APK için Ücretsiz Firebase Cloud Messaging (FCM — 2 Dakika)

1. [Firebase Console](https://console.firebase.google.com/) → **Add project** (ör. `kupur-app`, Analytics kapalı olabilir — tamamen ücretsiz).
2. Proje içinde **Add app → Android**:
   - Android package name: `com.kupur.app`
   - İndirilen **`google-services.json`** dosyasını `android-app/app/google-services.json` yoluna koyun (GitHub Actions için `GOOGLE_SERVICES_JSON_B64` secret'ı olarak da ekleyebilirsiniz).
3. Firebase Console → **Project Settings → Service accounts → Generate new private key** (JSON dosyasını indirin).
4. İndirilen JSON içeriğinin tamamını Cloudflare Worker'a **`FCM_SERVICE_ACCOUNT_JSON`** adıyla **Secret** olarak ekleyin.
5. `KUPUR.apk` yeniden derlendiğinde FCM otomatik etkinleşir. (`google-services.json` henüz eklenmemişse APK yine sorunsuz derlenir ve hafif `WorkManager` yedeğiyle çalışır.)

---

## 4. Sabit Android Release İmza Anahtarı (APK Güncellemeleri İçin)

Yeni sürümlerin eski kurulumu silmeden doğrudan üzerine yüklenebilmesi için tek seferlik keystore oluşturun:
```bash
keytool -genkey -v -keystore kupur-release.jks -keyalg RSA -keysize 2048 -validity 10000 -alias kupur
```
GitHub Repo → **Settings → Secrets and variables → Actions** altına ekleyin:
- `ANDROID_KEYSTORE_B64` (`kupur-release.jks` dosyasının base64 hali)
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS` (`kupur`)
- `ANDROID_KEY_PASSWORD`
