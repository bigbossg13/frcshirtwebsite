import { firebaseConfig } from './firebase-config.js';
import { seedInventory, seedWishlist, seedTrades } from './seed-data.js';

import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  getFirestore, collection, onSnapshot, addDoc, updateDoc, deleteDoc, doc,
  writeBatch, serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import {
  getStorage, ref, uploadBytes, getDownloadURL,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-storage.js';

if (firebaseConfig.apiKey === 'YOUR_API_KEY') {
  document.body.innerHTML = `
    <div style="max-width:600px;margin:4rem auto;padding:2rem;font-family:sans-serif;text-align:center;">
      <h1>Setup needed</h1>
      <p>This site needs a Firebase project connected before it will work.
      See <code>README.md</code> for step-by-step setup instructions, then fill in
      <code>js/firebase-config.js</code> with your project's config.</p>
    </div>`;
  throw new Error('Firebase not configured');
}

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const storage = getStorage(app);

const $ = (id) => document.getElementById(id);

let isAdmin = false;
let alreadySeeded = false;
let inventoryItems = [];
let wishlistItems = [];
let tradeItems = [];

const GROUP_ORDER = ["Kai's Inventory Sheet", 'PNW Shirts', 'Other Shirts', 'Event Shirts'];
const groupSortKey = (g) => {
  const idx = GROUP_ORDER.indexOf(g);
  return idx === -1 ? 999 : idx;
};

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function metaLine(parts) {
  return parts.filter(Boolean).map(escapeHtml).join(' &middot; ');
}

function statusBadgeClass(status) {
  const s = (status || '').toLowerCase();
  if (s.includes('not tradeable') || s.includes('custody')) return 'badge-not';
  if (s.includes('rare')) return 'badge-rare';
  if (s.includes('special') || s.includes('size swap')) return 'badge-special';
  if (s.includes('tradeable')) return 'badge-tradeable';
  return 'badge-other';
}

function photoCellHTML(item, emptyLabel = 'No photo yet') {
  return item.imageUrl
    ? `<img src="${escapeHtml(item.imageUrl)}" class="lightbox-trigger" data-full="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.name)} shirt">`
    : `<div class="no-photo">${emptyLabel}</div>`;
}

/* ---------- declarative form <-> record field maps ---------- */
// Each entry is [elementId, dataKey]. Checkbox inputs are detected from the DOM.
function getFormValues(fieldMap) {
  const data = {};
  fieldMap.forEach(([elId, key]) => {
    const el = $(elId);
    data[key] = el.type === 'checkbox' ? el.checked : el.value.trim();
  });
  return data;
}

function setFormValues(fieldMap, item, defaults = {}) {
  fieldMap.forEach(([elId, key]) => {
    const el = $(elId);
    if (el.type === 'checkbox') {
      el.checked = !!item?.[key];
    } else {
      el.value = item?.[key] ?? defaults[key] ?? '';
    }
  });
}

/* ---------- toast ---------- */
let toastTimer;
function showToast(msg, isError = false) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.toggle('error', !!isError);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3000);
}

/* ---------- modals ---------- */
function openModal(id) { $(id).classList.add('open'); }
function closeModal(id) { $(id).classList.remove('open'); }

document.querySelectorAll('[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => closeModal(btn.dataset.close));
});
document.querySelectorAll('.modal-overlay').forEach((overlay) => {
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeModal(overlay.id);
  });
});

/* ---------- lightbox (shared by every card grid) ---------- */
function openLightbox(url) {
  $('lightboxImg').src = url;
  $('lightbox').classList.add('open');
}
$('lightbox').addEventListener('click', () => {
  $('lightbox').classList.remove('open');
  $('lightboxImg').src = '';
});
document.addEventListener('click', (e) => {
  const img = e.target.closest('.lightbox-trigger');
  if (img) openLightbox(img.dataset.full);
});

/* ---------- tabs ---------- */
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    $(`tab-${btn.dataset.tab}`).classList.add('active');
  });
});

/* ---------- auth ---------- */
$('loginBtn').addEventListener('click', () => openModal('loginModal'));
$('logoutBtn').addEventListener('click', () => {
  signOut(auth).then(() => showToast('Signed out'));
});

