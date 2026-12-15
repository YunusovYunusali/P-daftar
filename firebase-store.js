(() => {
  const config = window.QD_FIREBASE_CONFIG;
  const MAX_LEDGER_BYTES = 850 * 1024;
  const OFFLINE_KEY_PREFIX = 'qd-offline-v1';
  let app;
  let auth;
  let db;
  let authPersistencePromise;
  let authReadyPromise;
  let pendingSyncPromise;
  let networkUnavailable = false;

  function isOnline() {
    return (typeof navigator === 'undefined' || navigator.onLine !== false) && !networkUnavailable;
  }

  function localKey(kind, uid, shopId) {
    return `${OFFLINE_KEY_PREFIX}:${kind}:${encodeURIComponent(uid)}${shopId ? `:${encodeURIComponent(shopId)}` : ''}`;
  }

  function dispatchOfflineStatus(status, details) {
    window.dispatchEvent(new CustomEvent('qd-offline-status', {
      detail: Object.assign({ status }, details || {})
    }));
  }

  function readOfflineValue(key) {
    let raw;
    try {
      raw = window.localStorage.getItem(key);
    } catch (error) {
      console.error('Could not read the offline copy from this device:', error);
      throw makeError('Qurilmadagi offline ma’lumotni o‘qib bo‘lmadi.', 500, 'offline/storage-unavailable');
    }
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch (error) {
      console.error('The offline copy on this device is invalid:', error);
      throw makeError('Qurilmada saqlangan offline ma’lumot buzilgan. Ma’lumotni o‘chirmang; yordam so‘rang.', 500, 'offline/cache-corrupt');
    }
  }

  function writeOfflineValue(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      console.error('Could not save an offline copy on this device:', error);
      throw makeError('Qurilmada offline saqlash uchun joy yetmadi yoki xotiraga ruxsat yo‘q.', 507, 'offline/storage-unavailable');
    }
  }

  function cacheProfile(uid, profile) {
    try {
      writeOfflineValue(localKey('profile', uid), profile);
      return true;
    } catch (error) {
      console.error('Offline profile caching failed:', error);
      dispatchOfflineStatus('storage-error');
      return false;
    }
  }

  function ledgerCacheKey(uid, shopId) {
    return localKey('ledger', uid, shopId);
  }

  function pendingLedgerKey(uid, shopId) {
    return localKey('pending-ledger', uid, shopId);
  }

  function cacheLedger(uid, shopId, data, version) {
    try {
      writeOfflineValue(ledgerCacheKey(uid, shopId), { data, version });
      return true;
    } catch (error) {
      console.error('Offline ledger caching failed:', error);
      dispatchOfflineStatus('storage-error');
      return false;
    }
  }

  function isConnectivityError(error) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
    const code = String(error && error.code || '').toLowerCase();
    return code.includes('unavailable')
      || code.includes('deadline-exceeded')
      || code.includes('network-request-failed')
      || /network|offline|failed to fetch/i.test(String(error && error.message || ''));
  }

  function makeError(message, status, code) {
    const error = new Error(message);
    error.status = status;
    error.code = code;
    return error;
  }

  function translateError(error) {
    if (error && error.status) return error;
    const code = String(error && error.code || '');
    if (['auth/invalid-credential', 'auth/user-not-found', 'auth/wrong-password'].includes(code)) {
      return makeError('Login yoki parol noto‘g‘ri.', 401, code);
    }
    if (code === 'auth/operation-not-allowed') {
      return makeError('Firebase’da Email/Password orqali kirishni yoqing.', 503, code);
    }
    if (code === 'auth/weak-password') {
      return makeError('Telefon raqami-parol kamida 6 ta raqamdan iborat bo‘lishi kerak.', 400, code);
    }
    if (code === 'auth/unauthorized-domain') {
      return makeError('Sayt manzilini Firebase Authentication ruxsat etilgan domenlariga qo‘shing.', 403, code);
    }
    if (code === 'auth/too-many-requests') {
      return makeError('Urinishlar ko‘payib ketdi. Birozdan so‘ng qayta urinib ko‘ring.', 429, code);
    }
    if (code === 'permission-denied' || code === 'firestore/permission-denied') {
      return makeError('Firestore ruxsat bermadi. Firebase xavfsizlik qoidalari o‘rnatilganini tekshiring.', 403, code);
    }
    if (code === 'unavailable' || code === 'auth/network-request-failed') {
      return makeError('Firebase bilan aloqa yo‘q. Internetni tekshirib qayta urinib ko‘ring.', 503, code);
    }
    return makeError(error && error.message || 'Firebase so‘rovni bajara olmadi.', 500, code);
  }

  function ensureReady() {
    if (!auth || !db) {
      throw makeError(
        'Firebase sozlamalari to‘ldirilmagan. firebase-config.js faylini Firebase Web ilovasi sozlamalari bilan yangilang.',
        503,
        'firebase/not-configured'
      );
    }
  }

  function normalizePhone(phone) {
    return String(phone || '').replace(/\D/g, '');
  }

  function normalizeLogin(login) {
    return String(login || '').trim();
  }

  function loginEmail(login) {
    return `${login}@${config.projectId}.firebaseapp.com`;
  }

  function createLoginCode() {
    const value = new Uint32Array(1);
    window.crypto.getRandomValues(value);
    return String(10000 + (value[0] % 90000));
  }

  function defaultShopData(shopName) {
    return {
      shopName,
      shopPhone: '',
      smsOverdueTemplate: "Hurmatli {name}, \"{shop}\" do'konidagi {amount} miqdordagi qarzingiz muddatiga amal qilinmagan.{dueDate} Iltimos, qarzni imkon qadar tezroq yopishga e'tibor qarating.{shopPhone} Rahmat!",
      smsDueTemplate: "Assalomu alaykum, {name}. {shop} do'konidan joriy qarz qoldig'ingiz: {amount}.{dueDate} Imkon bo'lganda belgilangan muddatda to'lab qo'yishingizni so'raymiz.{shopPhone} Rahmat!",
      customers: []
    };
  }

  function validateLedgerData(data) {
    return Boolean(data && typeof data === 'object' && !Array.isArray(data) && Array.isArray(data.customers));
  }

  function validateLedgerSize(data) {
    const size = new TextEncoder().encode(JSON.stringify(data)).length;
    if (size > MAX_LEDGER_BYTES) {
      throw makeError('Daftar hajmi Firestore chegarasiga yaqinlashdi. Eski ma’lumotlarni Excel fayliga saqlab, daftarni kichraytiring.', 413, 'firestore/ledger-too-large');
    }
  }

  function waitForAuth() {
    if (!authReadyPromise) {
      authReadyPromise = (async () => {
        await waitForLocalPersistence();
        return new Promise((resolve, reject) => {
          let unsubscribe = () => {};
          unsubscribe = auth.onAuthStateChanged(
            user => {
              unsubscribe();
              resolve(user);
            },
            error => {
              unsubscribe();
              reject(error);
            }
          );
        });
      })();
    }
    return authReadyPromise;
  }

  async function waitForLocalPersistence() {
    try {
      await authPersistencePromise;
    } catch (error) {
      throw translateError(error);
    }
  }

  async function getProfile(uid) {
    const key = localKey('profile', uid);
    const cachedProfile = readOfflineValue(key);
    if (!isOnline()) {
      if (cachedProfile) return cachedProfile;
      throw makeError('Offline kirish uchun avval shu qurilmada internet orqali tizimga kiring.', 503, 'offline/profile-not-cached');
    }
    try {
      const snapshot = await db.collection('users').doc(uid).get();
      if (!snapshot.exists) return null;
      const profile = snapshot.data();
      cacheProfile(uid, profile);
      return profile;
    } catch (error) {
      if (cachedProfile && isConnectivityError(error)) return cachedProfile;
      throw error;
    }
  }

  async function getCurrentUser() {
    ensureReady();
    await waitForAuth();
    const authUser = auth.currentUser;
    if (!authUser) throw makeError('Tizimga qayta kiring.', 401, 'auth/unauthenticated');
    const profile = await getProfile(authUser.uid);
    if (!profile || !profile.active) {
      await auth.signOut();
      throw makeError('Hisob faol emas. Do‘kon egasiga murojaat qiling.', 401, 'auth/account-disabled');
    }
    return { authUser, profile };
  }

  function publicUser(profile) {
    return {
      id: profile.uid,
      login: profile.loginCode,
      name: profile.name,
      role: profile.role
    };
  }

  async function getSession() {
    ensureReady();
    await waitForAuth();
    const authUser = auth.currentUser;
    if (!authUser) return { authenticated: false };
    try {
      const cachedProfile = readOfflineValue(localKey('profile', authUser.uid));
      if (cachedProfile && cachedProfile.active) {
        return { authenticated: true, user: publicUser(cachedProfile) };
      }
      const profile = await getProfile(authUser.uid);
      if (!profile || !profile.active) {
        await auth.signOut();
        return { authenticated: false };
      }
      return { authenticated: true, user: publicUser(profile) };
    } catch (error) {
      throw translateError(error);
    }
  }

  async function signIn(login, password) {
    ensureReady();
    if (!isOnline()) {
      throw makeError('Yangi kirish uchun internet kerak. Offline rejimda faqat avval shu qurilmada kirilgan hisob ishlaydi.', 503, 'offline/sign-in-required');
    }
    const code = normalizeLogin(login);
    const phone = normalizePhone(password);
    if (!/^\d{5}$/.test(code) || phone.length < 9 || phone.length > 15) {
      throw makeError('5 xonali login va to‘g‘ri telefon raqamini kiriting.', 400, 'auth/invalid-input');
    }
    try {
      await waitForLocalPersistence();
      const credential = await auth.signInWithEmailAndPassword(loginEmail(code), phone);
      const profile = await getProfile(credential.user.uid);
      if (!profile || !profile.active) {
        await auth.signOut();
        throw makeError('Hisob faol emas yoki ro‘yxatdan o‘tish yakunlanmagan.', 401, 'auth/account-disabled');
      }
      return publicUser(profile);
    } catch (error) {
      throw translateError(error);
    }
  }

  async function registerShop({ name, phone, shopName, data }) {
    ensureReady();
    await waitForLocalPersistence();
    const ownerName = String(name || '').trim();
    const storeName = String(shopName || '').trim();
    const phoneDigits = normalizePhone(phone);
    if (!ownerName || !storeName || phoneDigits.length < 9 || phoneDigits.length > 15 || !validateLedgerData(data)) {
      throw makeError('Do‘kon nomi, ism, to‘g‘ri telefon raqami va daftar ma’lumotlari talab qilinadi.', 400, 'auth/invalid-input');
    }

    for (let attempt = 0; attempt < 10; attempt++) {
      const loginCode = createLoginCode();
      let credential;
      try {
        credential = await auth.createUserWithEmailAndPassword(loginEmail(loginCode), phoneDigits);
      } catch (error) {
        if (error.code === 'auth/email-already-in-use') continue;
        throw translateError(error);
      }

      const shopRef = db.collection('shops').doc();
      const userRef = db.collection('users').doc(credential.user.uid);
      const registrationRef = db.collection('system').doc('registration');
      let createdData;
      try {
        createdData = await db.runTransaction(async transaction => {
          const registration = await transaction.get(registrationRef);
          const initialData = registration.exists
            ? defaultShopData(storeName)
            : { ...data, shopName: storeName };
          validateLedgerSize(initialData);
          const profile = {
            uid: credential.user.uid,
            shopId: shopRef.id,
            loginCode,
            name: ownerName,
            phone: phoneDigits,
            role: 'owner',
            active: true,
            createdAt: Date.now()
          };
          transaction.set(shopRef, {
            ownerUid: credential.user.uid,
            data: initialData,
            version: 1,
            createdAt: Date.now()
          });
          transaction.set(userRef, profile);
          if (!registration.exists) {
            transaction.set(registrationRef, { createdAt: Date.now() });
          }
          return { profile, data: initialData };
        });
        return {
          user: publicUser(createdData.profile),
          data: createdData.data,
          version: 1
        };
      } catch (error) {
        try {
          await credential.user.delete();
        } catch (deleteError) {
          console.error('Could not remove incomplete Firebase Authentication account:', deleteError);
          throw makeError('Do‘kon yaratishda xatolik yuz berdi. Yordam uchun loyiha egasiga murojaat qiling.', 500, 'auth/cleanup-failed');
        }
        throw translateError(error);
      }
    }
    throw makeError('Yangi login yaratib bo‘lmadi. Qayta urinib ko‘ring.', 503, 'auth/login-code-exhausted');
  }

  async function loadLedger() {
    const { authUser, profile } = await getCurrentUser();
    const cacheKey = ledgerCacheKey(authUser.uid, profile.shopId);
    let pending = readOfflineValue(pendingLedgerKey(authUser.uid, profile.shopId));
    if (pending && isOnline() && !pending.conflict) {
      await syncPendingLedger(authUser, profile);
      pending = readOfflineValue(pendingLedgerKey(authUser.uid, profile.shopId));
    }
    if (pending) {
      dispatchOfflineStatus(pending.conflict ? 'conflict' : 'pending');
      return {
        user: publicUser(profile),
        data: pending.data,
        version: Number(pending.localVersion),
        pending: true,
        conflict: Boolean(pending.conflict),
        offline: !isOnline()
      };
    }

    if (!isOnline()) {
      const cached = readOfflineValue(cacheKey);
      if (!cached) {
        throw makeError('Bu qurilmada daftar nusxasi yo‘q. Internet bor paytda kirib, daftarni bir marta yuklab oling.', 503, 'offline/ledger-not-cached');
      }
      dispatchOfflineStatus('offline');
      return { user: publicUser(profile), data: cached.data, version: Number(cached.version), offline: true };
    }

    try {
      const snapshot = await db.collection('shops').doc(profile.shopId).get();
      if (!snapshot.exists) throw makeError('Do‘kon ma’lumoti topilmadi.', 404, 'firestore/shop-not-found');
      const shop = snapshot.data();
      const version = Number(shop.version);
      const cached = cacheLedger(authUser.uid, profile.shopId, shop.data, version);
      dispatchOfflineStatus(cached ? 'online' : 'storage-error');
      return { user: publicUser(profile), data: shop.data, version };
    } catch (error) {
      if (!isConnectivityError(error)) throw error;
      const cached = readOfflineValue(cacheKey);
      if (!cached) throw makeError('Internet bilan aloqa yo‘q va bu qurilmada daftar nusxasi saqlanmagan.', 503, 'offline/ledger-not-cached');
      dispatchOfflineStatus('offline');
      return { user: publicUser(profile), data: cached.data, version: Number(cached.version), offline: true };
    }
  }

  function queueOfflineLedger(authUser, profile, data, version, previous) {
    if (previous && Number(previous.localVersion) !== Number(version)) {
      throw makeError('Offline daftar versiyasi mos kelmadi. Ma’lumot yo‘qolmasligi uchun sahifani yangilang.', 409, 'offline/version-conflict');
    }
    const queued = {
      baseVersion: previous ? Number(previous.baseVersion) : Number(version),
      localVersion: Number(version) + 1,
      data,
      conflict: Boolean(previous && previous.conflict)
    };
    writeOfflineValue(pendingLedgerKey(authUser.uid, profile.shopId), queued);
    cacheLedger(authUser.uid, profile.shopId, data, queued.localVersion);
    dispatchOfflineStatus(queued.conflict ? 'conflict' : 'pending');
    return { version: queued.localVersion, pending: true, conflict: queued.conflict };
  }

  async function commitLedgerToCloud(shopId, data, version) {
    const shopRef = db.collection('shops').doc(shopId);
    let result;
    await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(shopRef);
      if (!snapshot.exists) throw makeError('Do‘kon ma’lumoti topilmadi.', 404, 'firestore/shop-not-found');
      const currentVersion = Number(snapshot.get('version'));
      if (currentVersion !== Number(version)) {
        throw makeError('Daftar boshqa foydalanuvchi tomonidan yangilangan. Sahifani yangilab qayta urinib ko‘ring.', 409, 'firestore/version-conflict');
      }
      result = { version: currentVersion + 1 };
      transaction.update(shopRef, { data, version: result.version });
    });
    return result;
  }

  async function syncPendingLedger(authUser, profile) {
    if (!isOnline() || pendingSyncPromise) return pendingSyncPromise;
    pendingSyncPromise = (async () => {
      const key = pendingLedgerKey(authUser.uid, profile.shopId);
      const pending = readOfflineValue(key);
      if (!pending) {
        dispatchOfflineStatus('online');
        return null;
      }
      if (pending.conflict) {
        dispatchOfflineStatus('conflict');
        return { pending: true, conflict: true };
      }

      dispatchOfflineStatus('syncing');
      try {
        const shopRef = db.collection('shops').doc(profile.shopId);
        let version;
        await db.runTransaction(async transaction => {
          const snapshot = await transaction.get(shopRef);
          if (!snapshot.exists) throw makeError('Do‘kon ma’lumoti topilmadi.', 404, 'firestore/shop-not-found');
          const currentVersion = Number(snapshot.get('version'));
          if (currentVersion !== Number(pending.baseVersion)) {
            const currentData = snapshot.get('data');
            const alreadySynced = currentVersion === Number(pending.baseVersion) + 1
              && JSON.stringify(currentData) === JSON.stringify(pending.data);
            if (alreadySynced) {
              version = currentVersion;
              return;
            }
            throw makeError('Offline paytda boshqa qurilmada daftar o‘zgargan. Bu qurilmadagi nusxa saqlandi, lekin avtomatik birlashtirilmadi.', 409, 'offline/cloud-conflict');
          }
          version = currentVersion + 1;
          transaction.update(shopRef, { data: pending.data, version });
        });

        const latestPending = readOfflineValue(key);
        const changedDuringSync = latestPending
          && (Number(latestPending.localVersion) !== Number(pending.localVersion)
            || JSON.stringify(latestPending.data) !== JSON.stringify(pending.data));
        if (changedDuringSync && !latestPending.conflict
          && Number(latestPending.baseVersion) === Number(pending.baseVersion)) {
          latestPending.baseVersion = version;
          writeOfflineValue(key, latestPending);
          cacheLedger(authUser.uid, profile.shopId, latestPending.data, latestPending.localVersion);
          dispatchOfflineStatus('pending');
          return { version, pending: true };
        }
        if (changedDuringSync) {
          latestPending.conflict = true;
          writeOfflineValue(key, latestPending);
          dispatchOfflineStatus('conflict');
          return { version, pending: true, conflict: true };
        }

        const cached = cacheLedger(authUser.uid, profile.shopId, pending.data, version);
        if (!cached) return { version, pending: true };
        window.localStorage.removeItem(key);
        dispatchOfflineStatus('synced', { version });
        return { version, pending: false };
      } catch (error) {
        if (error.code === 'offline/cloud-conflict') {
          pending.conflict = true;
          writeOfflineValue(key, pending);
          dispatchOfflineStatus('conflict');
        } else if (isConnectivityError(error)) {
          dispatchOfflineStatus('pending');
        } else {
          console.error('Offline changes could not be synchronized:', error);
          dispatchOfflineStatus('sync-error');
        }
        return { pending: true, conflict: Boolean(pending.conflict), error };
      }
    })();

    try {
      return await pendingSyncPromise;
    } finally {
      pendingSyncPromise = null;
    }
  }

  async function saveLedger(data, version) {
    const { authUser, profile } = await getCurrentUser();
    if (!validateLedgerData(data) || !Number.isSafeInteger(Number(version))) {
      throw makeError('Saqlanadigan ma’lumot formati noto‘g‘ri.', 400, 'firestore/invalid-data');
    }
    validateLedgerSize(data);

    const pendingKey = pendingLedgerKey(authUser.uid, profile.shopId);
    const pending = readOfflineValue(pendingKey);
    if (pending || !isOnline()) {
      const queued = queueOfflineLedger(authUser, profile, data, version, pending);
      if (!isOnline() || queued.conflict) return queued;
      await syncPendingLedger(authUser, profile);
      let remaining = readOfflineValue(pendingKey);
      if (remaining && !remaining.conflict && isOnline()) {
        await syncPendingLedger(authUser, profile);
        remaining = readOfflineValue(pendingKey);
      }
      if (remaining) return { version: Number(remaining.localVersion), pending: true, conflict: Boolean(remaining.conflict) };
      const cached = readOfflineValue(ledgerCacheKey(authUser.uid, profile.shopId));
      return { version: Number(cached.version), pending: false };
    }

    try {
      const result = await commitLedgerToCloud(profile.shopId, data, version);
      const cached = cacheLedger(authUser.uid, profile.shopId, data, result.version);
      dispatchOfflineStatus(cached ? 'online' : 'storage-error');
      return result;
    } catch (error) {
      if (!isConnectivityError(error)) throw error;
      const queued = queueOfflineLedger(authUser, profile, data, version, null);
      if (!isOnline()) return queued;
      await syncPendingLedger(authUser, profile);
      const remaining = readOfflineValue(pendingKey);
      if (remaining) return { version: Number(remaining.localVersion), pending: true, conflict: Boolean(remaining.conflict) };
      const cached = readOfflineValue(ledgerCacheKey(authUser.uid, profile.shopId));
      return { version: Number(cached.version), pending: false };
    }
  }

  async function listHelpers() {
    const { profile } = await getCurrentUser();
    if (profile.role !== 'owner') throw makeError('Bu amalni faqat do‘kon egasi bajarishi mumkin.', 403, 'auth/owner-required');
    const snapshot = await db.collection('users').where('shopId', '==', profile.shopId).get();
    const helpers = snapshot.docs
      .map(document => document.data())
      .filter(user => user.role === 'helper')
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(user => ({
        id: user.uid,
        login: user.loginCode,
        name: user.name,
        phone: user.phone,
        active: user.active
      }));
    return { helpers };
  }

  async function createHelper({ name, phone }) {
    const { profile } = await getCurrentUser();
    if (profile.role !== 'owner') throw makeError('Bu amalni faqat do‘kon egasi bajarishi mumkin.', 403, 'auth/owner-required');
    const helperName = String(name || '').trim();
    const phoneDigits = normalizePhone(phone);
    if (!helperName || phoneDigits.length < 9 || phoneDigits.length > 15) {
      throw makeError('Yordamchi ismi va to‘g‘ri telefon raqami talab qilinadi.', 400, 'auth/invalid-input');
    }

    const helperApp = firebase.initializeApp(app.options, `helper-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const helperAuth = helperApp.auth();
    let credential;
    let loginCode;
    try {
      for (let attempt = 0; attempt < 10; attempt++) {
        loginCode = createLoginCode();
        try {
          credential = await helperAuth.createUserWithEmailAndPassword(loginEmail(loginCode), phoneDigits);
          break;
        } catch (error) {
          if (error.code !== 'auth/email-already-in-use') throw translateError(error);
        }
      }
      if (!credential) throw makeError('Yangi login yaratib bo‘lmadi. Qayta urinib ko‘ring.', 503, 'auth/login-code-exhausted');

      const helper = {
        uid: credential.user.uid,
        shopId: profile.shopId,
        loginCode,
        name: helperName,
        phone: phoneDigits,
        role: 'helper',
        active: true,
        createdAt: Date.now()
      };
      try {
        await db.collection('users').doc(helper.uid).set(helper);
      } catch (error) {
        try {
          await credential.user.delete();
        } catch (deleteError) {
          console.error('Could not remove incomplete helper account:', deleteError);
          throw makeError('Yordamchi profilini saqlashda xatolik yuz berdi; hisobni tozalashda yordam kerak.', 500, 'auth/cleanup-failed');
        }
        throw error;
      }
      return {
        helper: {
          id: helper.uid,
          login: helper.loginCode,
          name: helper.name,
          phone: helper.phone,
          active: helper.active
        },
        password: phoneDigits
      };
    } finally {
      await helperAuth.signOut();
      await helperApp.delete();
    }
  }

  async function setHelperActive(uid, active) {
    const { profile } = await getCurrentUser();
    if (profile.role !== 'owner') throw makeError('Bu amalni faqat do‘kon egasi bajarishi mumkin.', 403, 'auth/owner-required');
    if (typeof active !== 'boolean') throw makeError('Yordamchi hisobining holati noto‘g‘ri.', 400, 'firestore/invalid-data');
    const helperRef = db.collection('users').doc(uid);
    const snapshot = await helperRef.get();
    if (!snapshot.exists) throw makeError('Yordamchi topilmadi.', 404, 'firestore/helper-not-found');
    const helper = snapshot.data();
    if (helper.shopId !== profile.shopId || helper.role !== 'helper') {
      throw makeError('Yordamchi topilmadi.', 404, 'firestore/helper-not-found');
    }
    await helperRef.update({ active: Boolean(active) });
    return { helper: { id: helper.uid, active: Boolean(active) } };
  }

  async function syncPendingForCurrentUser() {
    if (!auth || !isOnline()) return;
    await waitForAuth();
    const authUser = auth.currentUser;
    if (!authUser) return;
    const profile = await getProfile(authUser.uid);
    if (!profile || !profile.active) {
      dispatchOfflineStatus('sync-error', {
        message: 'Hisob faol emas; offline nusxa shu qurilmada saqlangan, lekin Firebase’ga yuborilmadi.'
      });
      return;
    }
    await syncPendingLedger(authUser, profile);
  }

  async function request(url, options) {
    ensureReady();
    const method = String(options.method || 'GET').toUpperCase();
    const path = new URL(url, window.location.href).pathname;
    try {
      if (path === '/api/session' && method === 'GET') return await getSession();
      if (path === '/api/logout' && method === 'POST') {
        await auth.signOut();
        return null;
      }
      if (path === '/api/data' && method === 'GET') return await loadLedger();
      if (path === '/api/data' && method === 'PUT') {
        return await saveLedger(options.body && options.body.data, options.body && options.body.version);
      }
      if (path === '/api/helpers' && method === 'GET') return await listHelpers();
      if (path === '/api/helpers' && method === 'POST') return await createHelper(options.body || {});
      const helperMatch = path.match(/^\/api\/helpers\/([^/]+)$/);
      if (helperMatch && method === 'PATCH') {
        return await setHelperActive(decodeURIComponent(helperMatch[1]), options.body && options.body.active);
      }
      throw makeError('So‘rov topilmadi.', 404, 'api/not-found');
    } catch (error) {
      throw translateError(error);
    }
  }

  try {
    if (!window.firebase || !config ||
        !config.apiKey || config.apiKey.startsWith('PASTE_') ||
        !config.authDomain || !config.projectId ||
        !config.appId || config.appId.startsWith('PASTE_')) {
      throw new Error('Firebase Web ilovasi sozlamalari to‘ldirilmagan.');
    }
    app = firebase.initializeApp(config);
    auth = app.auth();
    authPersistencePromise = auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL);
    authPersistencePromise.catch(error => {
      console.error('Could not enable persistent sign-in:', error);
    });
    db = app.firestore();
    window.addEventListener('offline', () => {
      networkUnavailable = true;
    });
    window.addEventListener('online', () => {
      networkUnavailable = false;
      syncPendingForCurrentUser().catch(error => {
        console.error('Could not start offline synchronization:', error);
        dispatchOfflineStatus('sync-error');
      });
    });
  } catch (error) {
    console.error('Firebase initialization failed:', error);
    window.qdStoreError = error;
  }

  window.qdStore = {
    request,
    signIn,
    registerShop,
    getSession,
    translateError
  };
})();
