const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'firebase-store.js'), 'utf8');

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function createHarness(shared) {
  const collections = shared ? shared.collections : {
    users: new Map(),
    shops: new Map()
  };
  const storage = shared ? shared.storage : new Map();
  const profile = {
    uid: 'owner-1',
    shopId: 'shop-1',
    loginCode: '12345',
    name: 'Do‘kon egasi',
    phone: '998901234567',
    role: 'owner',
    active: true,
    createdAt: 1
  };
  if (!shared) {
    const originalData = { shopName: 'Sinov', customers: [] };
    collections.users.set(profile.uid, profile);
    collections.shops.set(profile.shopId, {
      ownerUid: profile.uid,
      data: originalData,
      version: 4,
      createdAt: 1
    });
  }

  const listeners = new Map();
  let profileReads = 0;
  const localStorage = {
    getItem(key) {
      return storage.has(key) ? storage.get(key) : null;
    },
    setItem(key, value) {
      storage.set(key, String(value));
    },
    removeItem(key) {
      storage.delete(key);
    }
  };
  const navigator = { onLine: true };
  const window = {
    QD_FIREBASE_CONFIG: {
      apiKey: 'test-key',
      authDomain: 'test.firebaseapp.com',
      projectId: 'test',
      appId: 'test-app'
    },
    localStorage,
    crypto: { getRandomValues: values => values },
    location: { href: 'https://test.example/ledger.html' },
    addEventListener(type, callback) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(callback);
    },
    dispatchEvent(event) {
      for (const callback of listeners.get(event.type) || []) callback(event);
    }
  };

  const authUser = { uid: profile.uid };
  const auth = {
    currentUser: authUser,
    onAuthStateChanged(callback) {
      queueMicrotask(() => callback(this.currentUser));
      return () => {};
    },
    async signOut() {
      this.currentUser = null;
    },
    async setPersistence(persistence) {
      this.persistence = persistence;
    },
    async signInWithEmailAndPassword() {
      return { user: authUser };
    }
  };

  function makeSnapshot(collection, id) {
    const value = collections[collection].get(id);
    return {
      exists: Boolean(value),
      data: () => clone(value),
      get: key => value && value[key]
    };
  }

  function makeReference(collection, id) {
    return {
      collection,
      id,
      get: async () => {
        if (collection === 'users') profileReads++;
        return makeSnapshot(collection, id);
      },
      async set(value) {
        collections[collection].set(id, clone(value));
      },
      async update(patch) {
        collections[collection].set(id, { ...collections[collection].get(id), ...clone(patch) });
      }
    };
  }

  const db = {
    collection(name) {
      return {
        doc(id) {
          return makeReference(name, id);
        },
        where() {
          return { get: async () => ({ docs: [] }) };
        }
      };
    },
    async runTransaction(callback) {
      const updates = [];
      const transaction = {
        get: async reference => makeSnapshot(reference.collection, reference.id),
        update(reference, patch) {
          updates.push({ reference, patch: clone(patch) });
        },
        set(reference, value) {
          updates.push({ reference, value: clone(value) });
        }
      };
      const result = await callback(transaction);
      for (const update of updates) {
        if (update.value) {
          collections[update.reference.collection].set(update.reference.id, update.value);
        } else {
          await update.reference.update(update.patch);
        }
      }
      return result;
    }
  };

  const firebase = {
    auth: { Auth: { Persistence: { LOCAL: 'local' } } },
    initializeApp(config) {
      return {
        options: config,
        auth: () => auth,
        firestore: () => db,
        async delete() {}
      };
    }
  };
  window.firebase = firebase;

  class TestCustomEvent {
    constructor(type, options) {
      this.type = type;
      this.detail = options && options.detail;
    }
  }

  const context = {
    window,
    navigator,
    firebase,
    CustomEvent: TestCustomEvent,
    TextEncoder,
    URL,
    console,
    queueMicrotask
  };
  vm.runInNewContext(source, context, { filename: 'firebase-store.js' });

  return {
    auth,
    collections,
    navigator,
    get profileReads() {
      return profileReads;
    },
    storage,
    shared: { collections, storage },
    window,
    async load() {
      await window.qdStore.request('/api/session', { method: 'GET' });
      return window.qdStore.request('/api/data', { method: 'GET' });
    }
  };
}

