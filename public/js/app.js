const state = {
  settings: { businessName: 'TuyiTek Workshop & Store', currencySymbol: '₦', workerPhone: '', ownerEmail: '' },
  transactions: [],
  jobs: [],
  debts: [],
  webhooks: [],
  webhookLogs: [],
  summaries: { daily: null, weekly: null },
  currentTab: 'summary',
  summaryPeriod: 'daily'
};

const TAB_META = {
  summary: ['Business Summary', 'Daily & weekly snapshot of your sales, expenses, jobs, and debts'],
  ledger: ['Voice Ledger', 'Record sales and expenses by voice or quick entry'],
  jobs: ['Job Booking', 'Book customer jobs, track due dates, and record payments straight to your ledger'],
  debts: ['Debts', 'Track who owes you and who you owe with quick WhatsApp reminders'],
  webhooks: ['Admin Panel', 'Hidden developer workspace for webhooks, automation, and nightly backup settings'],
  settings: ['Settings', 'Update your business name, currency symbol, and default contact info']
};

function fmtMoney(amount) {
  const sym = state.settings.currencySymbol || '₦';
  return `${sym}${Number(amount || 0).toLocaleString()}`;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add('hidden'), 3200);
}

const CACHE_KEY = 'tuyitek_bp_cache_v1';
const QUEUE_KEY = 'tuyitek_bp_offline_queue_v1';
const LANG_KEY = 'tuyitek_bp_voice_lang';
const TOKEN_KEY = 'tuyitek_bp_token';
const USER_KEY = 'tuyitek_bp_user';

function getAuthHeaders() {
  const token = localStorage.getItem(TOKEN_KEY);
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function showAuthScreen(show) {
  const el = document.getElementById('auth-screen');
  if (el) el.style.display = show ? 'flex' : 'none';
  const logoutBtn = document.getElementById('logout-btn');
  const userBadge = document.getElementById('user-badge');
  const user = JSON.parse(localStorage.getItem(USER_KEY) || 'null');
  if (logoutBtn) logoutBtn.style.display = !show && user ? 'inline-flex' : 'none';
  if (userBadge) userBadge.textContent = user ? `${user.name} (${user.email})` : '';
}

const VOICE_LANG_MAP = {
  'en-NG': 'en-NG',
  'yo-NG': 'yo-NG',
  'pcm-NG': 'en-NG',
  'ig-NG': 'ig-NG',
  'ha-NG': 'ha-NG'
};

function updateOnlineBadge() {
  const el = document.getElementById('online-status');
  if (!el) return;
  const qLen = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]').length;
  if (navigator.onLine) {
    el.className = 'pill pill-green';
    el.textContent = qLen > 0 ? `Online (${qLen} syncing)` : 'Online';
  } else {
    el.className = 'pill pill-orange';
    el.textContent = qLen > 0 ? `Offline (${qLen} queued)` : 'Offline';
  }
}

async function flushOfflineQueue() {
  if (!navigator.onLine) return;
  const queue = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
  if (!queue.length) return;
  const remaining = [];
  let synced = 0;
  for (const item of queue) {
    try {
      await fetch(item.path, {
        method: item.method || 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(item.body)
      });
      synced++;
    } catch (err) {
      remaining.push(item);
    }
  }
  localStorage.setItem(QUEUE_KEY, JSON.stringify(remaining));
  updateOnlineBadge();
  if (synced > 0) showToast(`Synced ${synced} offline item(s)!`);
}

async function api(path, options = {}) {
  try {
    const res = await fetch(path, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders(), ...(options.headers || {}) }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  } catch (err) {
    // Queue POST writes when offline
    if ((!navigator.onLine || err.name === 'TypeError') && options.method === 'POST' && options.body) {
      const queue = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
      queue.push({ path, method: 'POST', body: JSON.parse(options.body), queuedAt: new Date().toISOString() });
      localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
      updateOnlineBadge();
      showToast('Saved offline — will sync when back online.');
      return { offlineQueued: true };
    }
    throw err;
  }
}

async function refreshAll() {
  try {
    await flushOfflineQueue();
    const data = await api('/api/bootstrap');
    Object.assign(state, data);
    localStorage.setItem(CACHE_KEY, JSON.stringify(data));
    renderAll();
  } catch (err) {
    const cached = localStorage.getItem(CACHE_KEY);
    if (cached) {
      Object.assign(state, JSON.parse(cached));
      renderAll();
      showToast('Offline mode: showing cached business data.');
    } else {
      throw err;
    }
  } finally {
    updateOnlineBadge();
  }
}