$('loginForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const email = $('loginEmail').value.trim();
  const password = $('loginPassword').value;
  signInWithEmailAndPassword(auth, email, password)
    .then(() => {
      closeModal('loginModal');
      $('loginForm').reset();
      showToast('Signed in');
    })
    .catch((err) => showToast(`Sign in failed: ${err.message}`, true));
});

onAuthStateChanged(auth, (user) => {
  isAdmin = !!user;
  document.body.classList.toggle('is-admin', isAdmin);
  $('loginBtn').style.display = isAdmin ? 'none' : '';
  $('logoutBtn').style.display = isAdmin ? '' : 'none';
  refreshSeedButtonVisibility();
  renderInventory();
  renderWishlist();
  renderTrades();
});

/* ---------- one-time sheet import ---------- */
function refreshSeedButtonVisibility() {
  $('importSeedBtn').style.display = (isAdmin && !alreadySeeded) ? '' : 'none';
}

onSnapshot(doc(db, 'meta', 'seedInfo'), (snap) => {
  alreadySeeded = snap.exists() && !!snap.data().seeded;
  refreshSeedButtonVisibility();
});

$('importSeedBtn').addEventListener('click', async () => {
  if (!confirm('Import the original spreadsheet data into Inventory, Wishlist, and Pending Trades? This should only be done once.')) return;
  try {
    const batch = writeBatch(db);
    seedInventory.forEach((item) => {
      batch.set(doc(collection(db, 'inventory')), { ...item, imageUrl: null, createdAt: serverTimestamp() });
    });
    seedWishlist.forEach((item) => {
      batch.set(doc(collection(db, 'wishlist')), { ...item, imageUrl: null, createdAt: serverTimestamp() });
    });
    seedTrades.forEach((item) => {
      batch.set(doc(collection(db, 'trades')), { ...item, createdAt: serverTimestamp() });
    });
    batch.set(doc(db, 'meta', 'seedInfo'), { seeded: true, seededAt: serverTimestamp() });
    await batch.commit();
    showToast('Sheet data imported!');
  } catch (err) {
    showToast(`Import failed: ${err.message}`, true);
  }
});

/* ---------- shared record save/delete (inventory, wishlist, trades) ---------- */
async function uploadImage(kind, id, file) {
  const path = `shirt-images/${kind}/${id}/${Date.now()}-${file.name}`;
  const storageRef = ref(storage, path);
  await uploadBytes(storageRef, file);
  return getDownloadURL(storageRef);
}

// Builds/updates a Firestore doc from a form's field map, with an optional photo upload.
async function saveRecord({
  collectionName, idElId, fields, fileElId, imageKind, modalId, successMsg,
}) {
  const id = $(idElId).value;
  const data = getFormValues(fields);
  let docId = id;
  if (id) {
    await updateDoc(doc(db, collectionName, id), data);
  } else {
    const extra = fileElId ? { imageUrl: null } : {};
    const newRef = await addDoc(collection(db, collectionName), { ...data, ...extra, createdAt: serverTimestamp() });
    docId = newRef.id;
  }
  const file = fileElId ? $(fileElId).files[0] : null;
  if (file) {
    const imageUrl = await uploadImage(imageKind, docId, file);
    await updateDoc(doc(db, collectionName, docId), { imageUrl });
  }
  closeModal(modalId);
  showToast(successMsg);
}

async function deleteRecord({
  collectionName, idElId, modalId, confirmMsg, successMsg,
}) {
  const id = $(idElId).value;
  if (!id || !confirm(confirmMsg)) return;
  try {
    await deleteDoc(doc(db, collectionName, id));
    closeModal(modalId);
    showToast(successMsg);
  } catch (err) {
    showToast(`Delete failed: ${err.message}`, true);
  }
}

/* =====================================================================
   INVENTORY
   ===================================================================== */

const INVENTORY_FIELDS = [
  ['invTeam', 'team'], ['invName', 'name'], ['invGroup', 'group'],
  ['invYear', 'year'], ['invSize', 'size'], ['invType', 'type'],
  ['invColor', 'color'], ['invStatus', 'status'], ['invNam', 'nam'],
  ['invNotes', 'notes'],
];

