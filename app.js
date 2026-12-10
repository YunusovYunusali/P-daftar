(function () {
      const STORAGE_KEY = 'qarz_daftari_v2';
      function getToday() {
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
      }

      function getSampleData() {
        const today = getToday();
        return {
          shopName: "Baraka Market",
          shopPhone: '+998 90 000 00 00',
          smsOverdueTemplate: "Hurmatli {name}, \"{shop}\" do'konidagi {amount} miqdordagi qarzingiz muddatiga amal qilinmagan.{dueDate} Iltimos, qarzni imkon qadar tezroq yopishga e'tibor qarating.{shopPhone} Rahmat!",
          smsDueTemplate: "Assalomu alaykum, {name}. {shop} do'konidan joriy qarz qoldig'ingiz: {amount}.{dueDate} Imkon bo'lganda belgilangan muddatda to'lab qo'yishingizni so'raymiz.{shopPhone} Rahmat!",
          customers: [
            {
              id: 'c3',
              name: 'Jasur Usta',
              phone: '+998 97 701 88 21',
              transactions: [
                { id: 't3_1', type: 'debt', amount: 180000, currency: 'UZS', note: '1 qop un, 2L kungaboqar yog\'i', date: addDays(today, -22), dueDate: addDays(today, -15) },
                { id: 't3_2', type: 'debt', amount: 95000, currency: 'UZS', note: 'Shakar 3 kg, choy, guruch 2 kg', date: addDays(today, -16), dueDate: addDays(today, -9) },
                { id: 't3_3', type: 'payment', amount: 180000, currency: 'UZS', method: 'Naqd', note: 'Birinchi qarzni yopdi', date: addDays(today, -14) },
                { id: 't3_4', type: 'debt', amount: 240000, currency: 'UZS', note: 'Go\'sht 2 kg, makaron, tomat pastasi', date: addDays(today, -9), dueDate: addDays(today, -2) },
                { id: 't3_5', type: 'debt', amount: 110000, currency: 'UZS', note: 'Ichimliklar, non, sariyog\'', date: addDays(today, -6), dueDate: addDays(today, 1) },
                { id: 't3_6', type: 'debt', amount: 120000, currency: 'UZS', note: 'Sigaret, suv va choy', date: addDays(today, -4), dueDate: addDays(today, 2) },
                { id: 't3_7', type: 'debt', amount: 85000, currency: 'UZS', note: 'Tuxum 2 lotok, sut, pishloq', date: addDays(today, -1), dueDate: addDays(today, 6) }
              ]
            },
            {
              id: 'c1',
              name: 'Alisher aka (Mahalla)',
              phone: '+998 90 412 33 10',
              transactions: [
                { id: 't1_1', type: 'debt', amount: 420000, currency: 'UZS', note: '1 qop un, 5L kungaboqar yog\'i', date: addDays(today, -12), dueDate: addDays(today, -5) },
                { id: 't1_2', type: 'payment', amount: 150000, currency: 'UZS', method: 'Naqd', note: 'Qisman to\'lov', date: addDays(today, -8) }
              ]
            },
            {
              id: 'c2',
              name: 'Dilnoza opa',
              phone: '+998 93 558 19 44',
              transactions: [
                { id: 't2_1', type: 'debt', amount: 185000, currency: 'UZS', note: 'Go\'sht 1.5 kg, choy, shakar', date: addDays(today, -3), dueDate: addDays(today, 4) }
              ]
            },
            {
              id: 'c4',
              name: 'Nodira xola',
              phone: '+998 91 310 04 55',
              transactions: [
                { id: 't4_1', type: 'debt', amount: 95000, currency: 'UZS', note: 'Sut mahsulotlari, non', date: addDays(today, -1), dueDate: addDays(today, 6) }
              ]
            },
            {
              id: 'c5',
              name: 'Sardor (Haydovchi)',
              phone: '+998 99 882 11 09',
              transactions: [
                { id: 't5_1', type: 'debt', amount: 300000, currency: 'UZS', note: 'Yo\'lga mahsulotlar', date: addDays(today, -15), dueDate: addDays(today, -9) },
                { id: 't5_2', type: 'payment', amount: 300000, currency: 'UZS', method: 'Karta', note: 'Click orqali to\'liq yopdi', date: today }
              ]
            }
          ]
        };
      }

      let state = {
        data: loadData(),
        filter: 'all',
        sort: 'balance_desc',
        search: '',
        statsOpen: false,
        activeProfileCustomerId: null,
        profileTab: 'debts',
        profileDebtFilter: 'all',
        pendingConfirmAction: null
      };

      let topChartInstance = null;
      let statusChartInstance = null;
      let toastTimer = null;
      let sessionUser = null;
      let dataVersion = 0;
      let saveQueue = Promise.resolve();
      let saveBlocked = false;

      function loadData() {
        try {
          const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('qarz_daftari_v1');
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && Array.isArray(parsed.customers)) {
              return normalizeData(parsed);
            }
          }
        } catch (e) {
          // Ignore storage access errors
        }
        return getSampleData();
      }

      function saveData() {
        if (saveBlocked) {
          showToast("Yangi ma'lumot saqlash uchun sahifani yangilang.");
          return Promise.resolve(false);
        }
        const snapshot = JSON.parse(JSON.stringify(state.data));
        saveQueue = saveQueue.then(async () => {
          if (saveBlocked) return false;
          try {
            const result = await apiRequest('/api/data', {
              method: 'PUT',
              body: { data: snapshot, version: dataVersion }
            });
            dataVersion = result.version;
            return result.pending ? 'pending' : true;
          } catch (error) {
            if (error.status === 409 && error.code === 'firestore/version-conflict') {
              saveBlocked = true;
              try {
                const latest = await apiRequest('/api/data');
                state.data = normalizeData(latest.data);
                dataVersion = latest.version;
                renderAll();
                showToast("Daftar boshqa foydalanuvchi tomonidan o'zgartirildi. Eng yangi ma'lumot yuklandi. Davom etish uchun sahifani yangilang.");
              } catch (reloadError) {
                showToast(reloadError.message);
              }
            } else {
              showToast(error.message);
            }
            return false;
          }
        });
        return saveQueue;
      }

      function saveWithToast(message) {
        return saveData().then(saved => {
          if (saved === 'pending') showToast('Qurilmada saqlandi; internet qaytganda Firebase’ga yuboriladi.');
          else if (saved) showToast(message);
          return saved;
        });
      }

      async function apiRequest(url, options) {
        try {
          return await window.qdStore.request(url, options || {});
        } catch (error) {
          if (error.status === 401 && sessionUser) {
            sessionUser = null;
            window.location.replace('/');
          }
          throw error;
        }
      }

      function normalizeData(data) {
        if (!data || !Array.isArray(data.customers)) return getSampleData();
        return {
          shopName: typeof data.shopName === 'string' && data.shopName.trim()
            ? data.shopName.trim()
            : 'Qarz Daftari',
          shopPhone: typeof data.shopPhone === 'string' ? data.shopPhone.trim() : '',
          smsOverdueTemplate: typeof data.smsOverdueTemplate === 'string' && data.smsOverdueTemplate.trim()
            ? data.smsOverdueTemplate.trim()
            : "Hurmatli {name}, \"{shop}\" do'konidagi {amount} miqdordagi qarzingiz muddatiga amal qilinmagan.{dueDate} Iltimos, qarzni imkon qadar tezroq yopishga e'tibor qarating.{shopPhone} Rahmat!",
          smsDueTemplate: typeof data.smsDueTemplate === 'string' && data.smsDueTemplate.trim()
            ? data.smsDueTemplate.trim()
            : "Assalomu alaykum, {name}. {shop} do'konidan joriy qarz qoldig'ingiz: {amount}.{dueDate} Imkon bo'lganda belgilangan muddatda to'lab qo'yishingizni so'raymiz.{shopPhone} Rahmat!",
          customers: data.customers
            .filter(c => c && typeof c.name === 'string')
            .map(c => ({
              id: typeof c.id === 'string' && c.id ? c.id : uid('c'),
              name: c.name.trim(),
              phone: typeof c.phone === 'string' ? c.phone : '',
              transactions: Array.isArray(c.transactions)
                ? c.transactions.filter(t =>
                    t &&
                    (t.type === 'debt' || t.type === 'payment') &&
                    Number.isFinite(Number(t.amount)) &&
                    Number(t.amount) > 0
                  ).map(t => ({
                    ...t,
                    id: typeof t.id === 'string' && t.id ? t.id : uid('t'),
                    currency: t.currency === 'USD' ? 'USD' : 'UZS',
                    amount: Number(t.amount),
                    date: typeof t.date === 'string' ? t.date : getToday(),
                    dueDate: typeof t.dueDate === 'string' ? t.dueDate : '',
                    note: typeof t.note === 'string' ? t.note : ''
                  }))
                : []
            }))
        };
      }

      function uid(prefix) {
        return prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
      }

      function formatMoney(amount, currency) {
        const num = Number(amount) || 0;
        const formatted = Math.round(num).toLocaleString('ru-RU').replace(/,/g, ' ');
        return currency === 'USD' ? '$' + formatted : formatted + " so'm";
      }

      function formatDateUz(dateStr) {
        if (!dateStr) return 'Belgilanmagan';
        const parts = dateStr.split('-');
        if (parts.length !== 3) return dateStr;
        return parts[2] + '.' + parts[1] + '.' + parts[0];
      }

      function daysDiff(fromStr, toStr) {
        const a = new Date(fromStr + 'T00:00:00');
        const b = new Date(toStr + 'T00:00:00');
        return Math.round((b - a) / 86400000);
      }

      function addDays(dateStr, days) {
        const d = new Date(dateStr + 'T00:00:00');
        d.setDate(d.getDate() + days);
        const year = d.getFullYear();
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
      }

      function getInitials(name) {
        const parts = String(name || 'M').trim().split(/\s+/);
        if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
        return parts[0].slice(0, 2).toUpperCase();
      }

      // Compute per-debt allocation (targeted payments first, then FIFO by date)
      function getCustomerBreakdown(customer) {
        const txs = customer.transactions || [];
        const debts = txs
          .filter(t => t.type === 'debt')
          .map(d => ({ ...d, currency: d.currency || 'UZS', amount: Number(d.amount) || 0, paid: 0 }))
          .sort((a, b) => (a.date || '').localeCompare(b.date || ''));

        const payments = txs
          .filter(t => t.type === 'payment')
          .map(p => ({ ...p, currency: p.currency || 'UZS', amount: Number(p.amount) || 0 }))
          .sort((a, b) => (a.date || '').localeCompare(b.date || ''));

        // 1. Targeted payments
        const untargetedPayments = [];
        payments.forEach(p => {
          if (p.targetDebtId) {
            const target = debts.find(d => d.id === p.targetDebtId && d.currency === p.currency);
            if (target) {
              const need = Math.max(0, target.amount - target.paid);
              const apply = Math.min(need, p.amount);
              target.paid += apply;
              const leftover = p.amount - apply;
              if (leftover > 0) untargetedPayments.push({ ...p, amount: leftover });
              return;
            }
          }
          untargetedPayments.push(p);
        });

        // 2. FIFO for remaining untargeted payments per currency
        ['UZS', 'USD'].forEach(cur => {
          let pool = untargetedPayments
            .filter(p => p.currency === cur)
            .reduce((sum, p) => sum + p.amount, 0);

          debts.filter(d => d.currency === cur).forEach(d => {
            if (pool <= 0) return;
            const need = Math.max(0, d.amount - d.paid);
            const apply = Math.min(need, pool);
            d.paid += apply;
            pool -= apply;
          });
        });

        debts.forEach(d => {
          d.remaining = Math.max(0, d.amount - d.paid);
          d.isClosed = d.remaining <= 0;
          d.isOverdue = !d.isClosed && Boolean(d.dueDate && d.dueDate < getToday());
          d.overdueDays = d.isOverdue ? daysDiff(d.dueDate, getToday()) : 0;
        });

        return { debts, payments };
      }

      function getCustomerSummary(customer) {
        const { debts, payments } = getCustomerBreakdown(customer);
        let debtUzs = 0, paidUzs = 0, debtUsd = 0, paidUsd = 0;
        let earliestOpenDue = null;
        let latestTxDate = '';

        (customer.transactions || []).forEach(tx => {
          if (tx.date && tx.date > latestTxDate) latestTxDate = tx.date;
        });

        debts.forEach(d => {
          if (d.currency === 'USD') debtUsd += d.amount;
          else debtUzs += d.amount;
          if (!d.isClosed && d.dueDate && (!earliestOpenDue || d.dueDate < earliestOpenDue)) {
            earliestOpenDue = d.dueDate;
          }
        });

        payments.forEach(p => {
          if (p.currency === 'USD') paidUsd += p.amount;
          else paidUzs += p.amount;
        });

        const balUzs = Math.max(0, debtUzs - paidUzs);
        const balUsd = Math.max(0, debtUsd - paidUsd);
        const hasDebt = balUzs > 0 || balUsd > 0;
        const isOverdue = debts.some(d => d.isOverdue);
        const overdueDays = debts.reduce((max, d) => Math.max(max, d.overdueDays), 0);

        return {
          debtUzs, paidUzs, balUzs,
          debtUsd, paidUsd, balUsd,
          hasDebt,
          earliestOpenDue: hasDebt ? earliestOpenDue : null,
          isOverdue,
          overdueDays,
          latestTxDate,
          debtCount: debts.length,
          openDebtCount: debts.filter(d => !d.isClosed).length
        };
      }

      function showToast(msg) {
        const toast = document.getElementById('toast');
        document.getElementById('toastText').textContent = msg;
        toast.classList.remove('hidden');
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
          toast.classList.add('hidden');
        }, 3000);
      }

      function setOfflineBanner(status, message) {
        const banner = document.getElementById('offlineStatusBanner');
        const content = document.getElementById('offlineStatusContent');
        if (!banner || !content) return;
        if (status === 'online' || status === 'synced') {
          banner.classList.add('hidden');
          return;
        }
        const styles = {
          offline: 'bg-amber-50 border-amber-200 text-amber-900',
          pending: 'bg-blue-50 border-blue-200 text-blue-900',
          syncing: 'bg-sky-50 border-sky-200 text-sky-900',
          conflict: 'bg-rose-50 border-rose-200 text-rose-900',
          'sync-error': 'bg-rose-50 border-rose-200 text-rose-900',
          'storage-error': 'bg-amber-50 border-amber-200 text-amber-900',
          unavailable: 'bg-amber-50 border-amber-200 text-amber-900'
        };
        const messages = {
          offline: 'Internet yo‘q. Daftar qurilmadagi nusxadan ochildi; kiritilgan o‘zgarishlar internet qaytganda yuboriladi.',
          pending: 'O‘zgarishlar shu qurilmada saqlandi va Firebase’ga yuborish navbatida.',
          syncing: 'Internet qaytdi. O‘zgarishlar Firebase bilan sinxronlanmoqda.',
          conflict: 'Boshqa qurilmadagi o‘zgarish sabab avtomatik sinxronlash to‘xtadi. Bu qurilmadagi nusxa saqlangan; uni eksport qilib oling va ma’lumotni o‘chirmang.',
          'sync-error': 'Sinxronlash amalga oshmadi. Offline nusxa qurilmada saqlangan; internetni tekshirib qayta urinib ko‘ring.',
          'storage-error': 'Qurilmada offline nusxa saqlanmadi. Internet uzilsa, yangi o‘zgarishlar saqlanmasligi mumkin.',
          unavailable: 'Bu brauzerda offline rejimni faollashtirib bo‘lmadi. Internet orqali ishlashda davom eting.'
        };
        content.className = `rounded-xl border px-4 py-3 text-sm ${styles[status] || styles['sync-error']}`;
        content.textContent = message || messages[status] || messages['sync-error'];
        banner.classList.remove('hidden');
      }

      window.addEventListener('offline', () => setOfflineBanner('offline'));
      window.addEventListener('online', () => setOfflineBanner('syncing'));
      window.addEventListener('qd-offline-status', event => {
        const detail = event.detail || {};
        if (detail.version !== undefined) dataVersion = Number(detail.version);
        setOfflineBanner(detail.status, detail.message);
        if (detail.status === 'synced' && sessionUser) {
          showToast('Offline o‘zgarishlar Firebase’ga saqlandi.');
        }
      });
      if (window.qdOfflineUnavailable) setOfflineBanner('unavailable');

      function copyToClipboard(text) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(() => {
            showToast('Eslatma matni nusxalandi!');
          }).catch(() => fallbackCopy(text));
        } else {
          fallbackCopy(text);
        }
      }

      function fallbackCopy(text) {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try {
          document.execCommand('copy');
          showToast('Eslatma matni nusxalandi!');
        } catch (e) {
          showToast('Nusxalab bo\'lmadi');
        }
        document.body.removeChild(ta);
      }

      function escapeHtml(str) {
        return String(str || '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;');
      }

      function renderKPIs() {
        let totalBalUzs = 0;
        let totalBalUsd = 0;
        let overdueUzs = 0;
        let overdueCount = 0;
        let totalPaidUzs = 0;
        let paidTodayUzs = 0;
        let activeDebtors = 0;

        state.data.customers.forEach(c => {
          const s = getCustomerSummary(c);
          totalBalUzs += s.balUzs;
          totalBalUsd += s.balUsd;
          totalPaidUzs += s.paidUzs;
          if (s.hasDebt) activeDebtors++;
          if (s.isOverdue) {
            overdueCount++;
            overdueUzs += s.balUzs;
          }
          (c.transactions || []).forEach(tx => {
            if (tx.type === 'payment' && (tx.currency || 'UZS') === 'UZS' && tx.date === getToday()) {
              paidTodayUzs += Number(tx.amount) || 0;
            }
          });
        });

        document.getElementById('shopTitleDisplay').textContent = state.data.shopName || 'Qarz Daftari';
        document.getElementById('kpiTotalDebt').textContent = formatMoney(totalBalUzs, 'UZS');
        const usdEl = document.getElementById('kpiTotalDebtUsd');
        if (totalBalUsd > 0) {
          usdEl.textContent = '+ ' + formatMoney(totalBalUsd, 'USD');
          usdEl.classList.remove('hidden');
        } else {
          usdEl.classList.add('hidden');
        }

        document.getElementById('kpiOverdueAmount').textContent = formatMoney(overdueUzs, 'UZS');
        document.getElementById('kpiOverdueCount').textContent = overdueCount + ' ta mijoz kechiktirgan';
        document.getElementById('kpiTotalPaid').textContent = formatMoney(totalPaidUzs, 'UZS');
        document.getElementById('kpiPaidToday').textContent = 'Bugun: ' + formatMoney(paidTodayUzs, 'UZS');
        document.getElementById('kpiActiveDebtors').textContent = activeDebtors + ' ta';
        document.getElementById('kpiTotalCustomers').textContent = 'Jami mijoz: ' + state.data.customers.length + ' ta';
      }

      function getFilteredCustomers() {
        const q = state.search.trim().toLowerCase();
        const list = state.data.customers.map(c => ({
          customer: c,
          summary: getCustomerSummary(c)
        })).filter(item => {
          const { customer, summary } = item;
          if (state.filter === 'active' && !summary.hasDebt) return false;
          if (state.filter === 'overdue' && !summary.isOverdue) return false;
          if (state.filter === 'paid' && summary.hasDebt) return false;

          if (q) {
            const nameMatch = (customer.name || '').toLowerCase().includes(q);
            const phoneMatch = (customer.phone || '').toLowerCase().includes(q);
            const noteMatch = (customer.transactions || []).some(t => (t.note || '').toLowerCase().includes(q));
            if (!nameMatch && !phoneMatch && !noteMatch) return false;
          }
          return true;
        });

        list.sort((a, b) => {
          if (state.sort === 'balance_desc') {
            return b.summary.balUzs - a.summary.balUzs || b.summary.balUsd - a.summary.balUsd;
          }
          if (state.sort === 'due_asc') {
            const da = a.summary.earliestOpenDue || '9999-12-31';
            const db = b.summary.earliestOpenDue || '9999-12-31';
            return da.localeCompare(db);
          }
          if (state.sort === 'recent') {
            return (b.summary.latestTxDate || '').localeCompare(a.summary.latestTxDate || '');
          }
          if (state.sort === 'name_asc') {
            return (a.customer.name || '').localeCompare(b.customer.name || '');
          }
          return 0;
        });

        return list;
      }

      function renderList() {
        const container = document.getElementById('customerList');
        const empty = document.getElementById('emptyState');
        const items = getFilteredCustomers();

        document.getElementById('resultCount').textContent = items.length + ' ta mijoz';

        if (items.length === 0) {
          container.innerHTML = '';
          empty.classList.remove('hidden');
          lucide.createIcons();
          return;
        }
        empty.classList.add('hidden');

        container.innerHTML = items.map(({ customer, summary }) => {
          const lastDebt = [...(customer.transactions || [])].reverse().find(t => t.type === 'debt');
          let badgeHtml = '';
          if (!summary.hasDebt) {
            badgeHtml = `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">To'langan</span>`;
          } else if (summary.isOverdue) {
            badgeHtml = `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-rose-50 text-rose-700 border border-rose-200">${summary.overdueDays} kun kechikdi</span>`;
          } else if (summary.earliestOpenDue) {
            badgeHtml = `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-50 text-amber-700 border border-amber-200">Muddat: ${formatDateUz(summary.earliestOpenDue)}</span>`;
          } else {
            badgeHtml = `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-600">Muddatsiz</span>`;
          }

          const phoneLink = customer.phone
            ? `<a href="tel:${escapeHtml(customer.phone.replace(/\s+/g, ''))}" class="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-emerald-600"><i data-lucide="phone" class="w-3 h-3"></i> ${escapeHtml(customer.phone)}</a>`
            : `<span class="text-xs text-slate-400">Telefon kiritilmagan</span>`;

          const balanceDisplay = summary.hasDebt
            ? `<div class="text-base sm:text-lg font-bold ${summary.isOverdue ? 'text-rose-600' : 'text-slate-900'} tabular-nums">${summary.balUzs > 0 ? formatMoney(summary.balUzs, 'UZS') : ''}${summary.balUsd > 0 ? (summary.balUzs > 0 ? ' + ' : '') + formatMoney(summary.balUsd, 'USD') : ''}</div>`
            : `<div class="text-base sm:text-lg font-bold text-emerald-600 tabular-nums">0 so'm</div>`;

          return `
            <div class="bg-white rounded-2xl border ${summary.isOverdue ? 'border-rose-200' : 'border-slate-200'} shadow-sm p-4 hover:border-emerald-300 transition">
              <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div data-open-profile="${customer.id}" class="min-w-0 space-y-1 cursor-pointer group flex-1">
                  <div class="flex flex-wrap items-center gap-2">
                    <h3 class="font-bold text-slate-900 text-base truncate group-hover:text-emerald-700 transition">${escapeHtml(customer.name)}</h3>
                    ${badgeHtml}
                    <span class="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-600">${summary.debtCount} ta qarz</span>
                  </div>
                  <div class="flex flex-wrap items-center gap-3">
                    ${phoneLink}
                    ${lastDebt && lastDebt.note ? `<span class="text-xs text-slate-500 truncate max-w-xs">• Oxirgisi: ${escapeHtml(lastDebt.note)}</span>` : ''}
                  </div>
                </div>

                <div class="flex items-center justify-between sm:justify-end gap-3 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100">
                  <div class="sm:text-right">
                    <div class="text-[11px] text-slate-400 font-medium">Qoldiq qarz</div>
                    ${balanceDisplay}
                  </div>

                  <div class="flex items-center gap-1.5 shrink-0">
                    <button type="button" data-action="add-debt" data-id="${customer.id}" class="p-2 sm:px-3 sm:py-2 rounded-xl text-xs font-semibold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 transition inline-flex items-center gap-1" title="Qarz qo'shish">
                      <i data-lucide="plus" class="w-3.5 h-3.5"></i>
                      <span class="hidden md:inline">Qarz</span>
                    </button>
                    ${summary.hasDebt ? `
                    <button type="button" data-action="pay" data-id="${customer.id}" class="p-2 sm:px-3 sm:py-2 rounded-xl text-xs font-semibold bg-sky-600 text-white hover:bg-sky-700 transition inline-flex items-center gap-1" title="To'lov olish">
                      <i data-lucide="check" class="w-3.5 h-3.5"></i>
                      <span class="hidden sm:inline">To'lov</span>
                    </button>` : ''}
                    <button type="button" data-action="sms" data-id="${customer.id}" class="p-2 rounded-xl text-xs font-semibold bg-slate-100 text-slate-600 hover:bg-slate-200 transition" title="Mijozga SMS eslatma yuborish">
                      <i data-lucide="message-square" class="w-4 h-4"></i>
                    </button>
                    <button type="button" data-action="profile" data-id="${customer.id}" class="p-2 sm:px-3 sm:py-2 rounded-xl text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 transition inline-flex items-center gap-1" title="Mijoz profili va barcha qarzlari">
                      <i data-lucide="user" class="w-3.5 h-3.5"></i>
                      <span class="hidden sm:inline">Profil</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          `;
        }).join('');

        lucide.createIcons();
      }

      function renderProfileView() {
        const cid = state.activeProfileCustomerId;
        const dash = document.getElementById('dashboardView');
        const prof = document.getElementById('customerProfileView');

        if (!cid) {
          prof.classList.add('hidden');
          dash.classList.remove('hidden');
          return;
        }

        const c = state.data.customers.find(x => x.id === cid);
        if (!c) {
          state.activeProfileCustomerId = null;
          prof.classList.add('hidden');
          dash.classList.remove('hidden');
          return;
        }

        dash.classList.add('hidden');
        prof.classList.remove('hidden');

        const s = getCustomerSummary(c);
        const { debts, payments } = getCustomerBreakdown(c);

        document.getElementById('profAvatar').textContent = getInitials(c.name);
        document.getElementById('profName').textContent = c.name;

        const phoneLink = document.getElementById('profPhoneLink');
        const phoneText = document.getElementById('profPhoneText');
        if (c.phone) {
          phoneLink.href = 'tel:' + c.phone.replace(/\s+/g, '');
          phoneText.textContent = c.phone;
        } else {
          phoneLink.removeAttribute('href');
          phoneText.textContent = 'Telefon kiritilmagan';
        }

        const badgeEl = document.getElementById('profStatusBadge');
        if (!s.hasDebt) {
          badgeEl.innerHTML = `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">Hamma qarzi yopilgan</span>`;
        } else if (s.isOverdue) {
          badgeEl.innerHTML = `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200">${s.overdueDays} kun kechikkan</span>`;
        } else {
          badgeEl.innerHTML = `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200">Faol qarzdor</span>`;
        }

        document.getElementById('profDebtCountMeta').textContent = `${s.debtCount} ta qarz (${s.openDebtCount} ta ochiq)`;
        document.getElementById('profTotalTaken').textContent =
          (s.debtUzs > 0 ? formatMoney(s.debtUzs, 'UZS') : '') +
          (s.debtUsd > 0 ? (s.debtUzs > 0 ? ' + ' : '') + formatMoney(s.debtUsd, 'USD') : '');
        document.getElementById('profTotalPaid').textContent =
          (s.paidUzs > 0 ? formatMoney(s.paidUzs, 'UZS') : '') +
          (s.paidUsd > 0 ? (s.paidUzs > 0 ? ' + ' : '') + formatMoney(s.paidUsd, 'USD') : '');
        document.getElementById('profBalance').textContent =
          (s.balUzs > 0 ? formatMoney(s.balUzs, 'UZS') : '') +
          (s.balUsd > 0 ? (s.balUzs > 0 ? ' + ' : '') + formatMoney(s.balUsd, 'USD') : '') ||
          "0 so'm";
        document.getElementById('profDebtsSummary').textContent = `${s.debtCount} ta (${s.openDebtCount} ta ochiq)`;

        document.getElementById('profBtnPay').classList.toggle('hidden', !s.hasDebt);

        document.getElementById('tabCountDebts').textContent = debts.length;
        document.getElementById('tabCountPayments').textContent = payments.length;

        document.querySelectorAll('.prof-tab').forEach(btn => {
          const active = btn.dataset.tab === state.profileTab;
          btn.className = `prof-tab px-4 py-2.5 text-sm border-b-2 transition ${active ? 'font-semibold border-emerald-600 text-emerald-700' : 'font-medium border-transparent text-slate-500 hover:text-slate-800'}`;
        });

        document.getElementById('profDebtFilter').classList.toggle('hidden', state.profileTab !== 'debts');

        const content = document.getElementById('profTabContent');

        if (state.profileTab === 'debts') {
          let list = [...debts].reverse(); // newest first, numbered #1..#N chronologically
          const numbered = debts.map((d, idx) => ({ ...d, num: idx + 1 })).reverse();
          list = numbered.filter(d => {
            if (state.profileDebtFilter === 'open') return !d.isClosed;
            if (state.profileDebtFilter === 'closed') return d.isClosed;
            return true;
          });

          if (list.length === 0) {
            content.innerHTML = `<p class="text-sm text-slate-400 text-center py-8">Bu toifada qarzlar topilmadi.</p>`;
          } else {
            content.innerHTML = list.map(d => {
              const pct = d.amount > 0 ? Math.min(100, Math.round((d.paid / d.amount) * 100)) : 0;
              let statusBadge = '';
              if (d.isClosed) {
                statusBadge = `<span class="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">Yopilgan</span>`;
              } else if (d.isOverdue) {
                statusBadge = `<span class="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200">${d.overdueDays} kun kechikdi</span>`;
              } else if (d.paid > 0) {
                statusBadge = `<span class="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-sky-50 text-sky-700 border border-sky-200">Qisman to'langan</span>`;
              } else {
                statusBadge = `<span class="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200">To'lanmagan</span>`;
              }

              return `
                <div class="rounded-2xl border ${d.isOverdue ? 'border-rose-200 bg-rose-50/20' : d.isClosed ? 'border-slate-200 bg-slate-50/50' : 'border-slate-200 bg-white'} p-4 space-y-3">
                  <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div class="space-y-1.5 min-w-0">
                      <div class="flex flex-wrap items-center gap-2">
                        <span class="px-2 py-0.5 rounded-md bg-slate-900 text-white text-xs font-bold tabular-nums">#${d.num}-qarz</span>
                        ${statusBadge}
                        <span class="inline-flex items-center gap-1 text-xs text-slate-500">
                          <i data-lucide="calendar" class="w-3.5 h-3.5"></i> Olingan: <strong class="text-slate-700">${formatDateUz(d.date)}</strong>
                        </span>
                        ${d.dueDate ? `<span class="inline-flex items-center gap-1 text-xs text-slate-500">• Muddat: <strong class="${d.isOverdue ? 'text-rose-600' : 'text-slate-700'}">${formatDateUz(d.dueDate)}</strong></span>` : ''}
                      </div>
                      <div class="text-sm sm:text-base font-semibold text-slate-900">
                        ${d.note ? escapeHtml(d.note) : '<span class="text-slate-400 italic">Mahsulot nomi kiritilmagan</span>'}
                      </div>
                    </div>

                    <div class="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                      <div class="sm:text-right">
                        <div class="text-xs text-slate-500">Asl summa: <span class="font-semibold text-slate-700 tabular-nums">${formatMoney(d.amount, d.currency)}</span></div>
                        <div class="text-base font-bold ${d.isClosed ? 'text-emerald-600' : d.isOverdue ? 'text-rose-600' : 'text-slate-900'} tabular-nums">
                          ${d.isClosed ? "To'liq yopilgan" : 'Qoldiq: ' + formatMoney(d.remaining, d.currency)}
                        </div>
                      </div>
                      <div class="flex items-center gap-1.5">
                        ${!d.isClosed ? `
                        <button type="button" data-pay-debt="${d.id}" class="px-3 py-2 rounded-xl text-xs font-semibold bg-sky-600 text-white hover:bg-sky-700 transition">
                          To'lash
                        </button>` : ''}
                        <button type="button" data-delete-tx="${d.id}" class="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition" title="Bu qarzni o'chirish">
                          <i data-lucide="trash-2" class="w-4 h-4"></i>
                        </button>
                      </div>
                    </div>
                  </div>

                  ${d.paid > 0 && !d.isClosed ? `
                  <div class="space-y-1">
                    <div class="flex justify-between text-[11px] text-slate-500">
                      <span>To'langan: ${formatMoney(d.paid, d.currency)}</span>
                      <span>${pct}%</span>
                    </div>
                    <div class="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div class="h-full bg-emerald-500 rounded-full" style="width: ${pct}%"></div>
                    </div>
                  </div>` : ''}
                </div>
              `;
            }).join('');
          }
        } else if (state.profileTab === 'payments') {
          const list = [...payments].reverse();
          if (list.length === 0) {
            content.innerHTML = `<p class="text-sm text-slate-400 text-center py-8">Hali to'lovlar kiritilmagan.</p>`;
          } else {
            content.innerHTML = list.map(p => `
              <div class="flex items-center justify-between gap-3 p-3.5 rounded-xl border border-emerald-100 bg-emerald-50/40">
                <div class="min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-xs font-bold text-emerald-700">✓ To'lov (${escapeHtml(p.method || 'Naqd')})</span>
                    <span class="text-xs text-slate-500">${formatDateUz(p.date)}</span>
                  </div>
                  ${p.note ? `<div class="text-xs text-slate-600 mt-1">${escapeHtml(p.note)}</div>` : ''}
                </div>
                <div class="flex items-center gap-2 shrink-0">
                  <span class="font-bold text-sm text-emerald-600 tabular-nums">+${formatMoney(p.amount, p.currency)}</span>
                  <button type="button" data-delete-tx="${p.id}" class="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50" title="O'chirish">
                    <i data-lucide="x" class="w-4 h-4"></i>
                  </button>
                </div>
              </div>
            `).join('');
          }
        } else {
          const allTxs = [...(c.transactions || [])].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
          if (allTxs.length === 0) {
            content.innerHTML = `<p class="text-sm text-slate-400 text-center py-8">Hali amallar yo'q.</p>`;
          } else {
            content.innerHTML = allTxs.map(tx => {
              const isDebt = tx.type === 'debt';
              return `
                <div class="flex items-start justify-between gap-3 p-3.5 rounded-xl border ${isDebt ? 'border-rose-100 bg-rose-50/30' : 'border-emerald-100 bg-emerald-50/30'}">
                  <div class="min-w-0">
                    <div class="flex items-center gap-2">
                      <span class="text-xs font-bold ${isDebt ? 'text-rose-700' : 'text-emerald-700'}">
                        ${isDebt ? '+ Qarz' : '✓ To\'lov'}${!isDebt && tx.method ? ' (' + escapeHtml(tx.method) + ')' : ''}
                      </span>
                      <span class="text-xs text-slate-500">${formatDateUz(tx.date)}</span>
                    </div>
                    ${tx.note ? `<div class="text-sm text-slate-700 mt-0.5">${escapeHtml(tx.note)}</div>` : ''}
                    ${isDebt && tx.dueDate ? `<div class="text-xs text-slate-400 mt-0.5">Muddat: ${formatDateUz(tx.dueDate)}</div>` : ''}
                  </div>
                  <div class="flex items-center gap-2 shrink-0">
                    <span class="font-bold text-sm tabular-nums ${isDebt ? 'text-rose-600' : 'text-emerald-600'}">
                      ${isDebt ? '+' : '-'}${formatMoney(tx.amount, tx.currency || 'UZS')}
                    </span>
                    <button type="button" data-delete-tx="${tx.id}" class="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50" title="O'chirish">
                      <i data-lucide="x" class="w-4 h-4"></i>
                    </button>
                  </div>
                </div>
              `;
            }).join('');
          }
        }

        lucide.createIcons();
      }

      function renderCharts() {
        if (!state.statsOpen || typeof Chart === 'undefined') return;

        const summaries = state.data.customers
          .map(c => ({ name: c.name, ...getCustomerSummary(c) }))
          .filter(s => s.balUzs > 0)
          .sort((a, b) => b.balUzs - a.balUzs)
          .slice(0, 6);

        const topCtx = document.getElementById('topDebtorsChart').getContext('2d');
        if (topChartInstance) topChartInstance.destroy();
        topChartInstance = new Chart(topCtx, {
          type: 'bar',
          data: {
            labels: summaries.length ? summaries.map(s => s.name) : ["Qarzdor yo'q"],
            datasets: [{
              label: "Qoldiq qarz (so'm)",
              data: summaries.length ? summaries.map(s => s.balUzs) : [0],
              backgroundColor: summaries.map(s => s.isOverdue ? '#e11d48' : '#059669'),
              borderRadius: 8
            }]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
              y: { beginAtZero: true, ticks: { callback: v => Number(v).toLocaleString('ru-RU') } }
            }
          }
        });

        let overdueTotal = 0, onTimeTotal = 0, paidTotal = 0;
        state.data.customers.forEach(c => {
          const s = getCustomerSummary(c);
          paidTotal += s.paidUzs;
          if (s.isOverdue) overdueTotal += s.balUzs;
          else onTimeTotal += s.balUzs;
        });

        const statusCtx = document.getElementById('statusChart').getContext('2d');
        if (statusChartInstance) statusChartInstance.destroy();
        statusChartInstance = new Chart(statusCtx, {
          type: 'doughnut',
          data: {
            labels: ["Muddati o'tgan", "Muddatidagi qarz", "Qaytarilgan"],
            datasets: [{
              data: [overdueTotal, onTimeTotal, paidTotal],
              backgroundColor: ['#e11d48', '#f59e0b', '#059669'],
              borderWidth: 0
            }]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: { position: 'bottom' }
            }
          }
        });
      }

      function renderAll() {
        renderKPIs();
        renderList();
        renderProfileView();
        renderCharts();
      }

      function openCustomerProfile(customerId) {
        state.activeProfileCustomerId = customerId;
        state.profileTab = 'debts';
        state.profileDebtFilter = 'all';
        document.getElementById('profDebtFilter').value = 'all';
        renderProfileView();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }

      function confirmCustomerDuplicate(name, phone, excludedId) {
        const duplicate = window.qdCustomerUtils.findDuplicateCustomer(
          state.data.customers,
          name,
          phone,
          excludedId
        );
        if (!duplicate) return true;

        const reason = duplicate.sameName && duplicate.samePhone
          ? 'shu ism va telefon raqami bilan mijoz bor'
          : duplicate.samePhone
            ? 'shu telefon raqami boshqa mijozda bor'
            : 'shu ism bilan mijoz bor';
        const phoneNote = duplicate.samePhone
          ? 'Mavjud mijozni tanlasangiz, uning qarzlari bitta tarixda saqlanadi. '
          : '';
        return window.confirm(
          `Ogohlantirish: ${reason} (${duplicate.customer.name}). ${phoneNote}Yangi mijoz sifatida davom etasizmi?`
        );
      }

      function openModal(id) {
        document.getElementById(id).classList.remove('hidden');
      }

      function closeModal(id) {
        document.getElementById(id).classList.add('hidden');
      }

      function openDebtModal(presetCustomerId) {
        const select = document.getElementById('debtExistingCustomer');
        select.innerHTML = `<option value="__new__">+ Yangi mijoz qo'shish</option>` +
          state.data.customers.map(c => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');

        document.getElementById('debtForm').reset();
        document.getElementById('debtFormError').classList.add('hidden');
        document.getElementById('debtDate').value = getToday();
        document.getElementById('debtDueDate').value = addDays(getToday(), 7);

        if (presetCustomerId) {
          select.value = presetCustomerId;
          document.getElementById('newCustomerFields').classList.add('hidden');
          const c = state.data.customers.find(x => x.id === presetCustomerId);
          document.getElementById('debtModalTitle').textContent = (c ? c.name : 'Mijoz') + ' — yangi qarz yozish';
        } else {
          select.value = '__new__';
          document.getElementById('newCustomerFields').classList.remove('hidden');
          document.getElementById('debtModalTitle').textContent = 'Yangi qarz yozish';
        }
        openModal('debtModal');
      }

      function openCustomerEditModal() {
        const customer = state.data.customers.find(item => item.id === state.activeProfileCustomerId);
        if (!customer) return;
        document.getElementById('customerEditId').value = customer.id;
        document.getElementById('customerEditName').value = customer.name;
        document.getElementById('customerEditPhone').value = customer.phone || '';
        document.getElementById('customerEditError').classList.add('hidden');
        openModal('customerEditModal');
        document.getElementById('customerEditName').focus();
      }

      function openPaymentModal(customerId, targetDebtId) {
        const c = state.data.customers.find(x => x.id === customerId);
        if (!c) return;
        const s = getCustomerSummary(c);
        const { debts } = getCustomerBreakdown(c);
        const targetDebt = targetDebtId ? debts.find(d => d.id === targetDebtId) : null;

        document.getElementById('paymentForm').reset();
        document.getElementById('payFormError').classList.add('hidden');
        document.getElementById('payCustomerId').value = customerId;
        document.getElementById('payTargetDebtId').value = targetDebt ? targetDebt.id : '';
        document.getElementById('payCustomerName').textContent = c.name;

        if (targetDebt) {
          document.getElementById('paymentModalTitle').textContent = "Tanlangan qarz bo'yicha to'lov";
          document.getElementById('payContextLabel').textContent = targetDebt.note || formatDateUz(targetDebt.date);
          document.getElementById('payCurrency').value = targetDebt.currency;
          document.getElementById('payAmount').value = targetDebt.remaining;
          document.getElementById('payCurrentBalance').textContent = formatMoney(targetDebt.remaining, targetDebt.currency);
        } else {
          document.getElementById('paymentModalTitle').textContent = "To'lov qabul qilish";
          document.getElementById('payContextLabel').textContent = "Joriy umumiy qarz qoldig'i";
          const defaultCurrency = s.balUzs > 0 ? 'UZS' : 'USD';
          const defaultBal = defaultCurrency === 'UZS' ? s.balUzs : s.balUsd;
          document.getElementById('payCurrency').value = defaultCurrency;
          document.getElementById('payAmount').value = defaultBal;
          document.getElementById('payCurrentBalance').textContent =
            (s.balUzs > 0 ? formatMoney(s.balUzs, 'UZS') : '') +
            (s.balUsd > 0 ? (s.balUzs > 0 ? ' + ' : '') + formatMoney(s.balUsd, 'USD') : '');
        }

        document.getElementById('payDate').value = getToday();
        openModal('paymentModal');
      }

      function sendSmsReminder(customerId) {
        const c = state.data.customers.find(x => x.id === customerId);
        if (!c) return;
        const s = getCustomerSummary(c);
        if (!s.hasDebt) {
          showToast("Bu mijozning qarzi yo'q");
          return;
        }
        if (!c.phone) {
          showToast("Mijoz telefon raqami kiritilmagan");
          return;
        }
        const shop = state.data.shopName || 'Do\'kon';
        const shopPhone = state.data.shopPhone || '';
        const amountText = (s.balUzs > 0 ? formatMoney(s.balUzs, 'UZS') : '') +
          (s.balUsd > 0 ? (s.balUzs > 0 ? ' va ' : '') + formatMoney(s.balUsd, 'USD') : '');
        const dueText = s.earliestOpenDue
          ? (s.isOverdue
            ? ' To‘lov muddati ' + formatDateUz(s.earliestOpenDue) + ' kuni o‘tib ketgan.'
            : ' Belgilangan to‘lov muddati: ' + formatDateUz(s.earliestOpenDue) + '.')
          : '';
        const template = s.isOverdue
          ? (state.data.smsOverdueTemplate || "Hurmatli {name}, \"{shop}\" do'konidagi {amount} miqdordagi qarzingiz muddatiga amal qilinmagan.{dueDate} Iltimos, qarzni imkon qadar tezroq yopishga e'tibor qarating.{shopPhone} Rahmat!")
          : (state.data.smsDueTemplate || "Assalomu alaykum, {name}. {shop} do'konidan joriy qarz qoldig'ingiz: {amount}.{dueDate} Imkon bo'lganda belgilangan muddatda to'lab qo'yishingizni so'raymiz.{shopPhone} Rahmat!");
        const msg = template
          .replaceAll('{name}', c.name)
          .replaceAll('{shop}', shop)
          .replaceAll('{amount}', amountText)
          .replaceAll('{dueDate}', dueText)
          .replaceAll('{shopPhone}', shopPhone ? ' Aloqa: ' + shopPhone : '');
        const recipient = c.phone.replace(/[^\d+]/g, '');
        const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent);
        const smsUrl = `sms:${recipient}${isIos ? '&body=' : '?body='}${encodeURIComponent(msg)}`;
        copyToClipboard(msg);
        window.location.href = smsUrl;
      }

      function askConfirm(title, message, onConfirm) {
        document.getElementById('confirmTitle').textContent = title;
        document.getElementById('confirmMessage').textContent = message;
        state.pendingConfirmAction = onConfirm;
        openModal('confirmModal');
      }

      async function enterApp(user, payload) {
        sessionUser = user;
        const result = payload || await apiRequest('/api/data');
        state.data = normalizeData(result.data);
        dataVersion = result.version;
        if (result.conflict) setOfflineBanner('conflict');
        else if (result.pending) setOfflineBanner('pending');
        else if (result.offline) setOfflineBanner('offline');
        document.getElementById('currentUserName').textContent =
          `${user.name} · ${user.role === 'owner' ? 'Egasi' : 'Yordamchi'}`;
        document.getElementById('userSessionControls').classList.remove('hidden');
        document.getElementById('ownerHelperPanel').classList.toggle('hidden', user.role !== 'owner');
        document.getElementById('ownerShopSettings').classList.toggle('hidden', user.role !== 'owner');
        document.getElementById('ownerSmsSettings').classList.toggle('hidden', user.role !== 'owner');
        document.getElementById('ownerMaintenance').classList.toggle('hidden', user.role !== 'owner');
        document.getElementById('ownerImportAction').classList.toggle('hidden', user.role !== 'owner');
        renderAll();
      }

      async function initializeAuthentication() {
        try {
          const session = await apiRequest('/api/session');
          if (!session.authenticated) {
            window.location.replace('/');
            return;
          }
          await enterApp(session.user);
        } catch (error) {
          if (String(error && error.code || '').startsWith('offline/')) {
            const header = document.querySelector('header');
            const main = document.querySelector('main');
            if (header) header.classList.add('hidden');
            if (main) main.classList.add('hidden');
            setOfflineBanner('offline', error.message);
            return;
          }
          window.location.replace('/');
        }
      }

      document.getElementById('btnLogout').addEventListener('click', async () => {
        try {
          await apiRequest('/api/logout', { method: 'POST' });
          window.location.replace('/');
        } catch (error) {
          showToast(error.message);
        }
      });

      async function renderHelpers() {
        const result = await apiRequest('/api/helpers');
        const list = document.getElementById('helperList');
        if (!result.helpers.length) {
          list.innerHTML = '<p class="text-xs text-slate-400">Hali yordamchi qo‘shilmagan.</p>';
          return;
        }
        list.innerHTML = result.helpers.map(helper => `
          <div class="flex items-center justify-between gap-2 rounded-xl border border-slate-200 p-3">
            <div class="min-w-0">
              <div class="text-sm font-semibold text-slate-800 truncate">${escapeHtml(helper.name)}</div>
              <div class="text-xs text-slate-500">${escapeHtml(helper.phone)} · Login: <strong>${escapeHtml(helper.login)}</strong></div>
              <div class="text-[11px] ${helper.active ? 'text-emerald-700' : 'text-rose-600'}">${helper.active ? 'Faol' : 'O‘chirilgan'}</div>
            </div>
            <button type="button" data-helper-id="${escapeHtml(helper.id)}" data-helper-active="${helper.active ? 'true' : 'false'}" class="shrink-0 px-2.5 py-1.5 rounded-lg text-xs font-semibold ${helper.active ? 'bg-rose-50 text-rose-700 hover:bg-rose-100' : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'}">${helper.active ? 'O‘chirish' : 'Faollashtirish'}</button>
          </div>
        `).join('');
      }

      document.getElementById('helperForm').addEventListener('submit', async (event) => {
        event.preventDefault();
        const button = event.currentTarget.querySelector('button[type="submit"]');
        button.disabled = true;
        document.getElementById('helperCredentials').classList.add('hidden');
        try {
          const result = await apiRequest('/api/helpers', {
            method: 'POST',
            body: {
              name: document.getElementById('helperNameInput').value.trim(),
              phone: document.getElementById('helperPhoneInput').value.trim()
            }
          });
          const credentials = document.getElementById('helperCredentials');
          credentials.textContent = `Yordamchi qo‘shildi. Login: ${result.helper.login}. Parol (telefon raqami): ${result.password}.`;
          credentials.classList.remove('hidden');
          event.currentTarget.reset();
          await renderHelpers();
        } catch (error) {
          showToast(error.message);
        } finally {
          button.disabled = false;
        }
      });

      document.getElementById('helperList').addEventListener('click', async (event) => {
        const button = event.target.closest('button[data-helper-id]');
        if (!button) return;
        button.disabled = true;
        try {
          await apiRequest(`/api/helpers/${encodeURIComponent(button.dataset.helperId)}`, {
            method: 'PATCH',
            body: { active: button.dataset.helperActive !== 'true' }
          });
          await renderHelpers();
        } catch (error) {
          showToast(error.message);
          button.disabled = false;
        }
      });

      // Event Listeners
      document.getElementById('btnLogoHome').addEventListener('click', () => {
        state.activeProfileCustomerId = null;
        renderProfileView();
      });

      document.getElementById('btnBackToDashboard').addEventListener('click', () => {
        state.activeProfileCustomerId = null;
        renderProfileView();
      });

      document.getElementById('btnNewDebt').addEventListener('click', () => {
        openDebtModal(state.activeProfileCustomerId || null);
      });
      document.getElementById('btnEmptyAdd').addEventListener('click', () => openDebtModal(null));

      document.getElementById('btnOpenStats').addEventListener('click', () => {
        state.statsOpen = !state.statsOpen;
        document.getElementById('statsPanel').classList.toggle('hidden', !state.statsOpen);
        if (state.statsOpen) renderCharts();
      });

      document.getElementById('btnCloseStats').addEventListener('click', () => {
        state.statsOpen = false;
        document.getElementById('statsPanel').classList.add('hidden');
      });

      document.getElementById('btnOpenBackup').addEventListener('click', () => {
        document.getElementById('shopNameInput').value = state.data.shopName || '';
        document.getElementById('shopPhoneInput').value = state.data.shopPhone || '';
        document.getElementById('smsOverdueTemplateInput').value = state.data.smsOverdueTemplate || "Hurmatli {name}, \"{shop}\" do'konidagi {amount} miqdordagi qarzingiz muddatiga amal qilinmagan.{dueDate} Iltimos, qarzni imkon qadar tezroq yopishga e'tibor qarating.{shopPhone} Rahmat!";
        document.getElementById('smsDueTemplateInput').value = state.data.smsDueTemplate || "Assalomu alaykum, {name}. {shop} do'konidan joriy qarz qoldig'ingiz: {amount}.{dueDate} Imkon bo'lganda belgilangan muddatda to'lab qo'yishingizni so'raymiz.{shopPhone} Rahmat!";
        if (sessionUser && sessionUser.role === 'owner') {
          renderHelpers().catch(error => showToast(error.message));
        }
        openModal('backupModal');
      });

      document.querySelectorAll('.close-modal').forEach(btn => {
        btn.addEventListener('click', () => closeModal(btn.dataset.target));
      });

      document.getElementById('searchInput').addEventListener('input', (e) => {
        state.search = e.target.value;
        document.getElementById('btnClearSearch').classList.toggle('hidden', !state.search);
        renderList();
      });

      document.getElementById('btnClearSearch').addEventListener('click', () => {
        state.search = '';
        document.getElementById('searchInput').value = '';
        document.getElementById('btnClearSearch').classList.add('hidden');
        renderList();
      });

      document.getElementById('sortSelect').addEventListener('change', (e) => {
        state.sort = e.target.value;
        renderList();
      });

      document.getElementById('filterPills').addEventListener('click', (e) => {
        const btn = e.target.closest('.filter-pill');
        if (!btn) return;
        state.filter = btn.dataset.filter;
        document.querySelectorAll('.filter-pill').forEach(p => {
          const active = p.dataset.filter === state.filter;
          p.className = `filter-pill px-3 py-1.5 rounded-lg text-xs font-semibold transition ${active ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`;
        });
        renderList();
      });

      document.getElementById('customerList').addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-action]');
        if (btn) {
          const id = btn.dataset.id;
          const action = btn.dataset.action;
          if (action === 'add-debt') openDebtModal(id);
          else if (action === 'pay') openPaymentModal(id, null);
          else if (action === 'profile') openCustomerProfile(id);
          else if (action === 'sms') sendSmsReminder(id);
          return;
        }
        if (e.target.closest('a[href^="tel:"]')) return;
        const card = e.target.closest('[data-open-profile]');
        if (card) {
          openCustomerProfile(card.dataset.openProfile);
        }
      });

      // Profile interactions
      document.getElementById('profBtnAddDebt').addEventListener('click', () => {
        openDebtModal(state.activeProfileCustomerId);
      });
      document.getElementById('profBtnPay').addEventListener('click', () => {
        openPaymentModal(state.activeProfileCustomerId, null);
      });
      document.getElementById('profBtnEditCustomer').addEventListener('click', openCustomerEditModal);
      document.getElementById('profBtnCopySms').addEventListener('click', () => {
        sendSmsReminder(state.activeProfileCustomerId);
      });
      document.getElementById('customerEditForm').addEventListener('submit', event => {
        event.preventDefault();
        const id = document.getElementById('customerEditId').value;
        const customer = state.data.customers.find(item => item.id === id);
        const name = document.getElementById('customerEditName').value.trim();
        const phone = document.getElementById('customerEditPhone').value.trim();
        const error = document.getElementById('customerEditError');
        if (!customer) return;
        if (!name) {
          error.textContent = 'Mijoz ismini kiriting.';
          error.classList.remove('hidden');
          return;
        }
        if (!confirmCustomerDuplicate(name, phone, id)) return;
        customer.name = name;
        customer.phone = phone;
        closeModal('customerEditModal');
        renderAll();
        saveWithToast('Mijoz ma’lumotlari yangilandi');
      });
      document.getElementById('profBtnDeleteCustomer').addEventListener('click', () => {
        const cid = state.activeProfileCustomerId;
        const c = state.data.customers.find(x => x.id === cid);
        if (!c) return;
        askConfirm("Mijozni o'chirish", `"${c.name}" va uning barcha qarz tarixi o'chiriladi. Davom etasizmi?`, () => {
          state.data.customers = state.data.customers.filter(x => x.id !== cid);
          state.activeProfileCustomerId = null;
          renderAll();
          saveWithToast("Mijoz o'chirildi");
        });
      });

      document.getElementById('profileTabs').addEventListener('click', (e) => {
        const btn = e.target.closest('.prof-tab');
        if (!btn) return;
        state.profileTab = btn.dataset.tab;
        renderProfileView();
      });

      document.getElementById('profDebtFilter').addEventListener('change', (e) => {
        state.profileDebtFilter = e.target.value;
        renderProfileView();
      });

      document.getElementById('profTabContent').addEventListener('click', (e) => {
        const payBtn = e.target.closest('button[data-pay-debt]');
        if (payBtn) {
          openPaymentModal(state.activeProfileCustomerId, payBtn.dataset.payDebt);
          return;
        }
        const delBtn = e.target.closest('button[data-delete-tx]');
        if (delBtn) {
          const txId = delBtn.dataset.deleteTx;
          const c = state.data.customers.find(x => x.id === state.activeProfileCustomerId);
          if (!c) return;
          askConfirm("Yozuvni o'chirish", "Tanlangan qarz yoki to'lov yozuvini o'chirishni tasdiqlaysizmi?", () => {
            c.transactions = c.transactions.filter(t => t.id !== txId);
            renderAll();
            saveWithToast("Yozuv o'chirildi");
          });
        }
      });

      document.getElementById('debtExistingCustomer').addEventListener('change', (e) => {
        const isNew = e.target.value === '__new__';
        document.getElementById('newCustomerFields').classList.toggle('hidden', !isNew);
      });

      document.querySelectorAll('.due-preset').forEach(btn => {
        btn.addEventListener('click', () => {
          const base = document.getElementById('debtDate').value || getToday();
          const days = parseInt(btn.dataset.days, 10) || 7;
          document.getElementById('debtDueDate').value = addDays(base, days);
        });
      });

      document.getElementById('debtForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const errEl = document.getElementById('debtFormError');
        const selected = document.getElementById('debtExistingCustomer').value;
        const amount = parseFloat(document.getElementById('debtAmount').value);
        const currency = document.getElementById('debtCurrency').value;
        const note = document.getElementById('debtNote').value.trim();
        const date = document.getElementById('debtDate').value || getToday();
        const dueDate = document.getElementById('debtDueDate').value;

        if (!amount || amount <= 0) {
          errEl.textContent = "To'g'ri qarz summasini kiriting.";
          errEl.classList.remove('hidden');
          return;
        }
        if (date > getToday()) {
          errEl.textContent = "Qarz olish sanasi kelajak sanada bo'lishi mumkin emas.";
          errEl.classList.remove('hidden');
          return;
        }
        if (dueDate && dueDate < date) {
          errEl.textContent = "Qaytarish muddati qarz olingan kundan oldin bo'lishi mumkin emas.";
          errEl.classList.remove('hidden');
          return;
        }

        let customer = null;
        if (selected === '__new__') {
          const name = document.getElementById('debtCustomerName').value.trim();
          const phone = document.getElementById('debtCustomerPhone').value.trim();
          if (!name) {
            errEl.textContent = "Yangi mijoz ismini kiriting.";
            errEl.classList.remove('hidden');
            return;
          }
          if (!confirmCustomerDuplicate(name, phone, null)) return;
          customer = { id: uid('c'), name, phone, transactions: [] };
          state.data.customers.unshift(customer);
        } else {
          customer = state.data.customers.find(c => c.id === selected);
          if (!customer) return;
        }

        customer.transactions.push({
          id: uid('t'),
          type: 'debt',
          amount,
          currency,
          note,
          date,
          dueDate
        });

        closeModal('debtModal');
        renderAll();
        saveWithToast('Qarz muvaffaqiyatli yozildi');
      });

      document.getElementById('btnPayFull').addEventListener('click', () => {
        const cid = document.getElementById('payCustomerId').value;
        const targetDebtId = document.getElementById('payTargetDebtId').value;
        const c = state.data.customers.find(x => x.id === cid);
        if (!c) return;
        const cur = document.getElementById('payCurrency').value;
        if (targetDebtId) {
          const { debts } = getCustomerBreakdown(c);
          const td = debts.find(d => d.id === targetDebtId);
          if (td) {
            document.getElementById('payAmount').value = td.remaining;
            return;
          }
        }
        const s = getCustomerSummary(c);
        document.getElementById('payAmount').value = cur === 'USD' ? s.balUsd : s.balUzs;
      });

      document.getElementById('btnPayHalf').addEventListener('click', () => {
        const cid = document.getElementById('payCustomerId').value;
        const targetDebtId = document.getElementById('payTargetDebtId').value;
        const c = state.data.customers.find(x => x.id === cid);
        if (!c) return;
        const cur = document.getElementById('payCurrency').value;
        if (targetDebtId) {
          const { debts } = getCustomerBreakdown(c);
          const td = debts.find(d => d.id === targetDebtId);
          if (td) {
            document.getElementById('payAmount').value = Math.round(td.remaining / 2);
            return;
          }
        }
        const s = getCustomerSummary(c);
        const bal = cur === 'USD' ? s.balUsd : s.balUzs;
        document.getElementById('payAmount').value = Math.round(bal / 2);
      });

      document.getElementById('paymentForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const errEl = document.getElementById('payFormError');
        const cid = document.getElementById('payCustomerId').value;
        const targetDebtId = document.getElementById('payTargetDebtId').value;
        const amount = parseFloat(document.getElementById('payAmount').value);
        const currency = document.getElementById('payCurrency').value;
        const method = document.getElementById('payMethod').value;
        const date = document.getElementById('payDate').value || getToday();
        const note = document.getElementById('payNote').value.trim();

        if (!amount || amount <= 0) {
          errEl.textContent = "To'lov summasi 0 dan katta bo'lishi kerak.";
          errEl.classList.remove('hidden');
          return;
        }
        if (date > getToday()) {
          errEl.textContent = "To'lov sanasi kelajak sanada bo'lishi mumkin emas.";
          errEl.classList.remove('hidden');
          return;
        }

        const c = state.data.customers.find(x => x.id === cid);
        if (!c) return;
        let availableBalance = 0;
        if (targetDebtId) {
          const { debts } = getCustomerBreakdown(c);
          const targetDebt = debts.find(d => d.id === targetDebtId);
          if (targetDebt && targetDebt.currency === currency) {
            availableBalance = targetDebt.remaining;
          }
        } else {
          const summary = getCustomerSummary(c);
          availableBalance = currency === 'USD' ? summary.balUsd : summary.balUzs;
        }
        if (amount > availableBalance) {
          errEl.textContent = "To'lov summasi mavjud qarz qoldig'idan oshmasligi kerak.";
          errEl.classList.remove('hidden');
          return;
        }

        c.transactions.push({
          id: uid('t'),
          type: 'payment',
          amount,
          currency,
          method,
          note,
          date,
          targetDebtId: targetDebtId || undefined
        });

        closeModal('paymentModal');
        renderAll();
        saveWithToast("To'lov qabul qilindi");
      });

      document.getElementById('btnSaveShopName').addEventListener('click', () => {
        state.data.shopName = document.getElementById('shopNameInput').value.trim() || 'Qarz Daftari';
        state.data.shopPhone = document.getElementById('shopPhoneInput').value.trim();
        state.data.smsOverdueTemplate = document.getElementById('smsOverdueTemplateInput').value.trim();
        state.data.smsDueTemplate = document.getElementById('smsDueTemplateInput').value.trim();
        renderKPIs();
        saveWithToast("Do'kon sozlamalari saqlandi");
      });

      document.getElementById('btnExportJson').addEventListener('click', () => {
        const blob = new Blob([JSON.stringify(state.data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `qarz-daftari-${getToday()}.json`;
        a.click();
        URL.revokeObjectURL(url);
        showToast('Zaxira fayli yuklab olindi');
      });

      document.getElementById('btnExportCsv').addEventListener('click', () => {
        const escapeCsv = (value) => '"' + String(value ?? '').replace(/"/g, '""') + '"';
        const rows = [];

        rows.push(['MIJOZLAR QOLDIQLARI']);
        rows.push([
          'Mijoz',
          'Telefon',
          'Jami qarz (UZS)',
          'Jami tolov (UZS)',
          'Qoldiq qarz (UZS)',
          'Jami qarz (USD)',
          'Jami tolov (USD)',
          'Qoldiq qarz (USD)',
          'Holat',
          'Kechikish kunlari',
          'Eng yaqin muddat'
        ]);

        state.data.customers.forEach(c => {
          const summary = getCustomerSummary(c);
          const status = !summary.hasDebt
            ? 'Yopilgan'
            : summary.isOverdue
              ? 'Muddati otgan'
              : 'Muddatida';
          rows.push([
            c.name,
            c.phone || '',
            summary.debtUzs,
            summary.paidUzs,
            summary.balUzs,
            summary.debtUsd,
            summary.paidUsd,
            summary.balUsd,
            status,
            summary.isOverdue ? summary.overdueDays : 0,
            summary.earliestOpenDue ? formatDateUz(summary.earliestOpenDue) : ''
          ]);
        });

        rows.push([]);
        rows.push(['BARCHA AMALLAR']);
        rows.push([
          'Mijoz',
          'Telefon',
          'Amal turi',
          'Summa',
          'Valyuta',
          'Sana',
          'Qaytarish muddati',
          'Holat',
          'Izoh',
          "To'lov turi"
        ]);

        state.data.customers.forEach(c => {
          const breakdown = getCustomerBreakdown(c);
          (c.transactions || []).forEach(t => {
            let status = '';
            if (t.type === 'debt') {
              const debt = breakdown.debts.find(d => d.id === t.id);
              status = debt
                ? (debt.isClosed ? 'Yopilgan' : debt.isOverdue ? 'Muddati otgan' : 'Ochilgan')
                : 'Ochilgan';
            } else {
              status = "To'lov qabul qilindi";
            }
            rows.push([
              c.name,
              c.phone || '',
              t.type === 'debt' ? 'Qarz' : "To'lov",
              t.amount,
              t.currency || 'UZS',
              t.date ? formatDateUz(t.date) : '',
              t.dueDate ? formatDateUz(t.dueDate) : '',
              status,
              t.note || '',
              t.type === 'payment' ? (t.method || 'Naqd') : ''
            ]);
          });
        });
        const csv = '\uFEFFsep=;\r\n' + rows
          .map(r => r.map(escapeCsv).join(';'))
          .join('\r\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `qarz-daftari-${getToday()}.csv`;
        a.click();
        URL.revokeObjectURL(url);
        showToast('Tushunarli Excel (CSV) fayli yuklab olindi');
      });

      document.getElementById('importFileInput').addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          try {
            const parsed = JSON.parse(reader.result);
            if (parsed && Array.isArray(parsed.customers)) {
              state.data = normalizeData(parsed);
              state.activeProfileCustomerId = null;
              renderAll();
              closeModal('backupModal');
              saveWithToast('Ma\'lumotlar muvaffaqiyatli tiklandi');
            } else {
              showToast('Fayl formati noto\'g\'ri');
            }
          } catch (err) {
            showToast('Faylni o\'qishda xatolik');
          }
        };
        reader.readAsText(file);
        e.target.value = '';
      });

      document.getElementById('btnClearAllData').addEventListener('click', () => {
        askConfirm("Hammasini tozalash", "Barcha mijozlar va qarz yozuvlari o'chiriladi. Yangi do'kon ro'yxatini boshlash uchun qulay.", () => {
          state.data.customers = [];
          state.activeProfileCustomerId = null;
          closeModal('backupModal');
          renderAll();
          saveWithToast("Ro'yxat tozalandi");
        });
      });

      document.getElementById('btnLoadSampleData').addEventListener('click', () => {
        askConfirm("Namuna ma'lumotlarni yuklash", "Hozirgi ro'yxat o'rniga namuna mijozlar yuklansinmi?", () => {
          state.data = getSampleData();
          state.activeProfileCustomerId = null;
          closeModal('backupModal');
          renderAll();
          saveWithToast("Namuna ma'lumotlar yuklandi");
        });
      });

      document.getElementById('btnConfirmCancel').addEventListener('click', () => {
        state.pendingConfirmAction = null;
        closeModal('confirmModal');
      });

      document.getElementById('btnConfirmOk').addEventListener('click', () => {
        const fn = state.pendingConfirmAction;
        state.pendingConfirmAction = null;
        closeModal('confirmModal');
        if (typeof fn === 'function') fn();
      });

      // Init
      function updateRealtimeDate() {
        const dateEl = document.getElementById('currentDateDisplay');
        if (dateEl) dateEl.textContent = '• ' + formatDateUz(getToday());
        if (sessionUser) renderAll();
      }

      lucide.createIcons();
      initializeAuthentication();
      updateRealtimeDate();
      window.setInterval(updateRealtimeDate, 60 * 1000);
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) updateRealtimeDate();
      });
    })();
