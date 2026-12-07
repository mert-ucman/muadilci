import { createContext, useContext, useState, useEffect, useRef } from 'react';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  signOut,
  sendPasswordResetEmail,
  confirmPasswordReset,
  verifyPasswordResetCode,
  deleteUser,
  updateProfile,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  EmailAuthProvider,
  sendEmailVerification,
  multiFactor,
  TotpMultiFactorGenerator,
  getMultiFactorResolver,
} from 'firebase/auth';
import {
  doc, getDoc, setDoc, updateDoc, writeBatch, deleteDoc,
  serverTimestamp, collection, query, where, getDocs, onSnapshot, limit,
} from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { auth, db } from '@/lib/firebase';
import { syncPublicPrivacy } from '@/lib/publicProfile';
import { uploadDataURL, deleteImageByUrl } from '@/lib/storage';
import { containsProfanity } from '@/utils/profanity';
import { writeActivityLog, updatePresence } from '@/lib/activityLog';
import { MfaReauthModal } from '@/components/shared/MfaReauthModal';
import { AutoLogoutModal } from '@/components/shared/AutoLogoutModal';
import { useRouter } from '@/contexts/RouterContext';

// 10 dakika hareketsizlik → otomatik çıkış
const INACTIVITY_TIMEOUT_MS = 10 * 60 * 1000;
// localStorage'a yazılan son aktivite anahtarı (tüm sekmeler paylaşır)
const LAST_ACTIVITY_KEY = 'muadilci_last_activity';
// BroadcastChannel mesaj tipi
const ACTIVITY_MSG = 'user_activity';

// Doğrulanmamış hesap yaşam süresi — functions/index.js → cleanupUnverifiedUsers
// ile AYNI olmalı. Süresi dolan doğrulanmamış hesabın oturumu açılamaz (giriş
// yasağı); cron hesabı ≤10 dk içinde zaten siler.
const UNVERIFIED_TTL_MS = 48 * 60 * 60 * 1000;
function isUnverifiedExpired(firebaseUser, provider, role) {
  if (role === 'admin' || role === 'moderator') return false;
  if (provider === 'google.com' || firebaseUser.emailVerified) return false;
  const created = new Date(firebaseUser.metadata?.creationTime || 0).getTime();
  return created > 0 && Date.now() - created >= UNVERIFIED_TTL_MS;
}

const RESERVED_WORDS = [
  'admin', 'mod', 'moderator', 'moderatör', 'muadilci',
  'support', 'destek', 'official', 'resmi', 'sistem',
  'yonetim', 'yönetim', 'staff', 'ekip', 'team', 'root', 'superuser',
];
const USERNAME_RE = /^[a-z0-9_\-]{3,20}$/;

function isReservedUsername(key) {
  return RESERVED_WORDS.some((w) => key.includes(w));
}

function isInvalidUsername(key) {
  return isReservedUsername(key) || containsProfanity(key);
}

const AuthCtx = createContext(null);
const googleProvider = new GoogleAuthProvider();

// Admin/moderatör hesapları kullanıcı adıyla giriş yaparken e-postayı sunucuda
// (PII sızdırmadan) çözen callable. E-postayı yalnızca doğru parolayla döndürür.
const resolveLoginEmailFn = httpsCallable(getFunctions(undefined, 'us-central1'), 'resolveLoginEmail');

export function useAuth() {
  return useContext(AuthCtx);
}

function syncPublicProfile(uid, data) {
  // Hata olsa bile ana akışı engellemesin
  setDoc(doc(db, 'publicProfiles', uid), data, { merge: true }).catch(() => {});
}