const inventorySearchEl = $('inventorySearch');
const inventoryGroupFilterEl = $('inventoryGroupFilter');
const inventoryStatusFilterEl = $('inventoryStatusFilter');
const inventoryContainerEl = $('inventoryContainer');

[inventorySearchEl, inventoryGroupFilterEl, inventoryStatusFilterEl].forEach((el) => {
  el.addEventListener('input', renderInventory);
  el.addEventListener('change', renderInventory);
});

function populateInventoryFilterOptions() {
  const groups = [...new Set(inventoryItems.map((i) => i.group).filter(Boolean))]
    .sort((a, b) => groupSortKey(a) - groupSortKey(b) || a.localeCompare(b));
  const statuses = [...new Set(inventoryItems.map((i) => i.status).filter(Boolean))].sort();

  const prevGroup = inventoryGroupFilterEl.value;
  inventoryGroupFilterEl.innerHTML = '<option value="">All collections</option>'
    + groups.map((g) => `<option value="${escapeHtml(g)}">${escapeHtml(g)}</option>`).join('');
  if (groups.includes(prevGroup)) inventoryGroupFilterEl.value = prevGroup;

  const prevStatus = inventoryStatusFilterEl.value;
  inventoryStatusFilterEl.innerHTML = '<option value="">All statuses</option>'
    + statuses.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
  if (statuses.includes(prevStatus)) inventoryStatusFilterEl.value = prevStatus;

  $('groupOptions').innerHTML = groups.map((g) => `<option value="${escapeHtml(g)}">`).join('');
}

function inventoryCardHTML(item) {
  return `
    <div class="card" data-id="${item.id}">
      <div class="card-photo">${photoCellHTML(item, 'No photo yet')}</div>
      <div class="card-body">
        <div class="card-title"><span>${escapeHtml(item.name)}</span><span class="team-num">#${escapeHtml(item.team)}</span></div>
        <div class="card-meta">${metaLine([item.year, item.size, item.type, item.color])}</div>
        <span class="badge ${statusBadgeClass(item.status)}">${escapeHtml(item.status || 'Unknown')}</span>
        ${item.notes ? `<div class="card-notes">${escapeHtml(item.notes)}</div>` : ''}
        <div class="card-footer admin-only flex">
          <button class="btn btn-secondary btn-small" data-edit-inventory="${item.id}">Edit / Photo</button>
        </div>
      </div>
    </div>`;
}

