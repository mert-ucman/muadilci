import { initializeApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';
import { getAuth, setPersistence, browserLocalPersistence, connectAuthEmulator } from 'firebase/auth';
import { getFirestore, connectFirestoreEmulator } from 'firebase/firestore';
import { getStorage, connectStorageEmulator } from 'firebase/storage';
import { getFunctions, connectFunctionsEmulator } from 'firebase/functions';
import { getAnalytics } from 'firebase/analytics';

// Yerel test: .env.local → VITE_USE_EMULATORS=true ise site CANLI Firebase yerine
// bilgisayardaki emulator'lara bağlanır (firebase emulators:start). Yalnızca DEV'de.
export const USE_EMULATORS = import.meta.env.DEV && import.meta.env.VITE_USE_EMULATORS === 'true';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
};

const app = initializeApp(firebaseConfig);

// ── App Check (bot / otomasyon / maliyet saldırısı koruması) ─────────────────
// Her isteğe "bu gerçekten bizim sitemizden geliyor" kanıtı (reCAPTCHA v3 token)
// ekler. Firestore, Storage ve callable fonksiyonlar App Check zorunlu kılındığında
// bu token olmadan gelen doğrudan SDK / script isteklerini reddeder.
// Diğer servislerden (auth, db...) ÖNCE başlatılır ki ilk istekler de token taşısın.
if (import.meta.env.DEV) {
  // Yerel geliştirmede gerçek reCAPTCHA yerine debug token kullanılır. İlk çalıştırmada
  // konsola basılan token'ı Firebase Console → App Check → Apps → Debug tokens'a ekle.
  // Alternatif: sabit bir token'ı VITE_FIREBASE_APPCHECK_DEBUG_TOKEN ile ver.
  self.FIREBASE_APPCHECK_DEBUG_TOKEN =
    import.meta.env.VITE_FIREBASE_APPCHECK_DEBUG_TOKEN || true;
}

const appCheckSiteKey = import.meta.env.VITE_FIREBASE_APPCHECK_SITE_KEY;
// Emulator'da App Check kullanılmaz (emulator token doğrulamaz)
if (appCheckSiteKey && !USE_EMULATORS) {
  initializeAppCheck(app, {
    provider: new ReCaptchaV3Provider(appCheckSiteKey),
    isTokenAutoRefreshEnabled: true,
  });
} else if (import.meta.env.PROD) {
  // Anahtar yoksa App Check sessizce devre dışı kalır; prod build'de uyarı ver.
  console.warn('[App Check] VITE_FIREBASE_APPCHECK_SITE_KEY tanımlı değil — App Check devre dışı.');
}

export const auth = getAuth(app);
// Oturum localStorage'da saklanır — yeni sekmelerde de aktif kalır
// (10 dk hareketsizlik uyarısı AuthContext üzerinden yönetilir)
setPersistence(auth, browserLocalPersistence);
export const db = getFirestore(app);
export const storage = getStorage(app);
export const analytics = getAnalytics(app);

if (USE_EMULATORS) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  connectStorageEmulator(storage, '127.0.0.1', 9199);
  // Tüm callable'lar getFunctions(undefined, 'us-central1') ile aynı örneği kullanır
  connectFunctionsEmulator(getFunctions(app, 'us-central1'), '127.0.0.1', 5001);
  console.info('[Firebase] EMULATOR modu — canlı veriye bağlanılmıyor.');
}