async function fetchOrCreateUserDoc(firebaseUser, extraData = {}) {
  const ref = doc(db, 'users', firebaseUser.uid);
  const snap = await getDoc(ref);
  // Hesap admin tarafından silinmişse oturumu kapat
  if (snap.exists() && snap.data().deleted) {
    await signOut(auth);
    return null;
  }
  if (snap.exists()) {
    const d = snap.data();
    // Mevcut kullanıcı için publicProfiles'ı güncel tut
    syncPublicProfile(firebaseUser.uid, { uid: firebaseUser.uid, name: d.name, username: d.username || null, photoURL: d.photoURL || null, role: d.role || 'user' });
    // Gizlilik ayarına göre hakkında / katılım tarihi / favoriler (kapalıysa silinir)
    syncPublicPrivacy(firebaseUser.uid, d).catch(() => {});
    return d;
  }

  const name = extraData.name || firebaseUser.displayName || firebaseUser.email.split('@')[0];
  const userData = {
    uid: firebaseUser.uid,
    name,
    username: extraData.username || null,
    email: firebaseUser.email,
    avatar: firebaseUser.photoURL || name[0].toUpperCase(),
    photoURL: firebaseUser.photoURL || null,
    role: 'user',
    active: true,
    createdAt: serverTimestamp(),
  };
  await setDoc(ref, userData);
  syncPublicProfile(firebaseUser.uid, { uid: firebaseUser.uid, name, username: userData.username, photoURL: userData.photoURL, role: 'user' });
  syncPublicPrivacy(firebaseUser.uid, userData).catch(() => {});
  return userData;
}

