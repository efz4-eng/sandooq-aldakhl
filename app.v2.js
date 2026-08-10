// app.v2.js - improved bootstrapping, local persistence, and optional Firebase single-admin persistence
let transactions = [], requests = [], accounts = [], customers = [], maintenance = [], team = [];

// FIREBASE: paste your Firebase config object here (or leave null to disable)
const FIREBASE_CONFIG = null; // e.g. { apiKey: '...', authDomain: '...', projectId: '...'}
// ADMIN UID: after you create the Firebase user copy its UID here to restrict admin actions to that account
const ADMIN_UID = 'PUT_ADMIN_UID_HERE';

const STORAGE_KEY = 'sandooq_state_v1';
let firebaseEnabled = false;
let auth = null;
let db = null;
let currentUser = null;
let isAdmin = false;

function initFirebaseIfNeeded(){
  if(!FIREBASE_CONFIG) return;
  try{
    firebase.initializeApp(FIREBASE_CONFIG);
    auth = firebase.auth();
    db = firebase.firestore();
    firebaseEnabled = true;
    // listen for auth state
    auth.onAuthStateChanged(async user => {
      currentUser = user;
      isAdmin = !!(user && user.uid && user.uid === ADMIN_UID);
      updateAuthUI();
      if(user){
        // load from Firestore (override local data)
        try{ await firestoreLoadAll(); renderAll(); toast('تم تسجيل الدخول ومزامنة البيانات من السحابة.'); }catch(e){ console.warn('firestore load failed', e); toast('لم أتمكن من مزامنة البيانات من Firestore.'); }
      } else {
        // signed out: keep local data
        renderAll();
      }
    });
  }catch(e){ console.warn('initFirebase failed', e); }
}

function updateAuthUI(){
  const btn = document.querySelector('#authButton');
  if(!btn) return;
  if(currentUser){
    btn.textContent = currentUser.email || 'المستخدم';
    btn.title = 'تسجيل خروج';
    btn.onclick = () => { auth.signOut(); };
  } else {
    btn.textContent = 'تسجيل دخول';
    btn.title = 'تسجيل الدخول إلى حساب المدير';
    btn.onclick = () => { const d = document.querySelector('#authDialog'); if(d) d.showModal(); };
  }
  // lock/unlock main actions based on admin flag
  const disable = !isAdmin;
  document.querySelectorAll('#newCustomerButton, #newRequestButton, #newRequestButton2').forEach(el => { if(el) el.disabled = disable; });
}

