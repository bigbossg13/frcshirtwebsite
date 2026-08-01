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

/* ---------- lightbox ---------- */
function openLightbox(url) {
  $('lightboxImg').src = url;
  $('lightbox').classList.add('open');
}
$('lightbox').addEventListener('click', () => {
  $('lightbox').classList.remove('open');
  $('lightboxImg').src = '';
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

/* ---------- image upload helper ---------- */
async function uploadImage(kind, id, file) {
  const path = `shirt-images/${kind}/${id}/${Date.now()}-${file.name}`;
  const storageRef = ref(storage, path);
  await uploadBytes(storageRef, file);
  return getDownloadURL(storageRef);
}

/* =====================================================================
   INVENTORY
   ===================================================================== */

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
  const photo = item.imageUrl
    ? `<img src="${escapeHtml(item.imageUrl)}" class="lightbox-trigger" data-full="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.name)} shirt">`
    : `<div class="no-photo">No photo yet</div>`;
  return `
    <div class="card" data-id="${item.id}">
      <div class="card-photo">${photo}</div>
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
  if (editBtn) { openInventoryModal(editBtn.dataset.editInventory); return; }
  const img = e.target.closest('.lightbox-trigger');
  if (img) openLightbox(img.dataset.full);
});

$('addInventoryBtn').addEventListener('click', () => openInventoryModal(null));

function openInventoryModal(id) {
  const item = id ? inventoryItems.find((i) => i.id === id) : null;
  $('inventoryForm').reset();
  $('inventoryId').value = id || '';
  $('inventoryModalTitle').textContent = id ? 'Edit Shirt' : 'Add Shirt';
  $('inventoryDeleteBtn').style.display = id ? '' : 'none';

  $('invTeam').value = item?.team || '';
  $('invName').value = item?.name || '';
  $('invGroup').value = item?.group || inventoryGroupFilterEl.value || "Kai's Inventory Sheet";
  $('invYear').value = item?.year || '';
  $('invSize').value = item?.size || '';
  $('invType').value = item?.type || '';
  $('invColor').value = item?.color || '';
  $('invStatus').value = item?.status || 'Tradeable';
  $('invNam').value = item?.nam || '';
  $('invNotes').value = item?.notes || '';

  openModal('inventoryModal');
}

$('inventoryForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = $('inventoryId').value;
  const data = {
    team: $('invTeam').value.trim(),
    name: $('invName').value.trim(),
    group: $('invGroup').value.trim(),
    year: $('invYear').value.trim(),
    size: $('invSize').value.trim(),
    type: $('invType').value.trim(),
    color: $('invColor').value.trim(),
    status: $('invStatus').value,
    nam: $('invNam').value.trim(),
    notes: $('invNotes').value.trim(),
  };
  try {
    let docId = id;
    if (id) {
      await updateDoc(doc(db, 'inventory', id), data);
    } else {
      const newRef = await addDoc(collection(db, 'inventory'), { ...data, imageUrl: null, createdAt: serverTimestamp() });
      docId = newRef.id;
    }
    const file = $('invImageFile').files[0];
    if (file) {
      const imageUrl = await uploadImage('inventory', docId, file);
      await updateDoc(doc(db, 'inventory', docId), { imageUrl });
    }
    closeModal('inventoryModal');
    showToast('Shirt saved!');
  } catch (err) {
    showToast(`Save failed: ${err.message}`, true);
  }
});

$('inventoryDeleteBtn').addEventListener('click', async () => {
  const id = $('inventoryId').value;
  if (!id || !confirm('Delete this shirt from the inventory?')) return;
  try {
    await deleteDoc(doc(db, 'inventory', id));
    closeModal('inventoryModal');
    showToast('Shirt deleted');
  } catch (err) {
    showToast(`Delete failed: ${err.message}`, true);
  }
});

onSnapshot(collection(db, 'inventory'), (snap) => {
  inventoryItems = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  populateInventoryFilterOptions();
  renderInventory();
});

/* =====================================================================
   WISHLIST
   ===================================================================== */

const wishlistSearchEl = $('wishlistSearch');
const wishlistGridEl = $('wishlistGrid');
wishlistSearchEl.addEventListener('input', renderWishlist);

function wishlistCardHTML(item) {
  const photo = item.imageUrl
    ? `<img src="${escapeHtml(item.imageUrl)}" class="lightbox-trigger" data-full="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.name)} shirt">`
    : `<div class="no-photo">No photo</div>`;
  return `
    <div class="card" data-id="${item.id}">
      <div class="card-photo">${photo}</div>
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
  if (editBtn) { openWishlistModal(editBtn.dataset.editWishlist); return; }
  const img = e.target.closest('.lightbox-trigger');
  if (img) openLightbox(img.dataset.full);
});