async function waitForSync() {
  await new Promise(resolve => setTimeout(resolve, 20));
}

test('offline edits stay local and sync when the connection returns', async () => {
  const harness = createHarness();
  const loaded = await harness.load();
  const offlineData = { ...loaded.data, customers: [{ id: 'c1', name: 'Offline mijoz' }] };

  harness.navigator.onLine = false;
  const queued = await harness.window.qdStore.request('/api/data', {
    method: 'PUT',
    body: { data: offlineData, version: loaded.version }
  });
  assert.equal(queued.pending, true);
  assert.equal(queued.version, loaded.version + 1);

  const reloadedHarness = createHarness(harness.shared);
  reloadedHarness.navigator.onLine = false;
  const locallyLoaded = await reloadedHarness.load();
  assert.equal(locallyLoaded.pending, true);
  assert.deepEqual(JSON.parse(JSON.stringify(locallyLoaded.data)), offlineData);
  assert.equal(harness.collections.shops.get('shop-1').version, loaded.version);

  reloadedHarness.navigator.onLine = true;
  reloadedHarness.window.dispatchEvent(new TestOnlineEvent());
  await waitForSync();

  assert.equal(harness.collections.shops.get('shop-1').version, loaded.version + 1);
  assert.deepEqual(harness.collections.shops.get('shop-1').data, offlineData);
  const synced = await harness.window.qdStore.request('/api/data', { method: 'GET' });
  assert.equal(synced.pending, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(synced.data)), offlineData);
});

test('loading the ledger returns the authenticated user with the data', async () => {
  const harness = createHarness();

  const result = await harness.window.qdStore.request('/api/data', {});

  assert.deepEqual(JSON.parse(JSON.stringify(result.user)), {
    id: 'owner-1',
    login: '12345',
    name: 'Do‘kon egasi',
    role: 'owner'
  });
  assert.equal(result.version, 4);
});

test('restoring a session uses its cached profile without a Firestore read', async () => {
  const harness = createHarness();
  await harness.window.qdStore.signIn('12345', '998901234567');
  const profileReads = harness.profileReads;

  const session = await harness.window.qdStore.getSession();

  assert.equal(session.authenticated, true);
  assert.equal(harness.auth.persistence, 'local');
  assert.equal(harness.profileReads, profileReads);
});

test('offline edits are kept locally when the cloud changed on another device', async () => {
  const harness = createHarness();
  const loaded = await harness.load();
  const offlineData = { ...loaded.data, customers: [{ id: 'c1', name: 'Offline nusxa' }] };

  harness.navigator.onLine = false;
  await harness.window.qdStore.request('/api/data', {
    method: 'PUT',
    body: { data: offlineData, version: loaded.version }
  });

  const cloudData = { ...loaded.data, customers: [{ id: 'c2', name: 'Boshqa qurilma' }] };
  harness.collections.shops.set('shop-1', {
    ...harness.collections.shops.get('shop-1'),
    data: cloudData,
    version: loaded.version + 1
  });
  harness.navigator.onLine = true;
  harness.window.dispatchEvent(new TestOnlineEvent());
  await waitForSync();

  const pending = Array.from(harness.storage.entries())
    .map(([key, value]) => [key, JSON.parse(value)])
    .find(([key]) => key.includes('pending-ledger'));
  assert.equal(pending[1].conflict, true);
  assert.deepEqual(harness.collections.shops.get('shop-1').data, cloudData);
  const local = await harness.window.qdStore.request('/api/data', { method: 'GET' });
  assert.equal(local.conflict, true);
  assert.deepEqual(JSON.parse(JSON.stringify(local.data)), offlineData);
});

class TestOnlineEvent {
  constructor() {
    this.type = 'online';
  }
}
