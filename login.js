(() => {
  const STORAGE_KEY = 'qarz_daftari_v2';
  const tabs = document.getElementById('authTabs');
  const loginForm = document.getElementById('loginForm');
  const registerForm = document.getElementById('registerForm');
  const message = document.getElementById('authMessage');
  const credentials = document.getElementById('createdCredentials');

  function showMessage(text) {
    message.textContent = text;
    message.classList.toggle('hidden', !text);
  }

  function selectView(view) {
    const registering = view === 'register';
    loginForm.classList.toggle('hidden', registering);
    registerForm.classList.toggle('hidden', !registering);
    document.getElementById('login-title').textContent = registering ? 'Yangi magazin ochish' : 'Daftarga kirish';
    document.getElementById('loginIntro').textContent = registering
      ? 'Yangi magazin uchun egasi hisobini yarating.'
      : 'Magaziningizga kirish uchun admin bergan login va parolni kiriting.';
    tabs.querySelectorAll('[data-auth-view]').forEach(button => {
      const active = button.dataset.authView === view;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
    });
    credentials.classList.add('hidden');
    showMessage('');
  }

  async function sendRequest(path, body) {
    const response = await fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body)
    });
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error('Serverdan javob olib bo‘lmadi. Aloqani tekshiring.');
    }
    if (!response.ok) throw new Error(result.error || 'So‘rov bajarilmadi.');
    return result;
  }

  tabs.addEventListener('click', event => {
    const tab = event.target.closest('[data-auth-view]');
    if (tab) selectView(tab.dataset.authView);
  });

  loginForm.addEventListener('submit', async event => {
    event.preventDefault();
    const button = loginForm.querySelector('button[type="submit"]');
    button.disabled = true;
    showMessage('');
    try {
      await sendRequest('/api/login', {
        login: document.getElementById('login').value.trim(),
        password: document.getElementById('password').value
      });
      window.location.replace('/');
    } catch (error) {
      showMessage(error.message);
    } finally {
      button.disabled = false;
    }
  });

  registerForm.addEventListener('submit', async event => {
    event.preventDefault();
    const button = registerForm.querySelector('button[type="submit"]');
    button.disabled = true;
    showMessage('');
    try {
      const shopName = document.getElementById('shopName').value.trim();
      const ownerName = document.getElementById('ownerName').value.trim();
      const ownerPhone = document.getElementById('ownerPhone').value.trim();
      let data = {
        shopName,
        shopPhone: '',
        smsOverdueTemplate: "Hurmatli {name}, \"{shop}\" do'konidagi {amount} miqdordagi qarzingiz muddatiga amal qilinmagan.{dueDate} Iltimos, qarzni imkon qadar tezroq yopishga e'tibor qarating.{shopPhone} Rahmat!",
        smsDueTemplate: "Assalomu alaykum, {name}. {shop} do'konidan joriy qarz qoldig'ingiz: {amount}.{dueDate} Imkon bo'lganda belgilangan muddatda to'lab qo'yishingizni so'raymiz.{shopPhone} Rahmat!",
        customers: []
      };

      const savedData = localStorage.getItem(STORAGE_KEY);
      if (savedData) {
        const parsed = JSON.parse(savedData);
        if (parsed && Array.isArray(parsed.customers)) data = { ...parsed, shopName };
      }

      const result = await sendRequest('/api/setup', {
        name: ownerName,
        phone: ownerPhone,
        shopName,
        data
      });
      tabs.classList.add('hidden');
      loginForm.classList.add('hidden');
      registerForm.classList.add('hidden');
      document.getElementById('login-title').textContent = 'Magazin ochildi';
      document.getElementById('loginIntro').textContent = 'Kirish ma’lumotlarini saqlab qo‘ying.';
      document.getElementById('createdLogin').textContent = result.user.login;
      document.getElementById('createdPassword').textContent = ownerPhone;
      credentials.classList.remove('hidden');
      document.getElementById('btnContinue').focus();
    } catch (error) {
      showMessage(error.message);
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById('btnContinue').addEventListener('click', () => {
    window.location.replace('/');
  });

  fetch('/api/session', { credentials: 'same-origin', headers: { Accept: 'application/json' } })
    .then(response => response.json())
    .then(session => {
      if (session.authenticated) window.location.replace('/');
    })
    .catch(() => showMessage('Server bilan bog‘lanib bo‘lmadi. Server ishlayotganini tekshiring.'));
})();