export function AuthProvider({ children }) {
  const { navigate } = useRouter();
  const [user, setUser] = useState(undefined); // undefined = loading
  // 10 dk hareketsizlik sonrası otomatik çıkış bildirimi modalı
  const [autoLogoutOpen, setAutoLogoutOpen] = useState(false);
  // Auth ilk tam döngüsünü (onAuthStateChanged + async Firestore fetch) bitirdi mi?
  const [authInitialized, setAuthInitialized] = useState(false);
  // Kullanıcı kendi hesabını silerken otomatik-çıkış listener'ını sustur
  const selfDeletingRef = useRef(false);
  // register() akışı sürerken onAuthStateChanged'in araya girip kullanıcı
  // belgesini eksik veriyle (username: null) oluşturmasını engeller — aksi
  // halde createUserWithEmailAndPassword'ün tetiklediği bu listener ile
  // register()'ın kendi Firestore yazması arasında race condition oluşur.
  const pendingRegistrationRef = useRef(false);
  // İnaktivite timer ref'i
  const inactivityTimerRef = useRef(null);
  // BroadcastChannel: sekmeler arası aktivite senkronizasyonu
  const channelRef = useRef(null);
  // Güncel user'a stale closure olmadan erişmek için ref
  const userRef = useRef(null);
  useEffect(() => { userRef.current = user ?? null; }, [user]);
  // onAuthStateChanged'in birden fazla kez çağrılması (null→user geçişi) durumunda
  // yalnızca en son çağrının authInitialized'ı set etmesini garantiler.
  const authCallbackGenRef = useRef(0);
  // MFA reauth modal'ı: hassas işlem öncesi authenticator kodu toplar
  const [mfaPrompt, setMfaPrompt] = useState({ open: false, error: '', loading: false });
  const mfaPromiseRef = useRef(null); // { resolve, reject, resolver, hint }

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      const gen = ++authCallbackGenRef.current;

      if (!firebaseUser) {
        setUser(null);
        // Hemen ardından bir user callback gelebilir (null→user race); kısa bir
        // mikrotask bekleyip nesli kontrol ederek gereksiz initialized set'ini önle.
        setTimeout(() => {
          if (authCallbackGenRef.current === gen) setAuthInitialized(true);
        }, 0);
        return;
      }
      // register() Firestore belgesini kendi verisiyle (username dahil) yazıyor;
      // bu listener araya girip eksik veriyle üzerine yazmasın.
      if (pendingRegistrationRef.current) return;
      // Token'ı tazele: kullanıcı başka sekmede/cihazda doğruladıysa
      // emailVerified güncel değeri ancak reload sonrası okunabilir
      try { await firebaseUser.reload(); } catch { /* offline vb. */ }
      if (authCallbackGenRef.current !== gen) return; // daha yeni bir callback var
      const fresh = auth.currentUser || firebaseUser;
      const userData = await fetchOrCreateUserDoc(fresh);
      if (authCallbackGenRef.current !== gen) return; // daha yeni bir callback var
      if (!userData) { setUser(null); setAuthInitialized(true); return; } // deleted hesap → çıkış yapıldı
      const provider = fresh.providerData[0]?.providerId || 'password';
      // 48 saat doğrulanmamış → oturum açılamaz (cron hesabı zaten siliyor)
      if (isUnverifiedExpired(fresh, provider, userData.role)) {
        await signOut(auth);
        setUser(null);
        setAuthInitialized(true);
        return;
      }
      // Yeni sekme veya sayfa yenilemesinde inaktivite sayacını sıfırla.
      // Yoksa kullanıcı başka bir browser sekmesinde 10+ dk geçirirse bu sekme
      // eski timestamp'i görüp tüm sekmeleri otomatik logout eder.
      localStorage.setItem(LAST_ACTIVITY_KEY, Date.now().toString());
      setUser({
        ...userData,
        uid: fresh.uid,
        emailVerified: fresh.emailVerified || provider === 'google.com',
        provider,
      });
      setAuthInitialized(true);
    });
    return unsub;
  }, []);

  const loginWithEmail = async (identifier, password) => {
    let email = identifier;
    if (!identifier.includes('@')) {
      const key = identifier.toLowerCase().trim();
      // Normal kullanıcılar: e-posta /usernames belgesinde tutulur, doğrudan oku.
      let resolved = null;
      try {
        const usernameSnap = await getDoc(doc(db, 'usernames', key));
        if (usernameSnap.exists()) resolved = usernameSnap.data().email || null;
      } catch {
        // İzin reddi (ör. /usernames/admin client'tan okunamaz) → sunucu çözümüne düş
      }
      // Admin/moderatör (e-posta usernames'te yok ya da okuma engelli): sunucuda çöz.
      // Cloud Function e-postayı yalnızca parola DOĞRUYSA döndürür (PII oracle önleme).
      // Asıl oturum + MFA akışı aşağıda client tarafında normal şekilde tamamlanır.
      if (!resolved) {
        try {
          const res = await resolveLoginEmailFn({ username: key, password });
          resolved = res?.data?.email || null;
        } catch (e) {
          const code = e?.code || '';
          if (code === 'functions/not-found') {
            const err = new Error('Kullanıcı bulunamadı.');
            err.code = 'auth/user-not-found';
            throw err;
          }
          if (code === 'functions/resource-exhausted') {
            const err = new Error('Çok fazla deneme yapıldı.');
            err.code = 'auth/too-many-requests';
            throw err;
          }
          if (code === 'functions/unavailable' || code === 'functions/deadline-exceeded' || !navigator.onLine) {
            const err = new Error('İnternet bağlantısı yok.');
            err.code = 'auth/network-request-failed';
            throw err;
          }
          // permission-denied (yanlış parola) ve diğer hatalar → kimlik bilgisi hatası
          const err = new Error('E-posta/kullanıcı adı veya şifre hatalı.');
          err.code = 'auth/invalid-credential';
          throw err;
        }
      }
      if (!resolved) {
        const err = new Error('Kullanıcı bulunamadı.');
        err.code = 'auth/user-not-found';
        throw err;
      }
      email = resolved;
    }
    const cred = await signInWithEmailAndPassword(auth, email, password);
    const userData = await fetchOrCreateUserDoc(cred.user);
    const provider = cred.user.providerData[0]?.providerId || 'password';
    // 48 saat doğrulanmamış → giriş yasak (hesap siliniyor)
    if (isUnverifiedExpired(cred.user, provider, userData?.role)) {
      await signOut(auth);
      const err = new Error('Doğrulama süresi (48 saat) doldu. Hesabınız siliniyor; lütfen tekrar üye olun.');
      err.code = 'auth/account-expired';
      throw err;
    }
    localStorage.setItem(LAST_ACTIVITY_KEY, Date.now().toString());
    const u = { ...userData, uid: cred.user.uid };
    writeActivityLog(u, 'login', { method: 'email' });
    updatePresence(u, true);
    setUser({ ...u, emailVerified: cred.user.emailVerified || provider === 'google.com', provider });
  };

  const register = async (name, username, email, password) => {
    const trimmedName = name.trim();
    if (!trimmedName || trimmedName.length < 2 || trimmedName.length > 60) {
      const err = new Error('Ad Soyad 2-60 karakter arasında olmalıdır.');
      err.code = 'invalid-name';
      throw err;
    }
    if (email.length > 100) {
      const err = new Error('E-posta adresi çok uzun.');
      err.code = 'invalid-email';
      throw err;
    }
    const usernameKey = username.toLowerCase().trim();
    // Rezerve / küfürlü kullanıcı adları yasak
    if (isInvalidUsername(usernameKey)) {
      const err = new Error('Bu kullanıcı adı kullanılamaz.');
      err.code = 'username-reserved';
      throw err;
    }
    // Kullanıcı adı müsait mi kontrol et
    const usernameRef = doc(db, 'usernames', usernameKey);
    const usernameSnap = await getDoc(usernameRef);
    if (usernameSnap.exists()) {
      const err = new Error('Bu kullanıcı adı zaten alınmış.');
      err.code = 'username-taken';
      throw err;
    }
    // Firebase Auth kullanıcısı oluştur — bu, onAuthStateChanged'i tetikler,
    // bu yüzden aşağıdaki Firestore yazması bitene kadar o listener'ı durdur.
    pendingRegistrationRef.current = true;
    try {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      await updateProfile(cred.user, { displayName: name });
      // users ve usernames belgelerini batch ile yaz (mail göndermeden ÖNCE,
      // mail hatası kaydı yarıda bırakmasın)
      const userData = {
        uid: cred.user.uid,
        name,
        username: usernameKey,
        email,
        avatar: name[0].toUpperCase(),
        role: 'user',
        active: true,
        createdAt: serverTimestamp(),
      };
      const batch = writeBatch(db);
      batch.set(doc(db, 'users', cred.user.uid), userData);
      batch.set(usernameRef, { uid: cred.user.uid, email });
      await batch.commit();
      syncPublicProfile(cred.user.uid, { uid: cred.user.uid, name, username: usernameKey, photoURL: null, role: 'user' });
      // Doğrulama maili gönder — hata olsa bile kayıt tamamlanmış olur,
      // kullanıcı doğrulama sayfasından "tekrar gönder" diyebilir
      try {
        await sendEmailVerification(cred.user);
      } catch (mailErr) {
        console.error('[register] Doğrulama maili gönderilemedi:', mailErr?.code, mailErr?.message);
      }
      setUser({ ...userData, uid: cred.user.uid });
    } finally {
      pendingRegistrationRef.current = false;
    }
  };

  const checkUsername = async (username) => {
    if (!username || username.length < 3) return null;
    const key = username.toLowerCase().trim();
    if (!USERNAME_RE.test(key) || isInvalidUsername(key)) return false;
    const snap = await getDoc(doc(db, 'usernames', key));
    return !snap.exists(); // true = müsait
  };

  const updateUsername = async (newUsername) => {
    const currentUser = auth.currentUser;
    if (!currentUser) throw new Error('Oturum açık değil.');
    const newKey = newUsername.toLowerCase().trim();
    if (!USERNAME_RE.test(newKey)) {
      const err = new Error('Geçersiz kullanıcı adı.');
      err.code = 'username-invalid';
      throw err;
    }
    if (isInvalidUsername(newKey)) {
      const err = new Error('Bu kullanıcı adı kullanılamaz.');
      err.code = 'username-reserved';
      throw err;
    }
    const oldKey = user?.username;
    if (oldKey === newKey) return;
    // Müsaitlik kontrolü
    const snap = await getDoc(doc(db, 'usernames', newKey));
    if (snap.exists()) {
      const err = new Error('Bu kullanıcı adı zaten alınmış.');
      err.code = 'username-taken';
      throw err;
    }
    // users + usernames batch güncelle
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', currentUser.uid), { username: newKey });
    if (oldKey) batch.delete(doc(db, 'usernames', oldKey));
    // Admin/moderatör e-postası usernames'te saklanmaz (public PII sızıntısını önler)
    const unameData = (user?.role === 'admin' || user?.role === 'moderator')
      ? { uid: currentUser.uid }
      : { uid: currentUser.uid, email: currentUser.email };
    batch.set(doc(db, 'usernames', newKey), unameData);
    await batch.commit();
    // Bu kullanıcıya ait tüm yorumların userName alanını güncelle
    const newUserName = user?.role === 'moderator' ? '@moderatör' : `@${newKey}`;
    const reviewsSnap = await getDocs(
      query(collection(db, 'reviews'), where('userId', '==', currentUser.uid))
    );
    if (!reviewsSnap.empty) {
      const rb = writeBatch(db);
      reviewsSnap.docs.forEach((d) => rb.update(d.ref, { userName: newUserName }));
      await rb.commit();
    }
    syncPublicProfile(currentUser.uid, { username: newKey });
    setUser((prev) => ({ ...prev, username: newKey }));
  };

  const deleteAccount = async (password) => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;
    selfDeletingRef.current = true; // otomatik-çıkış listener'ı karışmasın
    try {
      // 0. Güvenlik: silmeden önce kimlik doğrula (auth/requires-recent-login'i önler)
      const provider = currentUser.providerData[0]?.providerId;
      if (provider === 'google.com') {
        await reauthenticateWithPopup(currentUser, googleProvider);
      } else if (password) {
        const credential = EmailAuthProvider.credential(currentUser.email, password);
        await reauthenticateWithCredential(currentUser, credential);
      }

      // 1. Kullanıcının yorumlarını anonimleştir (yorumlar sitede kalır)
      const reviewsSnap = await getDocs(
        query(collection(db, 'reviews'), where('userId', '==', currentUser.uid))
      );
      const anonymize = {
        userName: 'Silinmiş Kullanıcı',
        userPhotoURL: null,
        userAvatar: '?',
        userId: 'deleted',
        userRole: 'user',
      };
      const reviewDocs = reviewsSnap.docs;
      for (let i = 0; i < reviewDocs.length; i += 490) {
        const chunk = reviewDocs.slice(i, i + 490);
        const b = writeBatch(db);
        chunk.forEach((d) => b.update(d.ref, anonymize));
        await b.commit();
      }

      // 2. users + usernames belgelerini sil (kullanıcı adı tekrar alınabilir olur)
      const batch = writeBatch(db);
      batch.delete(doc(db, 'users', currentUser.uid));
      if (user?.username) batch.delete(doc(db, 'usernames', user.username));
      await batch.commit();

      // 3. Firebase Auth hesabını sil (en son — kimlik gerektiren işlemler bitti)
      await deleteUser(currentUser);
      setUser(null);
    } finally {
      selfDeletingRef.current = false;
    }
  };

  const loginWithGoogle = async () => {
    const cred = await signInWithPopup(auth, googleProvider);
    const userData = await fetchOrCreateUserDoc(cred.user);
    if (!userData) { setUser(null); return; }
    localStorage.setItem(LAST_ACTIVITY_KEY, Date.now().toString());
    const u = { ...userData, uid: cred.user.uid };
    writeActivityLog(u, 'login', { method: 'google' });
    updatePresence(u, true);
    setUser({ ...u, emailVerified: true, provider: 'google.com' });
  };

  // E-posta doğrulama maili gönder
  const sendVerificationEmail = async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;
    await sendEmailVerification(currentUser);
  };

  // Firebase'den güncel emailVerified durumunu çek
  const reloadUser = async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) return false;
    await currentUser.reload();
    const verified = auth.currentUser.emailVerified;
    if (verified) {
      // ID token'ı yenile: sunucu (ör. claimCoupon) email_verified'ı token'dan okur;
      // yenilenmezse doğrulamadan sonra da eski "doğrulanmamış" token gider.
      try { await auth.currentUser.getIdToken(true); } catch { /* bir sonraki yenilemede düzelir */ }
      setUser((prev) => ({ ...prev, emailVerified: true }));
    }
    return verified;
  };

  // ── İnaktivite yönetimi ─────────────────────────────────────────────────────
  // Hareketsizlik nedeniyle oturumu sonlandır: sunucu tarafı çıkış (signOut) +
  // bilgilendirme modalını aç. Kullanıcı modalı kapatınca ana sayfaya yönlenir.
  const performAutoLogout = () => {
    const u = userRef.current;
    if (u) { writeActivityLog(u, 'logout_auto'); updatePresence(u, false); }
    signOut(auth).then(() => setUser(null));
    setAutoLogoutOpen(true);
  };

  const resetInactivityTimer = () => {
    clearTimeout(inactivityTimerRef.current);
    localStorage.setItem(LAST_ACTIVITY_KEY, Date.now().toString());
    inactivityTimerRef.current = setTimeout(performAutoLogout, INACTIVITY_TIMEOUT_MS);
  };

  // Kullanıcı giriş yaptığında / state değiştiğinde inaktivite dinleyicilerini kur
  useEffect(() => {
    if (!user) {
      // Giriş yoksa timer ve dinleyicileri temizle
      clearTimeout(inactivityTimerRef.current);
      if (channelRef.current) { channelRef.current.close(); channelRef.current = null; }
      return;
    }

    // BroadcastChannel: diğer sekmelerden gelen aktivite mesajlarını al
    try {
      channelRef.current = new BroadcastChannel('muadilci_activity');
      channelRef.current.onmessage = (e) => {
        if (e.data === ACTIVITY_MSG) resetInactivityTimer();
      };
    } catch { /* BroadcastChannel desteklenmiyor */ }

    // Sayfa yüklendiğinde mevcut son aktiviteye göre kalan süreyi hesapla
    const stored = localStorage.getItem(LAST_ACTIVITY_KEY);
    if (!stored) {
      // İlk giriş veya temizlenmiş — şimdiden başlat
      localStorage.setItem(LAST_ACTIVITY_KEY, Date.now().toString());
    }
    const lastActivity = stored ? parseInt(stored, 10) : Date.now();
    const elapsed = Date.now() - lastActivity;
    if (elapsed >= INACTIVITY_TIMEOUT_MS) {
      // Zaten süre dolmuş → hemen çıkış
      performAutoLogout();
      return;
    }
    // Kalan süre kadar timer kur
    clearTimeout(inactivityTimerRef.current);
    inactivityTimerRef.current = setTimeout(performAutoLogout, INACTIVITY_TIMEOUT_MS - elapsed);

    // DOM aktivite olayları
    const handleActivity = () => {
      resetInactivityTimer();
      // Diğer sekmelere bildir
      try { channelRef.current?.postMessage(ACTIVITY_MSG); } catch { /* noop */ }
    };

    const events = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll', 'click'];
    events.forEach((ev) => window.addEventListener(ev, handleActivity, { passive: true }));

    return () => {
      clearTimeout(inactivityTimerRef.current);
      events.forEach((ev) => window.removeEventListener(ev, handleActivity));
      if (channelRef.current) { channelRef.current.close(); channelRef.current = null; }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid]);
  // ────────────────────────────────────────────────────────────────────────────

  const logout = () => {
    if (user) {
      writeActivityLog(user, 'logout');
      updatePresence(user, false);
    }
    return signOut(auth).then(() => setUser(null));
  };

  const resetPassword = (email) => sendPasswordResetEmail(auth, email, {
    url: window.location.origin,
  });

  // ── MFA (TOTP / Authenticator app tabanlı, yalnızca admin) ─────────────────
  // TOTP reCAPTCHA gerektirmez — SMS olmadığı için toll-fraud koruması gereksiz.
  // Kurulum: secret üret → QR/secretKey göster → kullanıcı authenticator'a ekler →
  // ürettiği 6 haneli kodu doğrular.
  const startTotpEnrollment = async () => {
    const cu = auth.currentUser;
    if (!cu) throw new Error('Oturum açık değil.');
    const session = await multiFactor(cu).getSession();
    const secret = await TotpMultiFactorGenerator.generateSecret(session);
    const accountName = cu.email || 'admin';
    const qrCodeUrl = secret.generateQrCodeUrl(accountName, 'Muadilci');
    return { secret, qrCodeUrl, secretKey: secret.secretKey };
  };

  const completeTotpEnrollment = async (secret, otp, displayName = 'Authenticator') => {
    const cu = auth.currentUser;
    if (!cu) throw new Error('Oturum açık değil.');
    const assertion = TotpMultiFactorGenerator.assertionForEnrollment(secret, otp);
    await multiFactor(cu).enroll(assertion, displayName);
  };

  const getMfaFactors = () => {
    const cu = auth.currentUser;
    if (!cu) return [];
    return multiFactor(cu).enrolledFactors;
  };

  const unenrollMfa = async (factorUid) => {
    const cu = auth.currentUser;
    if (!cu) throw new Error('Oturum açık değil.');
    const mf = multiFactor(cu);
    const factor = mf.enrolledFactors.find((f) => f.uid === factorUid);
    if (!factor) throw new Error('Faktör bulunamadı.');
    await mf.unenroll(factor);
  };

  // Login sırasında MFA challenge: resolver + TOTP faktör id döndür (SMS yok, reCAPTCHA yok)
  const startTotpLogin = (mfaError) => {
    const resolver = getMultiFactorResolver(auth, mfaError);
    const hint = resolver.hints.find((h) => h.factorId === TotpMultiFactorGenerator.FACTOR_ID) || resolver.hints[0];
    return { resolver, enrollmentId: hint.uid };
  };

  const completeTotpLogin = async (resolver, enrollmentId, otp) => {
    const assertion = TotpMultiFactorGenerator.assertionForSignIn(enrollmentId, otp);
    const cred = await resolver.resolveSignIn(assertion);
    const userData = await fetchOrCreateUserDoc(cred.user);
    if (!userData) { setUser(null); return; }
    const provider = cred.user.providerData[0]?.providerId || 'password';
    localStorage.setItem(LAST_ACTIVITY_KEY, Date.now().toString());
    const u = { ...userData, uid: cred.user.uid };
    writeActivityLog(u, 'login', { method: 'email_totp' });
    updatePresence(u, true);
    setUser({ ...u, emailVerified: cred.user.emailVerified || provider === 'google.com', provider });
  };
  // ────────────────────────────────────────────────────────────────────────────

  const verifyResetCode = (oobCode) => verifyPasswordResetCode(auth, oobCode);
  const confirmReset = (oobCode, newPassword) => confirmPasswordReset(auth, oobCode, newPassword);

  const updateProfilePhoto = async (dataUrl) => {
    const currentUser = auth.currentUser;
    if (!currentUser) throw new Error('Oturum açık değil.');
    // Görseli Storage'a yükle, yalnızca URL'yi Firestore'da sakla
    const url = await uploadDataURL(dataUrl, `users/${currentUser.uid}`);
    const oldUrl = user?.photoURL;
    await updateDoc(doc(db, 'users', currentUser.uid), { photoURL: url });
    syncPublicProfile(currentUser.uid, { photoURL: url });
    setUser((prev) => ({ ...prev, photoURL: url }));
    // Eski fotoğrafı Storage'dan temizle (best-effort)
    if (oldUrl && oldUrl !== url) deleteImageByUrl(oldUrl);
  };

  const deleteProfilePhoto = async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) throw new Error('Oturum açık değil.');
    const oldUrl = user?.photoURL;
    await updateDoc(doc(db, 'users', currentUser.uid), { photoURL: null });
    syncPublicProfile(currentUser.uid, { photoURL: null });
    setUser((prev) => ({ ...prev, photoURL: null }));
    if (oldUrl) deleteImageByUrl(oldUrl);
  };

  // Şifre ile yeniden kimlik doğrula. Hesapta MFA (TOTP) kuruluysa şifre
  // doğrulandıktan sonra authenticator kodu merkezi modal ile toplanır
  // (mfaPromiseRef üzerinden promise köprüsü).
  const reauthenticate = async (password) => {
    const currentUser = auth.currentUser;
    if (!currentUser) throw new Error('Oturum açık değil.');
    const credential = EmailAuthProvider.credential(currentUser.email, password);
    try {
      await reauthenticateWithCredential(currentUser, credential);
    } catch (e) {
      if (e.code !== 'auth/multi-factor-auth-required') throw e; // şifre hatalı vb. → yukarı fırlat
      // Şifre doğru, ikinci faktör gerekiyor → modal'ı aç, kod gelene kadar bekle
      const resolver = getMultiFactorResolver(auth, e);
      const hint = resolver.hints.find((h) => h.factorId === TotpMultiFactorGenerator.FACTOR_ID) || resolver.hints[0];
      await new Promise((resolve, reject) => {
        mfaPromiseRef.current = { resolve, reject, resolver, hint };
        setMfaPrompt({ open: true, error: '', loading: false });
      });
    }
  };

  // Modal "Onayla": girilen kodu doğrula. Yanlışsa modal açık kalır, doğruysa promise çözülür.
  const submitMfaPrompt = async (code) => {
    const ctx = mfaPromiseRef.current;
    if (!ctx) return;
    setMfaPrompt({ open: true, loading: true, error: '' });
    try {
      const assertion = TotpMultiFactorGenerator.assertionForSignIn(ctx.hint.uid, code.trim());
      await ctx.resolver.resolveSignIn(assertion);
      mfaPromiseRef.current = null;
      setMfaPrompt({ open: false, error: '', loading: false });
      ctx.resolve();
    } catch (err) {
      if (err.code === 'auth/invalid-verification-code' || err.code === 'auth/invalid-payload') {
        setMfaPrompt({ open: true, loading: false, error: 'Kod hatalı. Authenticator uygulamasındaki güncel kodu girin.' });
      } else {
        mfaPromiseRef.current = null;
        setMfaPrompt({ open: false, error: '', loading: false });
        ctx.reject(err);
      }
    }
  };

  // Modal "İptal": işlemi iptal et, promise reddedilir.
  const cancelMfaPrompt = () => {
    const ctx = mfaPromiseRef.current;
    mfaPromiseRef.current = null;
    setMfaPrompt({ open: false, error: '', loading: false });
    if (ctx) { const err = new Error('İşlem iptal edildi.'); err.code = 'auth/mfa-cancelled'; ctx.reject(err); }
  };

  // Oturum açık kullanıcının belgesi silinirse / deleted:true olursa anında çıkış yaptır.
  // Rol değişikliğinde state'i ve custom claim token'ını anında günceller.
  useEffect(() => {
    if (!user?.uid) return;
    const ref = doc(db, 'users', user.uid);
    const unsub = onSnapshot(ref, async (snap) => {
      if (selfDeletingRef.current) return; // kendi hesabını silme akışı sürüyor → karışma
      if (!snap.exists() || snap.data().deleted) {
        await signOut(auth);
        setUser(null);
        return;
      }
      const data = snap.data();
      if (data.role !== userRef.current?.role) {
        // Token'ı zorla yenile → Cloud Function'ın set ettiği custom claim'ler JWT'ye geçsin
        try { await auth.currentUser?.getIdToken(true); } catch { /* noop */ }
      }
      // Rol + oyunlaştırma alanlarını (XP/MP/rozet — sunucu yazar) canlı senkronla
      setUser((prev) => {
        if (!prev) return prev;
        const next = {
          ...prev,
          role: data.role ?? prev.role,
          xpTotal: data.xpTotal || 0,
          xpWeekly: data.xpWeekly || 0,
          mp: data.mp || 0,
          badges: data.badges || [],
          approvedReviewCount: data.approvedReviewCount || 0,
          weeklyChampionCount: data.weeklyChampionCount || 0,
          lastWeeklyReward: data.lastWeeklyReward || null,
        };
        const unchanged =
          prev.role === next.role &&
          prev.xpTotal === next.xpTotal && prev.xpWeekly === next.xpWeekly && prev.mp === next.mp &&
          prev.approvedReviewCount === next.approvedReviewCount &&
          prev.weeklyChampionCount === next.weeklyChampionCount &&
          prev.lastWeeklyReward?.weekId === next.lastWeeklyReward?.weekId &&
          (prev.badges || []).join() === next.badges.join();
        return unchanged ? prev : next;
      });
    });
    return () => unsub();
  }, [user?.uid]);

  // Presence heartbeat — 60 sn'de bir lastSeen güncelle
  useEffect(() => {
    if (!user) return;
    updatePresence(user, true);
    const id = setInterval(() => updatePresence(user, true), 60_000);
    const handleUnload = () => updatePresence(user, false);
    window.addEventListener('beforeunload', handleUnload);
    return () => {
      clearInterval(id);
      window.removeEventListener('beforeunload', handleUnload);
    };
  }, [user?.uid]);

  const isAdmin = user?.role === 'admin';
  const isMod = user?.role === 'moderator' || user?.role === 'admin';
  // loading: auth tam olarak başlatılana kadar (ilk async döngü bitmeden) true kalır.
  // Bu, Firebase'in null→user geçişindeki kısa race condition'ı önler.
  const loading = !authInitialized;

  return (
    <AuthCtx.Provider value={{ user, loading, loginWithEmail, register, loginWithGoogle, logout, resetPassword, verifyResetCode, confirmReset, checkUsername, updateUsername, deleteAccount, reauthenticate, updateProfilePhoto, deleteProfilePhoto, sendVerificationEmail, reloadUser, isAdmin, isMod, startTotpEnrollment, completeTotpEnrollment, getMfaFactors, unenrollMfa, startTotpLogin, completeTotpLogin }}>
      {children}
      <MfaReauthModal
        open={mfaPrompt.open}
        error={mfaPrompt.error}
        loading={mfaPrompt.loading}
        onSubmit={submitMfaPrompt}
        onCancel={cancelMfaPrompt}
      />
      <AutoLogoutModal
        open={autoLogoutOpen}
        onClose={() => { setAutoLogoutOpen(false); navigate('/'); }}
      />
    </AuthCtx.Provider>
  );
}