function esc(s){ if(s === undefined || s === null) return ''; return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }
const money = v => new Intl.NumberFormat('ar-SA', { style: 'currency', currency: 'SAR', maximumFractionDigits: 2 }).format(v);
const date = v => new Intl.DateTimeFormat('ar-SA', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${v}T12:00:00`));
const typeLabel = { income: 'دخل', expense: 'مصروف', transfer: 'تحويل', refund: 'مرتجع' };
const statusLabel = { approved: 'معتمد', pending: 'بانتظار الاعتماد', rejected: 'مرفوض' };

// localStorage save/load (fallback)
function saveLocalState(){
  try{ const state = { customers, requests, transactions, accounts }; localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }catch(e){ console.warn('saveLocalState failed', e); }
}
function loadLocalState(){
  try{ const raw = localStorage.getItem(STORAGE_KEY); if(!raw) return false; const s = JSON.parse(raw); if(s.customers) customers = s.customers; if(s.requests) requests = s.requests; if(s.transactions) transactions = s.transactions; if(s.accounts) accounts = s.accounts; return true; }catch(e){ console.warn('loadLocalState failed', e); return false; }
}

// Firestore helpers
async function firestoreLoadAll(){
  if(!firebaseEnabled || !db) throw new Error('Firestore not initialized');
  const [custSnap, reqSnap, trSnap, accSnap] = await Promise.all([
    db.collection('customers').get(),
    db.collection('requests').get(),
    db.collection('transactions').get(),
    db.collection('accounts').get()
  ]);
  customers = custSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  requests = reqSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  transactions = trSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  accounts = accSnap.docs.map(d => ({ id: d.id, ...d.data() }));
}

async function firestoreWriteAll(){
  if(!firebaseEnabled || !db || !isAdmin) return; // only admin can push full backup
  const batch = db.batch();
  customers.forEach(c => { const ref = db.collection('customers').doc(c.id); batch.set(ref, c); });
  requests.forEach(r => { const ref = db.collection('requests').doc(r.id); batch.set(ref, r); });
  transactions.forEach(t => { const ref = db.collection('transactions').doc(t.id); batch.set(ref, t); });
  accounts.forEach(a => { const ref = db.collection('accounts').doc(a.name); batch.set(ref, a); });
  await batch.commit();
}

async function firestoreDeleteDoc(collection, id){ if(!firebaseEnabled || !db || !isAdmin) return; try{ await db.collection(collection).doc(id).delete(); }catch(e){ console.warn('delete failed', e); } }

function currentFiltered(){
  const q = document.querySelector('#searchInput')?.value.trim().toLowerCase() || '';
  const from = document.querySelector('#fromDate')?.value || '';
  const to = document.querySelector('#toDate')?.value || '';
  const type = document.querySelector('#typeFilter')?.value || 'all';
  const account = document.querySelector('#accountFilter')?.value || 'all';
  return transactions.filter(t => (!from || t.date >= from) && (!to || t.date <= to) && (type === 'all' || t.type === type) && (account === 'all' || t.account === account) && (!q || `${t.description} ${t.relation}`.toLowerCase().includes(q)));
}

function statCard(label, value, note, icon, color, bg){ return `<article class="stat-card" style="--stat-color:${color};--stat-bg:${bg}"><div class="stat-top"><span>${esc(label)}</span><span class="stat-icon">${esc(icon)}</span></div><div class="stat-value">${money(value)}</div><span class="stat-note">${esc(note)}</span></article>`; }

function renderDashboard(){
  const list = transactions.filter(t => t.status === 'approved');
  const income = list.filter(t => t.type === 'income').reduce((a, t) => a + t.amount, 0);
  const expense = list.filter(t => t.type === 'expense').reduce((a, t) => a + t.amount, 0);
  const receivables = 2200;
  document.querySelector('#statsGrid').innerHTML = [statCard('إجمالي الدخل', income, 'من الحركات المعتمدة', '↙', '#16a46b', '#e7f7ef'), statCard('إجمالي المصروفات', expense, 'من الحركات المعتمدة', '↗', '#e25656', '#fceded'), statCard('الصافي', income - expense, 'بعد خصم المصروفات', '≋', '#229FF2', '#eaf6ff'), statCard('متبقي العملاء', receivables, 'دفعات مستحقة', '◷', '#e69c15', '#fff6e2')].join('');
  document.querySelector('#accountsList').innerHTML = accounts.map(a => `<div class="account-row"><div class="account-icon">${esc(a.icon)}</div><div class="account-name"><strong>${esc(a.name)}</strong><small>${esc(a.note)}</small></div><div class="account-amount">${money(a.balance)}</div></div>`).join('');
  renderChart(list);
  document.querySelector('#dashboardApprovals').innerHTML = requests.map(r => compactRow(r, 'pending')).join('');
  document.querySelector('#recentTransactions').innerHTML = [...list].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3).map(r => compactRow(r, r.type)).join('');
}

function renderChart(list){
  const days = ['02','07','09','11','15','18','20','25','29','30'];
  const dayTotals = days.map(d => { const day = `2026-07-${d}`; const inc = list.filter(t => t.date === day && t.type === 'income').reduce((s, t) => s + t.amount, 0); const exp = list.filter(t => t.date === day && t.type === 'expense').reduce((s, t) => s + t.amount, 0); return { d, inc, exp, total: Math.max(inc, exp) }; });
  const max = Math.max(...dayTotals.map(x => x.total), 1);
  document.querySelector('#cashChart').innerHTML = dayTotals.map(x => { const incPct = (x.inc / max) * 100; const expPct = (x.exp / max) * 100; return `<div class="bar-group"><div class="bar income" style="height:${Math.max(3, incPct)}%"></div><div class="bar expense" style="height:${Math.max(3, expPct)}%"></div><span class="bar-label">${x.d}</span></div>`; }).join('');
}

function compactRow(r, kind){ const icon = kind === 'pending' ? '◷' : (r.type === 'income' ? '↓' : (r.type === 'expense' ? '↑' : '↔')); return `<div class="compact-row"><div class="compact-icon ${esc(kind)}">${icon}</div><div class="compact-main"><strong>${esc(r.description)}</strong><small>${r.by ? `بواسطة ${esc(r.by)} · ` : ''}${date(r.date)}</small></div><div class="compact-amount ${esc(r.type || '')}">${money(r.amount)}</div></div>`; }

function renderTransactions(){ const list = currentFiltered(); const income = list.filter(t => t.type === 'income').reduce((a, t) => a + t.amount, 0), expense = list.filter(t => t.type === 'expense').reduce((a, t) => a + t.amount, 0), transfer = list.filter(t => t.type === 'transfer').reduce((a, t) => a + t.amount, 0); document.querySelector('#transactionSummary').innerHTML = `<div>الدخل<strong>${money(income)}</strong></div><div>المصروفات<strong>${money(expense)}</strong></div><div>الصافي<strong>${money(income - expense)}</strong></div><div>التحويلات<strong>${money(transfer)}</strong></div>`; const rows = list.sort((a, b) => b.date.localeCompare(a.date)).map(t => `<tr><td>${date(t.date)}</td><td>${esc(t.id)}</td><td><strong>${esc(t.description)}</strong><br><small>${esc(t.category)}</small></td><td><span class="badge ${esc(t.type)}">${typeLabel[t.type]}</span></td><td>${esc(t.account)}</td><td>${esc(t.relation)}</td><td class="amount ${esc(t.type)}">${money(t.amount)}</td><td><span class="badge ${esc(t.status)}">${statusLabel[t.status]}</span></td></tr>`).join(''); document.querySelector('#transactionsBody').innerHTML = rows || '<tr><td colspan="8">لا توجد حركات مطابقة للبحث.</td></tr>'; }

function renderApprovals(){ document.querySelector('#approvalCards').innerHTML = requests.length ? requests.map(r => `<article class="approval-card"><div class="approval-top"><span class="badge pending">بانتظار الاعتماد</span><span class="amount ${esc(r.type)}">${money(r.amount)}</span></div><h3>${esc(r.description)}</h3><p>${esc(r.note || 'لا توجد ملاحظات إضافية.')}</p><div class="approval-meta"><span>◷ ${date(r.date)}</span><span>◈ ${esc(r.account)}</span><span>بواسطة ${esc(r.by)}</span></div><div class="approval-actions"><button class="danger-button" data-reject="${esc(r.id)}">رفض</button><button class="primary-button" data-approve="${esc(r.id)}">اعتماد الحركة</button></div></article>` ).join('') : '<div class="panel">لا توجد طلبات بانتظار الاعتماد.</div>'; document.querySelector('#pendingBadge').textContent = requests.length; }

function renderCollections(){
  document.querySelector('#customerGrid').innerHTML = customers.map((c, idx) => `<article class="customer-card" data-index="${idx}"><header><div><span class="ticket-code">عميل ${esc(c.id)}</span><h3>${esc(c.name)}</h3><p>${esc(c.project)}</p></div><span class="badge approved">نشط</span></header><div class="progress"><i style="width:${c.progress || 0}%"></i></div><div class="card-split"><span>إنجاز المشروع ${c.progress || 0}%</span><strong>${money(c.paid || 0)} / ${money(c.total || 0)}</strong></div><p style="margin-top:14px">◷ ${esc(c.warranty)}</p><div class="customer-actions"><button class="text-button edit-customer" data-index="${idx}">تعديل</button><button class="danger-button delete-customer" data-index="${idx}">حذف</button></div></article>` ).join('');
  document.querySelector('#maintenanceGrid').innerHTML = maintenance.map(m => `<article class="maintenance-card"><header><div><span class="ticket-code">${esc(m.id)} · ${esc(m.project)}</span><h3>${esc(m.name)}</h3><p>${esc(m.desc)}</p></div><span class="badge ${esc(m.color)}">${esc(m.status)}</span></header><div class="approval-meta"><span>الفني: ${esc(m.tech)}</span><span>ضمان صيانة</span></div></article>` ).join('');
  document.querySelector('#teamGrid').innerHTML = team.map(([name, role]) => `<article class="team-card"><header><div class="team-avatar">${esc(name.split(' ').map(x => x[0]).join('').slice(0,2))}</div><span class="role">${esc(role)}</span></header><h3 style="margin-top:15px">${esc(name)}</h3><p>${role === 'فني' ? 'يرى البلاغات والطلبات المسندة إليه.' : role === 'إداري' ? 'يعتمد الطلبات ويدير العمليات اليومية.' : 'صلاحيات كاملة وإدارة النظام.'}</p></article>` ).join('');
  const categoryTotals = {};
  transactions.forEach(t => { categoryTotals[t.category] = (categoryTotals[t.category] || 0) + (t.type === 'expense' ? -t.amount : t.amount); });
  document.querySelector('#reportGrid').innerHTML = [['حسب التصنيف', Object.entries(categoryTotals).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))], ['حسب الحساب', accounts.map(a => [a.name, a.balance])], ['متابعة العملاء', [['نجمة الرافعات','1,500 ر.س متبقي'], ['روائع الفتيان','2,500 ر.س متبقي'], ['بيت المنيف','مكتمل']]]].map(([title, rows]) => `<article class="report-card"><h3>${esc(title)}</h3>${rows.map(x => `<div class="report-row"><span>${esc(x[0])}</span><strong>${typeof x[1] === 'number' ? money(x[1]) : esc(x[1])}</strong></div>`).join('')}</article>` ).join('');
}

function renderAll(){ try{ renderDashboard(); renderTransactions(); renderApprovals(); renderCollections(); }catch(e){ console.warn('renderAll failed', e); } }

function showView(view){ document.querySelectorAll('.view').forEach(v => v.classList.remove('active')); const target = document.querySelector(`#${view}View`); if(target) target.classList.add('active'); document.querySelectorAll('.nav-link').forEach(b => b.classList.toggle('active', b.dataset.view === view)); const meta = { dashboard: ['نظرة عامة','لوحة التحكم'], transactions: ['المالية','الحركات المالية'], approvals: ['الموافقات','طلبات الاعتماد'], customers: ['العمليات','العملاء والمشاريع'], maintenance: ['خدمة ما بعد البيع','الصيانة والضمان'], team: ['الإدارة','الفريق والصلاحيات'], reports: ['المالية','التقارير'] }[view] || ['','','']; document.querySelector('#pageEyebrow').textContent = meta[0] || ''; document.querySelector('#pageTitle').textContent = meta[1] || ''; window.scrollTo({ top: 0, behavior: 'smooth' }); document.querySelector('.sidebar')?.classList.remove('open'); }

function toast(text){ const el = document.querySelector('#toast'); if(!el) return; el.textContent = text; el.classList.add('show'); setTimeout(() => el.classList.remove('show'), 3200); }

function init(){
  // Firebase init (if config provided)
  initFirebaseIfNeeded();

  const navLinks = document.querySelectorAll('.nav-link'); if(navLinks) navLinks.forEach(b => b.addEventListener('click', () => showView(b.dataset.view)));
  const viewTargets = document.querySelectorAll('[data-view-target]'); if(viewTargets) viewTargets.forEach(b => b.addEventListener('click', () => showView(b.dataset.viewTarget)));
  const mobileMenu = document.querySelector('.mobile-menu'); if(mobileMenu) mobileMenu.addEventListener('click', () => document.querySelector('.sidebar')?.classList.toggle('open'));
  const selects = ['accountFilter','requestAccount']; selects.forEach(id => { const el = document.querySelector(`#${id}`); if(!el) return; accounts.forEach(a => el.insertAdjacentHTML('beforeend', `<option value=\"${esc(a.name)}\">${esc(a.name)}</option>`)); });
  ['searchInput','fromDate','toDate','typeFilter','accountFilter'].forEach(id => { const el = document.querySelector(`#${id}`); if(el) el.addEventListener('input', renderTransactions); });
  const clearBtn = document.querySelector('#clearFilters'); if(clearBtn) clearBtn.addEventListener('click', () => { const si = document.querySelector('#searchInput'); if(si) si.value = ''; const fd = document.querySelector('#fromDate'); if(fd) fd.value = '2026-07-01'; const td = document.querySelector('#toDate'); if(td) td.value = '2026-07-31'; const tf = document.querySelector('#typeFilter'); if(tf) tf.value = 'all'; const af = document.querySelector('#accountFilter'); if(af) af.value = 'all'; renderTransactions(); });
  const dialog = document.querySelector('#requestDialog'); ['newRequestButton','newRequestButton2'].forEach(id => { const el = document.querySelector(`#${id}`); if(el && dialog) el.addEventListener('click', () => dialog.showModal()); });
  const reqForm = document.querySelector('#requestForm'); if(reqForm) reqForm.addEventListener('submit', e => { e.preventDefault(); const f = new FormData(e.currentTarget); const newReq = { id: `RQ-2600${requests.length + 4}`, date: f.get('date'), description: f.get('description')?.trim(), type: f.get('type'), account: f.get('account'), relation: f.get('relation')?.trim(), amount: Number(f.get('amount')), by: (currentUser && currentUser.email) || 'محل', note: f.get('note')?.trim(), status: 'pending' };
    requests.unshift(newReq);
    e.currentTarget.reset(); dialog?.close(); renderApprovals(); renderDashboard(); // persist
    if(firebaseEnabled && isAdmin && db){ // push new request document
      db.collection('requests').doc(newReq.id).set(newReq).then(()=>{ toast('تم إرسال الطلب للاعتماد وحفظه في السحابة.'); }).catch(err=>{ console.warn(err); saveLocalState(); toast('تم الإضافة محليًا، لم يتم الحفظ في السحابة.'); });
    } else { saveLocalState(); toast('تم إرسال الطلب للاعتماد بنجاح.'); }
  });

  // approvals delegation
  const approvalCards = document.querySelector('#approvalCards'); if(approvalCards){ approvalCards.addEventListener('click', e => { const btn = e.target.closest('button[data-approve], button[data-reject]'); if(!btn) return; const id = btn.dataset.approve || btn.dataset.reject; const approve = !!btn.dataset.approve; const idx = requests.findIndex(x => x.id === id); if(idx === -1) return; const r = requests[idx]; if(approve){ // create transaction and update account
      const newTr = {...r, id: `TR-2607${String(transactions.length+1).padStart(2,'0')}`, category: r.type === 'expense' ? 'مصروفات تشغيل' : 'تحصيل', status: 'approved'};
      transactions.push(newTr);
      const acc = accounts.find(a => a.name === r.account); if(acc) acc.balance += (r.type === 'expense' ? -r.amount : r.amount);
      // persist
      if(firebaseEnabled && isAdmin && db){
        Promise.all([
          db.collection('transactions').doc(newTr.id).set(newTr),
          db.collection('accounts').doc(acc.name).set(acc),
          db.collection('requests').doc(r.id).delete()
        ]).then(()=>{ toast('تم اعتماد الحركة وتحديث الرصيد في السحابة.'); }).catch(err=>{ console.warn(err); saveLocalState(); toast('تم الاعتماد محليًا، فشل الحفظ في السحابة.'); });
      } else { saveLocalState(); toast('تم اعتماد الحركة وتحديث الرصيد.'); }
    } else {
      toast('تم رفض الطلب ولم يؤثر على الرصيد.');
      if(firebaseEnabled && isAdmin && db){ db.collection('requests').doc(r.id).delete().catch(e=>{ console.warn(e); }); }
    }
    requests.splice(idx,1); renderApprovals(); renderDashboard(); renderTransactions();
  }); }

  // customer dialog handlers (create/edit/delete)
  const custDialog = document.querySelector('#customerDialog');
  const newCustBtn = document.querySelector('#newCustomerButton');
  if(newCustBtn && custDialog) newCustBtn.addEventListener('click', () => { custDialog.showModal(); const form = custDialog.querySelector('form'); if(form) form.dataset.editIndex = '' });
  const custForm = document.querySelector('#customerForm');
  if(custForm){ custForm.addEventListener('submit', e => {
    e.preventDefault(); const f = new FormData(e.currentTarget);
    const editIdx = e.currentTarget.dataset.editIndex;
    const obj = { id: `CUST-${String(customers.length+1).padStart(3,'0')}`, name: f.get('name')?.trim(), project: f.get('project')?.trim(), paid: Number(f.get('paid') || 0), total: Number(f.get('total') || 0), progress: Math.min(100, Math.round(((Number(f.get('paid')||0) / (Number(f.get('total')||1))) * 100) || 0)), warranty: f.get('warranty')?.trim() };
    if(editIdx){ // edit existing
      const idx = Number(editIdx);
      customers[idx] = { ...customers[idx], ...obj };
      // persist edit
      if(firebaseEnabled && isAdmin && db){ db.collection('customers').doc(customers[idx].id).set(customers[idx]).then(()=>{ toast('تم تعديل بيانات العميل في السحابة.'); }).catch(e=>{ console.warn(e); saveLocalState(); toast('تم التعديل محليًا.'); }); }
      else { saveLocalState(); toast('تم تعديل بيانات العميل.'); }
    } else {
      customers.unshift(obj);
      if(firebaseEnabled && isAdmin && db){ db.collection('customers').doc(obj.id).set(obj).then(()=>{ toast('تم إضافة العميل وحفظه في السحابة.'); }).catch(e=>{ console.warn(e); saveLocalState(); toast('تم الإضافة محليًا، فشل الحفظ في السحابة.'); }); }
      else { saveLocalState(); toast('تم إضافة العميل بنجاح.'); }
    }
    e.currentTarget.reset(); custDialog.close(); renderCollections(); }); }

  // delegation for customer actions (edit/delete)
  const custGrid = document.querySelector('#customerGrid'); if(custGrid){ custGrid.addEventListener('click', e => {
    const del = e.target.closest('.delete-customer');
    const edit = e.target.closest('.edit-customer');
    if(del){ const idx = Number(del.dataset.index); if(Number.isInteger(idx)){ if(confirm('هل أنت متأكد من حذف هذا العميل؟ لن يمكن التراجع عن العملية.')){ const removed = customers.splice(idx,1)[0]; renderCollections(); if(firebaseEnabled && isAdmin && db){ firestoreDeleteDoc('customers', removed.id).then(()=>{ toast('تم حذف العميل من السحابة.'); }).catch(e=>{ console.warn(e); saveLocalState(); toast('تم الحذف محليًا.'); }); } else { saveLocalState(); toast('تم حذف العميل.'); } } } return; }
    if(edit){ const idx = Number(edit.dataset.index); if(Number.isInteger(idx)){ const cust = customers[idx]; const form = custDialog.querySelector('form'); if(form){ form.dataset.editIndex = String(idx); form.name.value = cust.name || ''; form.project.value = cust.project || ''; form.paid.value = cust.paid || 0; form.total.value = cust.total || 0; form.warranty.value = cust.warranty || ''; custDialog.showModal(); } } return; }
  }); }

  // auth dialog handling (simple email/password)
  const authForm = document.querySelector('#authForm');
  if(authForm){ authForm.addEventListener('submit', e => { e.preventDefault(); const f = new FormData(e.currentTarget); const email = f.get('email'); const pass = f.get('password'); if(!firebaseEnabled){ toast('لم يتم تفعيل Firebase. الصق إعدادات Firebase داخل app.v2.js أولاً.'); return; } auth.signInWithEmailAndPassword(email, pass).then(()=>{ document.querySelector('#authDialog')?.close(); }).catch(err => { console.warn(err); toast('فشل تسجيل الدخول — تأكد من البريد/كلمة المرور.'); }); }); }

  const dp = document.querySelector('#dashboardPeriod'); if(dp) dp.addEventListener('change', renderDashboard);
  const langBtn = document.querySelector('#langToggle'); if(langBtn){ function setLanguage(lang){ document.documentElement.lang = (lang === 'ar') ? 'ar' : 'en'; document.documentElement.dir = (lang === 'ar') ? 'rtl' : 'ltr'; langBtn.textContent = (lang === 'ar') ? 'EN' : 'ع'; }
    langBtn.addEventListener('click', () => { const current = document.documentElement.lang === 'ar' ? 'ar' : 'en'; setLanguage(current === 'ar' ? 'en' : 'ar'); }); }

  // initial render
  try{ renderDashboard(); }catch(e){console.warn('renderDashboard failed', e)} try{ renderTransactions(); }catch(e){console.warn('renderTransactions failed', e)} try{ renderApprovals(); }catch(e){console.warn('renderApprovals failed', e)} try{ renderCollections(); }catch(e){console.warn('renderCollections failed', e)}
  // update auth UI in case firebase disabled
  updateAuthUI();
}

// Boot after DOM ready
function boot(){ fetch('data.json').then(r => { if(!r.ok) throw new Error('data.json not found'); return r.json(); }).then(d => { transactions = d.transactions || []; requests = d.requests || []; accounts = d.accounts || []; customers = d.customers || []; maintenance = d.maintenance || []; team = d.team || []; // apply saved local state on top
    loadLocalState(); init(); }).catch(err => { console.warn('Could not load data.json, starting with built-in defaults if any.', err); // still try to load saved state
    loadLocalState(); init(); }); }

document.addEventListener('DOMContentLoaded', boot);