function switchTab(tab) {
  state.currentTab = tab;
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
  const target = document.getElementById(`tab-${tab}`);
  if (target) target.classList.add('active');

  document.querySelectorAll('.nav-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });

  const [title, subtitle] = TAB_META[tab] || ['TuyiTek Business Pack', ''];
  document.getElementById('page-title').textContent = title;
  document.getElementById('page-subtitle').textContent = subtitle;
}

function renderAll() {
  document.getElementById('biz-badge').textContent = state.settings.businessName || 'TuyiTek';
  renderSummary();
  renderLedger();
  renderJobs();
  renderDebts();
  renderWebhooks();
  renderSettings();
}

function renderSummary() {
  const sum = state.summaries[state.summaryPeriod];
  if (!sum) return;

  document.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.period === state.summaryPeriod);
  });

  document.getElementById('summary-range-pill').textContent =
    sum.period === 'weekly' ? `${sum.startDate} → ${sum.endDate}` : sum.endDate;

  const f = sum.financials;
  const j = sum.jobs;
  const d = sum.debts;

  document.getElementById('summary-kpis').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">Revenue</div>
      <div class="kpi-value">${fmtMoney(f.revenue)}</div>
      <div class="kpi-sub">${f.transactionCount} entries</div>
    </div>
    <div class="kpi-card orange">
      <div class="kpi-label">Expenses</div>
      <div class="kpi-value">${fmtMoney(f.expenses)}</div>
      <div class="kpi-sub">Outflows in period</div>
    </div>
    <div class="kpi-card ${f.netProfit >= 0 ? '' : 'red'}">
      <div class="kpi-label">Net Profit</div>
      <div class="kpi-value">${fmtMoney(f.netProfit)}</div>
      <div class="kpi-sub">${f.profitMargin}% margin</div>
    </div>
    <div class="kpi-card purple">
      <div class="kpi-label">Active Jobs</div>
      <div class="kpi-value">${j.active}</div>
      <div class="kpi-sub">Due soon: ${j.dueSoon} · Overdue: ${j.overdue}</div>
    </div>
    <div class="kpi-card orange">
      <div class="kpi-label">Owed to You</div>
      <div class="kpi-value">${fmtMoney(d.receivables)}</div>
      <div class="kpi-sub">You owe: ${fmtMoney(d.payables)}</div>
    </div>
  `;

  document.getElementById('summary-narrative').textContent = sum.narrativeText;

  const catEl = document.getElementById('summary-categories');
  const incomeEntries = Object.entries(f.incomeByCategory || {});
  const expenseEntries = Object.entries(f.expenseByCategory || {});
  if (!incomeEntries.length && !expenseEntries.length) {
    catEl.innerHTML = `<div class="empty-state">No transactions in this ${sum.period} window yet.</div>`;
    return;
  }

  catEl.innerHTML = [
    ...incomeEntries.map(([cat, amt]) => `
      <div class="list-item">
        <div class="list-item-top">
          <span>${escapeHtml(cat)} <span class="pill pill-green">Income</span></span>
          <span class="amount-income">+${fmtMoney(amt)}</span>
        </div>
      </div>
    `),
    ...expenseEntries.map(([cat, amt]) => `
      <div class="list-item">
        <div class="list-item-top">
          <span>${escapeHtml(cat)} <span class="pill pill-red">Expense</span></span>
          <span class="amount-expense">-${fmtMoney(amt)}</span>
        </div>
      </div>
    `)
  ].join('');
}

function renderLedger() {
  const query = (document.getElementById('ledger-search').value || '').toLowerCase();
  const list = state.transactions.filter((t) =>
    `${t.description} ${t.category} ${t.type}`.toLowerCase().includes(query)
  );
  const el = document.getElementById('ledger-list');
  if (!list.length) {
    el.innerHTML = `<div class="empty-state">No ledger entries found.</div>`;
    return;
  }
  el.innerHTML = list.map((t) => `
    <div class="list-item">
      <div class="list-item-top">
        <span>${escapeHtml(t.description)}</span>
        <span class="${t.type === 'income' ? 'amount-income' : 'amount-expense'}">
          ${t.type === 'income' ? '+' : '-'}${fmtMoney(t.amount)}
        </span>
      </div>
      <div class="list-item-meta">
        ${escapeHtml(t.category)} · ${escapeHtml(t.date)} · ${escapeHtml(t.source || 'manual')}
      </div>
      <div class="list-item-actions">
        <button class="btn btn-danger btn-sm" data-del-tx="${t.id}">Delete</button>
      </div>
    </div>
  `).join('');
}

function daysUntil(dateStr) {
  const today = new Date().toISOString().slice(0, 10);
  const a = new Date(today + 'T00:00:00');
  const b = new Date(dateStr + 'T00:00:00');
  return Math.round((b - a) / 86400000);
}

function renderJobs() {
  const query = (document.getElementById('job-search').value || '').toLowerCase();
  const list = [...state.jobs]
    .sort((a, b) => (a.collectionDate || '').localeCompare(b.collectionDate || ''))
    .filter((j) => `${j.customerName} ${j.item} ${j.details}`.toLowerCase().includes(query));

  document.getElementById('jobs-count-pill').textContent = `${state.jobs.length} jobs`;
  const el = document.getElementById('jobs-list');
  if (!list.length) {
    el.innerHTML = `<div class="empty-state">No jobs booked yet.</div>`;
    return;
  }

  el.innerHTML = list.map((j) => {
    const diff = daysUntil(j.collectionDate);
    let dueBadge = '';
    if (j.status !== 'completed') {
      if (diff < 0) dueBadge = `<span class="pill pill-red">Overdue</span>`;
      else if (diff <= 3) dueBadge = `<span class="pill pill-orange">Due soon</span>`;
    }
    const waNum = (j.customerPhone || '').replace(/[^\d]/g, '');
    const waText = encodeURIComponent(`Hello ${j.customerName}, update on your job: ${j.item}. Collection date: ${j.collectionDate}.`);
    return `
      <div class="list-item">
        <div class="list-item-top">
          <span>${escapeHtml(j.customerName)} — ${escapeHtml(j.item)}</span>
          ${dueBadge || `<span class="pill">${escapeHtml(j.status)}</span>`}
        </div>
        <div class="list-item-meta">
          Collection: <strong>${escapeHtml(j.collectionDate)}</strong> · Customer: ${escapeHtml(j.customerPhone)}
          ${j.price ? ` · Price: <strong>${fmtMoney(j.price)}</strong>` : ''}
        </div>
        ${j.details ? `<div class="list-item-meta">${escapeHtml(j.details)}</div>` : ''}
        <div class="list-item-actions">
          <select class="btn-sm" data-job-status="${j.id}">
            <option value="pending" ${j.status === 'pending' ? 'selected' : ''}>Pending</option>
            <option value="in_progress" ${j.status === 'in_progress' ? 'selected' : ''}>In Progress</option>
            <option value="ready" ${j.status === 'ready' ? 'selected' : ''}>Ready</option>
            <option value="completed" ${j.status === 'completed' ? 'selected' : ''}>Completed</option>
          </select>
          ${j.price > 0 && !j.paidToLedger
            ? `<button class="btn btn-primary btn-sm" data-pay-job="${j.id}">Record Payment</button>`
            : j.paidToLedger ? `<span class="pill pill-green">Paid ✓</span>` : ''}
          ${waNum ? `<a class="btn btn-secondary btn-sm" href="https://wa.me/${waNum}?text=${waText}" target="_blank" rel="noopener">WhatsApp</a>` : ''}
          <button class="btn btn-danger btn-sm" data-del-job="${j.id}">Delete</button>
        </div>
      </div>
    `;
  }).join('');
}

function renderDebts() {
  const openCount = state.debts.filter((d) => d.status !== 'paid').length;
  document.getElementById('debts-count-pill').textContent = `${openCount} open`;
  const el = document.getElementById('debts-list');
  if (!state.debts.length) {
    el.innerHTML = `<div class="empty-state">No debt records yet.</div>`;
    return;
  }

  el.innerHTML = state.debts.map((d) => {
    const waNum = (d.phone || '').replace(/[^\d]/g, '');
    const waMsg = encodeURIComponent(`Hello ${d.person}, friendly reminder regarding ${fmtMoney(d.amount)} (${d.note || 'balance'}). Thank you!`);
    return `
      <div class="list-item">
        <div class="list-item-top">
          <span>${escapeHtml(d.person)} <span class="pill ${d.type === 'receivable' ? 'pill-green' : 'pill-orange'}">${d.type === 'receivable' ? 'Owed to you' : 'You owe'}</span></span>
          <strong>${fmtMoney(d.amount)}</strong>
        </div>
        <div class="list-item-meta">
          ${d.note ? escapeHtml(d.note) + ' · ' : ''}${d.dueDate ? 'Due: ' + escapeHtml(d.dueDate) + ' · ' : ''}Status: ${escapeHtml(d.status)}
        </div>
        <div class="list-item-actions">
          ${d.status !== 'paid' ? `<button class="btn btn-primary btn-sm" data-settle-debt="${d.id}">Mark Paid</button>` : `<span class="pill pill-green">Settled</span>`}
          ${waNum && d.type === 'receivable' ? `<a class="btn btn-secondary btn-sm" href="https://wa.me/${waNum}?text=${waMsg}" target="_blank" rel="noopener">Remind</a>` : ''}
          <button class="btn btn-danger btn-sm" data-del-debt="${d.id}">Delete</button>
        </div>
      </div>
    `;
  }).join('');
}

function renderWebhooks() {
  const activeCount = state.webhooks.filter((w) => w.enabled && w.url).length;
  document.getElementById('wh-count-pill').textContent = `${activeCount} active`;

  const el = document.getElementById('webhooks-list');
  if (!state.webhooks.length) {
    el.innerHTML = `<div class="empty-state">No webhooks configured yet.</div>`;
  } else {
    el.innerHTML = state.webhooks.map((w) => `
      <div class="list-item">
        <div class="list-item-top">
          <span>${escapeHtml(w.name)}</span>
          <span class="pill ${w.enabled && w.url ? 'pill-green' : 'pill-orange'}">
            ${w.enabled && w.url ? 'Enabled' : 'Disabled'}
          </span>
        </div>
        <div class="list-item-meta">${w.url ? escapeHtml(w.url) : 'No URL configured yet'}</div>
        <div class="list-item-meta">Events: ${(w.events || []).map(escapeHtml).join(', ')}</div>
        <div class="list-item-actions">
          <button class="btn btn-secondary btn-sm" data-toggle-wh="${w.id}" data-enabled="${w.enabled ? '1' : '0'}">
            ${w.enabled ? 'Disable' : 'Enable'}
          </button>
          <button class="btn btn-orange btn-sm" data-test-wh="${w.id}">Send Test Ping</button>
          <button class="btn btn-danger btn-sm" data-del-wh="${w.id}">Delete</button>
        </div>
      </div>
    `).join('');
  }

  const logEl = document.getElementById('webhook-logs');
  if (!state.webhookLogs.length) {
    logEl.innerHTML = `<div class="empty-state">No webhook deliveries yet. Send a test ping or dispatch a summary!</div>`;
  } else {
    logEl.innerHTML = state.webhookLogs.map((l) => `
      <div class="list-item">
        <div class="list-item-top">
          <span>${escapeHtml(l.event)} → ${escapeHtml(l.webhookName)}</span>
          <span class="pill ${l.ok ? 'pill-green' : 'pill-red'}">${l.statusCode || 'ERR'} (${l.durationMs}ms)</span>
        </div>
        <div class="list-item-meta">${new Date(l.timestamp).toLocaleString()} · ${escapeHtml(l.url)}</div>
        ${l.responsePreview ? `<div class="list-item-meta">${escapeHtml(l.responsePreview)}</div>` : ''}
      </div>
    `).join('');
  }
}

function renderSettings() {
  document.getElementById('set-biz-name').value = state.settings.businessName || '';
  document.getElementById('set-currency-sym').value = state.settings.currencySymbol || '₦';
  document.getElementById('set-worker-phone').value = state.settings.workerPhone || '';
  document.getElementById('set-owner-email').value = state.settings.ownerEmail || '';
  const wpInput = document.getElementById('job-worker-phone');
  if (!wpInput.value && state.settings.workerPhone) wpInput.value = state.settings.workerPhone;

  // Backup settings
  const bk = state.settings.backup || { enabled: false, sheetWebhookUrl: '', time: '23:00', lastRun: null };
  document.getElementById('bk-url').value = bk.sheetWebhookUrl || '';
  document.getElementById('bk-time').value = bk.time || '23:00';
  document.getElementById('bk-enabled').checked = Boolean(bk.enabled);
  const pill = document.getElementById('backup-status-pill');
  pill.className = `pill ${bk.enabled ? 'pill-green' : 'pill-orange'}`;
  pill.textContent = bk.enabled ? `Scheduled ${bk.time || '23:00'}` : 'Off';
  const lastEl = document.getElementById('backup-last-run');
  if (bk.lastRun) {
    lastEl.textContent = `Last backup: ${new Date(bk.lastRun.timestamp).toLocaleString()} (${bk.lastRun.trigger}) · Sheet: ${bk.lastRun.sheetStatus} · File: ${bk.lastRun.filename}`;
  } else {
    lastEl.textContent = 'No backups run yet.';
  }
}

// 5-Language Voice parsing (English, Yorùbá, Pidgin, Igbo, Hausa)
function parseVoiceText(text) {
  const lower = text.toLowerCase();
  // Expense keywords across English, Yorùbá, Pidgin, Igbo, Hausa
  const expenseRegex = /(expense|spent|bought|paid|fuel|cost|inawo|ra |san |buy|spend|pay|kudi|kashe|saya|ego|zuta|kwụọ)/;
  const type = expenseRegex.test(lower) ? 'expense' : 'income';
  const numMatch = lower.replace(/,/g, '').match(/(\d+(?:\.\d+)?)/);
  const amount = numMatch ? Number(numMatch[1]) : '';
  const category = type === 'expense'
    ? (/fuel|petrol|diesel|epo/.test(lower) ? 'Fuel / Power' : /material|fabric|thread|part|aṣọ/.test(lower) ? 'Materials' : 'Expense')
    : (/job|repair|tailor|service|iṣẹ|aiki|ọrụ/.test(lower) ? 'Service' : 'Sales');
  return { type, amount, category, description: text.trim() };
}

function getSelectedVoiceLang() {
  const el = document.getElementById('voice-lang');
  return (el && el.value) || localStorage.getItem(LANG_KEY) || 'en-NG';
}

function startVoiceCapture(targetBtn, mode = 'ledger') {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    showToast('Voice recognition is not supported in this browser. Use Chrome or Edge.');
    return;
  }
  const selectedLang = getSelectedVoiceLang();
  const rec = new SR();
  rec.lang = VOICE_LANG_MAP[selectedLang] || 'en-NG';
  rec.interimResults = false;
  rec.maxAlternatives = 1;

  if (mode === 'ledger') switchTab('ledger');
  targetBtn.classList.add('listening');
  showToast(`Listening (${selectedLang})...`);

  rec.onresult = (event) => {
    const transcript = event.results[0][0].transcript;
    const numMatch = transcript.toLowerCase().replace(/,/g, '').match(/(\d+(?:\.\d+)?)/);
    const amount = numMatch ? Number(numMatch[1]) : '';

    if (mode === 'job') {
      document.getElementById('job-item').value = transcript.trim();
      if (amount) document.getElementById('job-price').value = amount;
      document.getElementById('job-details').value = `Voice (${selectedLang}): ${transcript.trim()}`;
      showToast(`Job captured: "${transcript}"`);
    } else if (mode === 'debt') {
      document.getElementById('debt-note').value = transcript.trim();
      if (amount) document.getElementById('debt-amount').value = amount;
      showToast(`Debt captured: "${transcript}"`);
    } else {
      const parsed = parseVoiceText(transcript);
      document.getElementById('tx-type').value = parsed.type;
      if (parsed.amount) document.getElementById('tx-amount').value = parsed.amount;
      document.getElementById('tx-category').value = parsed.category;
      document.getElementById('tx-desc').value = parsed.description;
      const statusEl = document.getElementById('voice-status');
      if (statusEl) statusEl.textContent = `Heard (${selectedLang}): "${transcript}" — review and click Save to Ledger.`;
    }
  };
  rec.onerror = (e) => showToast(`Voice error: ${e.error}`);
  rec.onend = () => targetBtn.classList.remove('listening');
  rec.start();
}

// Event bindings
document.addEventListener('DOMContentLoaded', () => {
  const today = new Date().toISOString().slice(0, 10);
  document.getElementById('tx-date').value = today;
  document.getElementById('job-date').value = today;

  // Navigation
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Summary period toggle
  document.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.summaryPeriod = btn.dataset.period;
      renderSummary();
    });
  });

  // Copy summary
  document.getElementById('copy-summary-btn').addEventListener('click', async () => {
    const sum = state.summaries[state.summaryPeriod];
    if (!sum) return;
    await navigator.clipboard.writeText(sum.narrativeText);
    showToast('Summary copied for WhatsApp!');
  });

  // Dispatch summary to webhooks
  document.getElementById('dispatch-summary-btn').addEventListener('click', async () => {
    try {
      const res = await api('/api/summary/dispatch', {
        method: 'POST',
        body: JSON.stringify({ period: state.summaryPeriod })
      });
      await refreshAll();
      if (res.dispatchedCount === 0) {
        showToast('No enabled webhooks subscribed to this summary event.');
      } else {
        showToast(`Dispatched ${res.event} to ${res.dispatchedCount} webhook(s)!`);
      }
    } catch (err) {
      showToast(err.message);
    }
  });

  // Voice buttons (everywhere, 5 languages)
  const langSelect = document.getElementById('voice-lang');
  const savedLang = localStorage.getItem(LANG_KEY);
  if (savedLang && langSelect) langSelect.value = savedLang;
  if (langSelect) {
    langSelect.addEventListener('change', () => {
      localStorage.setItem(LANG_KEY, langSelect.value);
      showToast(`Voice language set to ${langSelect.options[langSelect.selectedIndex].text}`);
    });
  }
  document.getElementById('voice-capture-btn').addEventListener('click', (e) => startVoiceCapture(e.currentTarget, 'ledger'));
  document.getElementById('quick-voice-btn').addEventListener('click', () => startVoiceCapture(document.getElementById('voice-capture-btn'), 'ledger'));
  const voiceJobBtn = document.getElementById('voice-job-btn');
  if (voiceJobBtn) voiceJobBtn.addEventListener('click', (e) => startVoiceCapture(e.currentTarget, 'job'));
  const voiceDebtBtn = document.getElementById('voice-debt-btn');
  if (voiceDebtBtn) voiceDebtBtn.addEventListener('click', (e) => startVoiceCapture(e.currentTarget, 'debt'));

  // Backup form & manual run
  const backupForm = document.getElementById('backup-form');
  if (backupForm) {
    backupForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const currentBk = state.settings.backup || {};
        await api('/api/settings', {
          method: 'PUT',
          body: JSON.stringify({
            backup: {
              ...currentBk,
              sheetWebhookUrl: document.getElementById('bk-url').value.trim(),
              time: document.getElementById('bk-time').value || '23:00',
              enabled: document.getElementById('bk-enabled').checked
            }
          })
        });
        await refreshAll();
        showToast('Nightly backup schedule saved!');
      } catch (err) {
        showToast(err.message);
      }
    });
  }
  const runBackupBtn = document.getElementById('run-backup-btn');
  if (runBackupBtn) {
    runBackupBtn.addEventListener('click', async () => {
      try {
        const res = await api('/api/backup/run', { method: 'POST' });
        await refreshAll();
        showToast(`Backup saved (${res.backup.filename}) · Sheet: ${res.backup.sheetStatus}`);
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  // Offline / Online listeners & Service Worker
  window.addEventListener('online', () => { updateOnlineBadge(); refreshAll().catch(() => {}); });
  window.addEventListener('offline', updateOnlineBadge);
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  // Ledger form
  document.getElementById('ledger-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/transactions', {
        method: 'POST',
        body: JSON.stringify({
          type: document.getElementById('tx-type').value,
          amount: Number(document.getElementById('tx-amount').value),
          category: document.getElementById('tx-category').value,
          date: document.getElementById('tx-date').value,
          description: document.getElementById('tx-desc').value,
          source: 'manual'
        })
      });
      e.target.reset();
      document.getElementById('tx-date').value = today;
      await refreshAll();
      showToast('Transaction saved to ledger!');
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('ledger-search').addEventListener('input', renderLedger);
  document.getElementById('job-search').addEventListener('input', renderJobs);

  // CSV Export
  document.getElementById('export-csv-btn').addEventListener('click', () => {
    const rows = [['Date', 'Type', 'Category', 'Amount', 'Description', 'Source']];
    for (const t of state.transactions) {
      rows.push([t.date, t.type, t.category, t.amount, `"${(t.description || '').replace(/"/g, '""')}"`, t.source]);
    }
    const blob = new Blob([rows.map((r) => r.join(',')).join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `tuyitek-ledger-${today}.csv`;
    a.click();
  });

  // Job form
  document.getElementById('job-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/jobs', {
        method: 'POST',
        body: JSON.stringify({
          customerName: document.getElementById('job-customer').value,
          customerPhone: document.getElementById('job-customer-phone').value,
          workerPhone: document.getElementById('job-worker-phone').value,
          collectionDate: document.getElementById('job-date').value,
          item: document.getElementById('job-item').value,
          price: Number(document.getElementById('job-price').value || 0),
          details: document.getElementById('job-details').value
        })
      });
      const keepWorker = document.getElementById('job-worker-phone').value;
      e.target.reset();
      document.getElementById('job-worker-phone').value = keepWorker;
      document.getElementById('job-date').value = today;
      await refreshAll();
      showToast('Job saved! Webhook notified if configured.');
    } catch (err) {
      showToast(err.message);
    }
  });

  // Debt form
  document.getElementById('debt-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/debts', {
        method: 'POST',
        body: JSON.stringify({
          type: document.getElementById('debt-type').value,
          amount: Number(document.getElementById('debt-amount').value),
          person: document.getElementById('debt-person').value,
          phone: document.getElementById('debt-phone').value,
          dueDate: document.getElementById('debt-due').value,
          note: document.getElementById('debt-note').value
        })
      });
      e.target.reset();
      await refreshAll();
      showToast('Debt record added!');
    } catch (err) {
      showToast(err.message);
    }
  });

  // Webhook form
  document.getElementById('webhook-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const events = Array.from(document.querySelectorAll('input[name="wh-events"]:checked')).map((el) => el.value);
    try {
      await api('/api/webhooks', {
        method: 'POST',
        body: JSON.stringify({
          name: document.getElementById('wh-name').value,
          url: document.getElementById('wh-url').value,
          secret: document.getElementById('wh-secret').value,
          events,
          enabled: true
        })
      });
      e.target.reset();
      await refreshAll();
      showToast('Webhook saved and enabled!');
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('clear-logs-btn').addEventListener('click', async () => {
    await api('/api/webhooks/logs', { method: 'DELETE' });
    await refreshAll();
    showToast('Webhook logs cleared.');
  });

  // Settings form
  document.getElementById('settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          businessName: document.getElementById('set-biz-name').value,
          currencySymbol: document.getElementById('set-currency-sym').value,
          workerPhone: document.getElementById('set-worker-phone').value,
          ownerEmail: document.getElementById('set-owner-email').value
        })
      });
      await refreshAll();
      showToast('Settings saved!');
    } catch (err) {
      showToast(err.message);
    }
  });

  // Delegated list actions
  document.body.addEventListener('click', async (e) => {
    const t = e.target;
    try {
      if (t.dataset.delTx) {
        await api(`/api/transactions/${t.dataset.delTx}`, { method: 'DELETE' });
        await refreshAll();
      } else if (t.dataset.delJob) {
        await api(`/api/jobs/${t.dataset.delJob}`, { method: 'DELETE' });
        await refreshAll();
      } else if (t.dataset.payJob) {
        await api(`/api/jobs/${t.dataset.payJob}/pay`, { method: 'POST' });
        await refreshAll();
        showToast('Job payment recorded in Voice Ledger!');
      } else if (t.dataset.settleDebt) {
        await api(`/api/debts/${t.dataset.settleDebt}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'paid' })
        });
        await refreshAll();
        showToast('Debt marked as paid!');
      } else if (t.dataset.delDebt) {
        await api(`/api/debts/${t.dataset.delDebt}`, { method: 'DELETE' });
        await refreshAll();
      } else if (t.dataset.toggleWh) {
        const currentlyEnabled = t.dataset.enabled === '1';
        await api(`/api/webhooks/${t.dataset.toggleWh}`, {
          method: 'PATCH',
          body: JSON.stringify({ enabled: !currentlyEnabled })
        });
        await refreshAll();
      } else if (t.dataset.testWh) {
        const log = await api(`/api/webhooks/${t.dataset.testWh}/test`, { method: 'POST' });
        await refreshAll();
        showToast(log.ok ? `Test ping succeeded (${log.statusCode})` : `Ping failed: ${log.responsePreview}`);
      } else if (t.dataset.delWh) {
        await api(`/api/webhooks/${t.dataset.delWh}`, { method: 'DELETE' });
        await refreshAll();
      }
    } catch (err) {
      showToast(err.message);
    }
  });

  document.body.addEventListener('change', async (e) => {
    const t = e.target;
    if (t.dataset.jobStatus) {
      try {
        await api(`/api/jobs/${t.dataset.jobStatus}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: t.value })
        });
        await refreshAll();
        showToast('Job status updated!');
      } catch (err) {
        showToast(err.message);
      }
    }
  });

  // Secret Admin Panel unlock (Ctrl+Shift+A or triple-click brand logo)
  const ADMIN_PASS = 'tuyitek-admin';
  const adminNavBtn = document.getElementById('admin-nav-btn');
  function unlockAdmin() {
    const code = window.prompt('Enter Admin Passcode:');
    if (code === ADMIN_PASS) {
      if (adminNavBtn) adminNavBtn.style.display = 'flex';
      switchTab('webhooks');
      showToast('Secret Admin Panel unlocked.');
    } else if (code !== null) {
      showToast('Incorrect passcode.');
    }
  }
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      unlockAdmin();
    }
  });
  let logoClicks = 0;
  let logoTimer = null;
  const brandEl = document.querySelector('.brand');
  if (brandEl) {
    brandEl.style.cursor = 'pointer';
    brandEl.addEventListener('click', () => {
      logoClicks++;
      clearTimeout(logoTimer);
      logoTimer = setTimeout(() => { logoClicks = 0; }, 700);
      if (logoClicks >= 3) {
        logoClicks = 0;
        unlockAdmin();
      }
    });
  }
  const lockAdminBtn = document.getElementById('lock-admin-btn');
  if (lockAdminBtn) {
    lockAdminBtn.addEventListener('click', () => {
      if (adminNavBtn) adminNavBtn.style.display = 'none';
      switchTab('summary');
      showToast('Admin Panel locked.');
    });
  }

  // Auth UI wiring (Create Account / Sign In / Sign Out)
  const suTab = document.getElementById('auth-tab-signup');
  const liTab = document.getElementById('auth-tab-login');
  const suForm = document.getElementById('auth-signup-form');
  const liForm = document.getElementById('auth-login-form');
  const authErr = document.getElementById('auth-error');
  const authSub = document.getElementById('auth-subtitle');

  if (suTab && liTab) {
    suTab.addEventListener('click', () => {
      suTab.classList.add('active'); liTab.classList.remove('active');
      suForm.style.display = 'grid'; liForm.style.display = 'none';
      authSub.textContent = 'Create your business account to get started';
      authErr.textContent = '';
    });
    liTab.addEventListener('click', () => {
      liTab.classList.add('active'); suTab.classList.remove('active');
      liForm.style.display = 'grid'; suForm.style.display = 'none';
      authSub.textContent = 'Sign in to your TuyiTek Business Pack account';
      authErr.textContent = '';
    });
  }

  if (suForm) {
    suForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      authErr.textContent = '';
      try {
        const res = await api('/api/auth/signup', {
          method: 'POST',
          body: JSON.stringify({
            name: document.getElementById('su-name').value,
            businessName: document.getElementById('su-biz').value,
            email: document.getElementById('su-email').value,
            password: document.getElementById('su-password').value
          })
        });
        if (res.token) {
          localStorage.setItem(TOKEN_KEY, res.token);
          localStorage.setItem(USER_KEY, JSON.stringify(res.user));
          showAuthScreen(false);
          await refreshAll();
          showToast(`Welcome, ${res.user.name}!`);
        }
      } catch (err) {
        authErr.textContent = err.message;
      }
    });
  }

  if (liForm) {
    liForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      authErr.textContent = '';
      try {
        const res = await api('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({
            email: document.getElementById('li-email').value,
            password: document.getElementById('li-password').value
          })
        });
        if (res.token) {
          localStorage.setItem(TOKEN_KEY, res.token);
          localStorage.setItem(USER_KEY, JSON.stringify(res.user));
          showAuthScreen(false);
          await refreshAll();
          showToast(`Welcome back, ${res.user.name}!`);
        }
      } catch (err) {
        authErr.textContent = err.message;
      }
    });
  }

  const logoutBtn = document.getElementById('logout-btn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
      await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
      showAuthScreen(true);
    });
  }

  if (!localStorage.getItem(TOKEN_KEY)) {
    showAuthScreen(true);
  } else {
    showAuthScreen(false);
  }

  refreshAll().catch((err) => showToast(`Failed to load app: ${err.message}`));
});