function renderInventory() {
  const search = inventorySearchEl.value.trim().toLowerCase();
  const groupFilter = inventoryGroupFilterEl.value;
  const statusFilter = inventoryStatusFilterEl.value;

  const filtered = inventoryItems.filter((it) => {
    if (groupFilter && it.group !== groupFilter) return false;
    if (statusFilter && it.status !== statusFilter) return false;
    if (search) {
      const hay = `${it.team} ${it.name} ${it.notes || ''}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  $('inventoryCount').textContent = `${filtered.length} item${filtered.length === 1 ? '' : 's'}`;

  if (filtered.length === 0) {
    inventoryContainerEl.innerHTML = '<div class="empty-state">No shirts match your filters yet.</div>';
    return;
  }

  const groups = {};
  filtered.forEach((it) => {
    const g = it.group || 'Other';
    (groups[g] = groups[g] || []).push(it);
  });
  const groupNames = Object.keys(groups).sort((a, b) => groupSortKey(a) - groupSortKey(b) || a.localeCompare(b));

  inventoryContainerEl.innerHTML = groupNames.map((g) => `
    <h2 class="group-heading">${escapeHtml(g)}</h2>
    <div class="grid">${groups[g].map(inventoryCardHTML).join('')}</div>
  `).join('');
}

inventoryContainerEl.addEventListener('click', (e) => {
  const editBtn = e.target.closest('[data-edit-inventory]');
  if (editBtn) openInventoryModal(editBtn.dataset.editInventory);
});

$('addInventoryBtn').addEventListener('click', () => openInventoryModal(null));

function openInventoryModal(id) {
  const item = id ? inventoryItems.find((i) => i.id === id) : null;
  $('inventoryForm').reset();
  $('inventoryId').value = id || '';
  $('inventoryModalTitle').textContent = id ? 'Edit Shirt' : 'Add Shirt';
  $('inventoryDeleteBtn').style.display = id ? '' : 'none';
  setFormValues(INVENTORY_FIELDS, item, {
    group: inventoryGroupFilterEl.value || "Kai's Inventory Sheet",
    status: 'Tradeable',
  });
  openModal('inventoryModal');
}

$('inventoryForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await saveRecord({
      collectionName: 'inventory',
      idElId: 'inventoryId',
      fields: INVENTORY_FIELDS,
      fileElId: 'invImageFile',
      imageKind: 'inventory',
      modalId: 'inventoryModal',
      successMsg: 'Shirt saved!',
    });
  } catch (err) {
    showToast(`Save failed: ${err.message}`, true);
  }
});

$('inventoryDeleteBtn').addEventListener('click', () => deleteRecord({
  collectionName: 'inventory',
  idElId: 'inventoryId',
  modalId: 'inventoryModal',
  confirmMsg: 'Delete this shirt from the inventory?',
  successMsg: 'Shirt deleted',
}));

onSnapshot(collection(db, 'inventory'), (snap) => {
  inventoryItems = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  populateInventoryFilterOptions();
  renderInventory();
});

/* =====================================================================
   WISHLIST
   ===================================================================== */

const WISHLIST_FIELDS = [
  ['wishTeam', 'team'], ['wishName', 'name'], ['wishYear', 'year'],
  ['wishSize', 'size'], ['wishType', 'type'], ['wishColor', 'color'],
  ['wishTrade', 'trade'], ['wishNotes', 'notes'],
];

const wishlistSearchEl = $('wishlistSearch');
const wishlistGridEl = $('wishlistGrid');
wishlistSearchEl.addEventListener('input', renderWishlist);

function wishlistCardHTML(item) {
  return `
    <div class="card" data-id="${item.id}">
      <div class="card-photo">${photoCellHTML(item, 'No photo')}</div>
      <div class="card-body">
        <div class="card-title"><span>${escapeHtml(item.name)}</span><span class="team-num">#${escapeHtml(item.team)}</span></div>
        <div class="card-meta">${metaLine([item.year, item.size, item.type, item.color])}</div>
        ${item.trade ? `<span class="badge badge-special">Will trade: ${escapeHtml(item.trade)}</span>` : ''}
        ${item.notes ? `<div class="card-notes">${escapeHtml(item.notes)}</div>` : ''}
        <div class="card-footer admin-only flex">
          <button class="btn btn-secondary btn-small" data-edit-wishlist="${item.id}">Edit / Photo</button>
        </div>
      </div>
    </div>`;
}

function renderWishlist() {
  const search = wishlistSearchEl.value.trim().toLowerCase();
  const filtered = wishlistItems.filter((it) => {
    if (!search) return true;
    const hay = `${it.team} ${it.name} ${it.notes || ''}`.toLowerCase();
    return hay.includes(search);
  });
  $('wishlistCount').textContent = `${filtered.length} item${filtered.length === 1 ? '' : 's'}`;
  wishlistGridEl.innerHTML = filtered.length
    ? filtered.map(wishlistCardHTML).join('')
    : '<div class="empty-state">Nothing on the wishlist matches your search.</div>';
}

wishlistGridEl.addEventListener('click', (e) => {
  const editBtn = e.target.closest('[data-edit-wishlist]');
  if (editBtn) openWishlistModal(editBtn.dataset.editWishlist);
});

$('addWishlistBtn').addEventListener('click', () => openWishlistModal(null));

function openWishlistModal(id) {
  const item = id ? wishlistItems.find((i) => i.id === id) : null;
  $('wishlistForm').reset();
  $('wishlistId').value = id || '';
  $('wishlistModalTitle').textContent = id ? 'Edit Wishlist Item' : 'Add Wishlist Item';
  $('wishlistDeleteBtn').style.display = id ? '' : 'none';
  setFormValues(WISHLIST_FIELDS, item);
  openModal('wishlistModal');
}

$('wishlistForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await saveRecord({
      collectionName: 'wishlist',
      idElId: 'wishlistId',
      fields: WISHLIST_FIELDS,
      fileElId: 'wishImageFile',
      imageKind: 'wishlist',
      modalId: 'wishlistModal',
      successMsg: 'Wishlist item saved!',
    });
  } catch (err) {
    showToast(`Save failed: ${err.message}`, true);
  }
});

$('wishlistDeleteBtn').addEventListener('click', () => deleteRecord({
  collectionName: 'wishlist',
  idElId: 'wishlistId',
  modalId: 'wishlistModal',
  confirmMsg: 'Delete this wishlist item?',
  successMsg: 'Wishlist item deleted',
}));

onSnapshot(collection(db, 'wishlist'), (snap) => {
  wishlistItems = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  renderWishlist();
});

/* =====================================================================
   PENDING TRADES
   ===================================================================== */

const TRADE_FIELDS = [
  ['tradeTeam', 'team'], ['tradeWho', 'who'], ['tradeFor', 'tradingFor'],
  ['tradeAway', 'trading'], ['tradeTicket', 'ticket'], ['tradeNotes', 'notes'],
  ['tradeConfirmed', 'confirmed'], ['tradeDone', 'done'],
];

const tradesBodyEl = $('tradesBody');

function tradeRowHTML(item) {
  return `
    <tr data-id="${item.id}">
      <td>${escapeHtml(item.team)}</td>
      <td>${escapeHtml(item.who)}</td>
      <td>${escapeHtml(item.tradingFor)}</td>
      <td>${escapeHtml(item.trading)}</td>
      <td>${escapeHtml(item.ticket)}</td>
      <td><input type="checkbox" data-toggle="confirmed" data-id="${item.id}" ${item.confirmed ? 'checked' : ''} ${isAdmin ? '' : 'disabled'}></td>
      <td><input type="checkbox" data-toggle="done" data-id="${item.id}" ${item.done ? 'checked' : ''} ${isAdmin ? '' : 'disabled'}></td>
      <td>${escapeHtml(item.notes)}</td>
      <td class="admin-only"><button class="btn btn-secondary btn-small" data-edit-trade="${item.id}">Edit</button></td>
    </tr>`;
}

function renderTrades() {
  tradesBodyEl.innerHTML = tradeItems.length
    ? tradeItems.map(tradeRowHTML).join('')
    : `<tr><td colspan="9" class="empty-state">No pending trades right now.</td></tr>`;
}

tradesBodyEl.addEventListener('change', (e) => {
  const cb = e.target.closest('input[type="checkbox"][data-toggle]');
  if (!cb || !isAdmin) return;
  updateDoc(doc(db, 'trades', cb.dataset.id), { [cb.dataset.toggle]: cb.checked })
    .catch((err) => showToast(`Update failed: ${err.message}`, true));
});

tradesBodyEl.addEventListener('click', (e) => {
  const editBtn = e.target.closest('[data-edit-trade]');
  if (editBtn) openTradeModal(editBtn.dataset.editTrade);
});

$('addTradeBtn').addEventListener('click', () => openTradeModal(null));

function openTradeModal(id) {
  const item = id ? tradeItems.find((i) => i.id === id) : null;
  $('tradeForm').reset();
  $('tradeId').value = id || '';
  $('tradeModalTitle').textContent = id ? 'Edit Trade' : 'Add Trade';
  $('tradeDeleteBtn').style.display = id ? '' : 'none';
  setFormValues(TRADE_FIELDS, item);
  openModal('tradeModal');
}

$('tradeForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await saveRecord({
      collectionName: 'trades',
      idElId: 'tradeId',
      fields: TRADE_FIELDS,
      fileElId: null,
      modalId: 'tradeModal',
      successMsg: 'Trade saved!',
    });
  } catch (err) {
    showToast(`Save failed: ${err.message}`, true);
  }
});

$('tradeDeleteBtn').addEventListener('click', () => deleteRecord({
  collectionName: 'trades',
  idElId: 'tradeId',
  modalId: 'tradeModal',
  confirmMsg: 'Delete this trade?',
  successMsg: 'Trade deleted',
}));

onSnapshot(collection(db, 'trades'), (snap) => {
  tradeItems = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  renderTrades();
});