$('addWishlistBtn').addEventListener('click', () => openWishlistModal(null));

function openWishlistModal(id) {
  const item = id ? wishlistItems.find((i) => i.id === id) : null;
  $('wishlistForm').reset();
  $('wishlistId').value = id || '';
  $('wishlistModalTitle').textContent = id ? 'Edit Wishlist Item' : 'Add Wishlist Item';
  $('wishlistDeleteBtn').style.display = id ? '' : 'none';

  $('wishTeam').value = item?.team || '';
  $('wishName').value = item?.name || '';
  $('wishYear').value = item?.year || '';
  $('wishSize').value = item?.size || '';
  $('wishType').value = item?.type || '';
  $('wishColor').value = item?.color || '';
  $('wishTrade').value = item?.trade || '';
  $('wishNotes').value = item?.notes || '';

  openModal('wishlistModal');
}

$('wishlistForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = $('wishlistId').value;
  const data = {
    team: $('wishTeam').value.trim(),
    name: $('wishName').value.trim(),
    year: $('wishYear').value.trim(),
    size: $('wishSize').value.trim(),
    type: $('wishType').value.trim(),
    color: $('wishColor').value.trim(),
    trade: $('wishTrade').value.trim(),
    notes: $('wishNotes').value.trim(),
  };
  try {
    let docId = id;
    if (id) {
      await updateDoc(doc(db, 'wishlist', id), data);
    } else {
      const newRef = await addDoc(collection(db, 'wishlist'), { ...data, imageUrl: null, createdAt: serverTimestamp() });
      docId = newRef.id;
    }
    const file = $('wishImageFile').files[0];
    if (file) {
      const imageUrl = await uploadImage('wishlist', docId, file);
      await updateDoc(doc(db, 'wishlist', docId), { imageUrl });
    }
    closeModal('wishlistModal');
    showToast('Wishlist item saved!');
  } catch (err) {
    showToast(`Save failed: ${err.message}`, true);
  }
});

$('wishlistDeleteBtn').addEventListener('click', async () => {
  const id = $('wishlistId').value;
  if (!id || !confirm('Delete this wishlist item?')) return;
  try {
    await deleteDoc(doc(db, 'wishlist', id));
    closeModal('wishlistModal');
    showToast('Wishlist item deleted');
  } catch (err) {
    showToast(`Delete failed: ${err.message}`, true);
  }
});

onSnapshot(collection(db, 'wishlist'), (snap) => {
  wishlistItems = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  renderWishlist();
});

/* =====================================================================
   PENDING TRADES
   ===================================================================== */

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

  $('tradeTeam').value = item?.team || '';
  $('tradeWho').value = item?.who || '';
  $('tradeFor').value = item?.tradingFor || '';
  $('tradeAway').value = item?.trading || '';
  $('tradeTicket').value = item?.ticket || '';
  $('tradeConfirmed').checked = !!item?.confirmed;
  $('tradeDone').checked = !!item?.done;
  $('tradeNotes').value = item?.notes || '';

  openModal('tradeModal');
}

$('tradeForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = $('tradeId').value;
  const data = {
    team: $('tradeTeam').value.trim(),
    who: $('tradeWho').value.trim(),
    tradingFor: $('tradeFor').value.trim(),
    trading: $('tradeAway').value.trim(),
    ticket: $('tradeTicket').value.trim(),
    confirmed: $('tradeConfirmed').checked,
    done: $('tradeDone').checked,
    notes: $('tradeNotes').value.trim(),
  };
  try {
    if (id) {
      await updateDoc(doc(db, 'trades', id), data);
    } else {
      await addDoc(collection(db, 'trades'), { ...data, createdAt: serverTimestamp() });
    }
    closeModal('tradeModal');
    showToast('Trade saved!');
  } catch (err) {
    showToast(`Save failed: ${err.message}`, true);
  }
});

$('tradeDeleteBtn').addEventListener('click', async () => {
  const id = $('tradeId').value;
  if (!id || !confirm('Delete this trade?')) return;
  try {
    await deleteDoc(doc(db, 'trades', id));
    closeModal('tradeModal');
    showToast('Trade deleted');
  } catch (err) {
    showToast(`Delete failed: ${err.message}`, true);
  }
});

onSnapshot(collection(db, 'trades'), (snap) => {
  tradeItems = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  renderTrades();
});
