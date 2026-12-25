import { firebaseConfig } from './firebase-config.js';
import { seedInventory, seedWishlist, seedTrades } from './seed-data.js';
import { compressPhoto, makeThumb } from './images.js';
import {
  apparelOf, orderApparel, orderRegions, programOf, regionHeading, regionsOf,
} from './categories.js';
import { loadTeamList, lookUpTeam } from './team-lookup.js';
import { escapeHtml, isNew, offerText, sortItems, toCsv } from './utils.js';

import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  getFirestore, collection, onSnapshot, getDoc, updateDoc, doc,
  writeBatch, serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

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

const $ = (id) => document.getElementById(id);

let isAdmin = false;
let alreadySeeded = false;
let inventoryItems = [];
let wishlistItems = [];
let tradeItems = [];

const SHEET_ORDER = ["Kai's Inventory Sheet", 'PNW Shirts', 'Other Shirts', 'Event Shirts'];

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

function photoCellHTML(item) {
  if (!item.thumb) return '';
  const count = item.photoIds.length;
  return `<div class="card-photo">
    <button type="button" class="photo-btn" data-photo-ids="${escapeHtml(item.photoIds.join(','))}" data-photo-name="${escapeHtml(describeItem(item))}" aria-label="View photos of ${escapeHtml(describeItem(item))}">
      <img src="${escapeHtml(item.thumb)}" alt="${escapeHtml(item.name)} ${escapeHtml(item.type)}">
      ${count > 1 ? `<span class="photo-count">${count} photos</span>` : ''}
    </button></div>`;
}

const newBadgeHTML = (item) => (isNew(item) ? '<span class="badge badge-new">New</span>' : '');
const countLabel = (n) => `${n} item${n === 1 ? '' : 's'}`;

// Every word has to match something on the item, in any order. "#2046" works like "2046".
function matchesSearch(item, search) {
  const text = [programOf(item), item.team, item.name, item.year, item.size, item.type, apparelOf(item),
    item.color, ...regionsOf(item), item.notes].filter(Boolean).join(' ').toLowerCase();
  return search.toLowerCase().split(/\s+/).every((word) => text.includes(word.replace(/^#/, '')));
}

// FRC is the usual case, so only FTC gets spelled out.
const teamLabel = (item) => (programOf(item) === 'FTC' && /\d/.test(item.team) ? `FTC #${item.team}` : `#${item.team}`);
const describeItem = (item) => [item.year, item.name, item.type].filter(Boolean).join(' ');
const forScreenReaders = (text) => `<span class="visually-hidden"> ${escapeHtml(text)}</span>`;

/* ---------- keeping keyboard focus when lists are redrawn ---------- */
// Redrawing replaces the buttons, so find the new copy of the one that had focus.
function restoreFocus(el, root = document, fallback = document.querySelector('main')) {
  const attr = [...el.attributes].find(({ name, value }) => name.startsWith('data-') && value);
  const target = el.isConnected || !attr ? el : root.querySelector(`[${attr.name}="${CSS.escape(attr.value)}"]`);
  if (target?.isConnected) target.focus();
  else fallback.focus({ preventScroll: true });
}

function redraw(container, html, fallback) {
  const focused = container.contains(document.activeElement) ? document.activeElement : null;
  container.innerHTML = html;
  if (focused) restoreFocus(focused, container, fallback);
}

/* ---------- filters and grouping ---------- */
function countBy(items, namesOf) {
  const counts = new Map();
  items.forEach((item) => namesOf(item).forEach((name) => counts.set(name, (counts.get(name) || 0) + 1)));
  return counts;
}

function fillFilter(selectEl, allLabel, counts, names) {
  const previous = selectEl.value;
  selectEl.innerHTML = `<option value="">${allLabel}</option>`
    + names.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)} (${counts.get(name)})</option>`).join('');
  if (names.includes(previous)) selectEl.value = previous;
}

function fillCategoryFilters(prefix, items) {
  const regions = countBy(items, regionsOf);
  const apparel = countBy(items, (item) => [apparelOf(item)]);
  fillFilter($(`${prefix}RegionFilter`), 'All regions', regions, orderRegions(regions));
  fillFilter($(`${prefix}TypeFilter`), 'All apparel', apparel, orderApparel(apparel));
}

function matchesFilters(prefix, item) {
  const region = $(`${prefix}RegionFilter`).value;
  const type = $(`${prefix}TypeFilter`).value;
  return (!region || regionsOf(item).includes(region))
    && (!type || apparelOf(item) === type)
    && matchesSearch(item, $(`${prefix}Search`).value);
}

// Each collection is 'loading', 'ready', 'offline' or 'failed'.
const loadState = { inventory: 'loading', wishlist: 'loading', trades: 'loading' };

function loadMessage(collectionName, things) {
  return {
    loading: `Loading ${things}&hellip;`,
    offline: `Couldn't load ${things}. Check your internet connection. They'll show up here once you're back online.`,
    failed: `Couldn't load ${things}. Refresh the page to try again.`,
  }[loadState[collectionName]];
}

function countText(collectionName, n) {
  if (loadState[collectionName] === 'ready') return countLabel(n);
  return loadState[collectionName] === 'loading' ? 'Loading\u2026' : 'Not loaded';
}

const messageHTML = (message) => `<div class="empty-state"><p>${message}</p></div>`;
const noMatchesHTML = (message) => `
  <div class="empty-state">
    <p>${message}</p>
    <button type="button" class="btn btn-secondary" data-clear-filters>Clear search and filters</button>
  </div>`;

function setUpToolbar(prefix, render) {
  const toolbar = $(`${prefix}Toolbar`);
  const toggle = toolbar.querySelector('.filter-toggle');
  const filters = [...toolbar.querySelectorAll('.filters select[data-filter]')];
  const update = () => {
    const active = filters.filter((el) => el.value).length;
    toggle.textContent = active ? `Filters (${active})` : 'Filters';
    render();
  };
  $(`${prefix}Search`).addEventListener('input', update);
  toolbar.querySelectorAll('.filters select').forEach((el) => el.addEventListener('change', update));
  toggle.addEventListener('click', () => {
    toggle.setAttribute('aria-expanded', String(toolbar.classList.toggle('filters-open')));
  });
  $(`tab-${prefix}`).addEventListener('click', (e) => {
    if (!e.target.closest('[data-clear-filters]')) return;
    $(`${prefix}Search`).value = '';
    filters.forEach((el) => { el.value = ''; });
    update();
  });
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
  toastTimer = setTimeout(() => t.classList.remove('show'), isError ? 10000 : 3000);
}

/* ---------- modals ---------- */
// While a dialog is open the page behind it is inert, so Tab can't wander out of it.
let focusBeforeModal = null;
const pageEls = document.querySelectorAll('header, nav, main, footer');

// What the open form held when it was opened, to tell whether closing it would lose anything.
let formAtOpen = null;
const EDIT_FORMS = '#inventoryForm, #wishlistForm, #tradeForm';

function formState(form) {
  const values = [...form.querySelectorAll('input:not([type="file"]), select, textarea')]
    .map((el) => (el.type === 'checkbox' ? el.checked : el.value));
  return JSON.stringify([values, photoDraft.map((photo) => photo.id ?? 'new')]);
}

const openEditForm = () => document.querySelector('.modal-overlay.open')?.querySelector(EDIT_FORMS);

function hasUnsavedChanges() {
  const form = openEditForm();
  return !!form && formState(form) !== formAtOpen;
}

function rememberFormState() {
  const form = openEditForm();
  formAtOpen = form ? formState(form) : null;
}

// For Cancel, the X, Escape and clicks outside the form. Saving uses closeModal directly.
function dismissModal(id) {
  if (hasUnsavedChanges() && !confirm("Close without saving? You'll lose what you entered.")) return;
  closeModal(id);
}

window.addEventListener('beforeunload', (e) => {
  if (hasUnsavedChanges()) e.preventDefault();
});

function openModal(id, focusEl = $(id).querySelector('[role="dialog"]')) {
  focusBeforeModal = document.activeElement;
  $(id).classList.add('open');
  pageEls.forEach((el) => { el.inert = true; });
  focusEl.focus();
  rememberFormState();
}

function closeModal(id) {
  $(id).classList.remove('open');
  pageEls.forEach((el) => { el.inert = false; });
  if (focusBeforeModal) restoreFocus(focusBeforeModal);
}

document.querySelectorAll('[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => dismissModal(btn.dataset.close));
});
document.querySelectorAll('.modal-overlay').forEach((overlay) => {
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) dismissModal(overlay.id);
  });
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    document.querySelectorAll('.modal-overlay.open, .lightbox.open').forEach((el) => dismissModal(el.id));
  }
  if ($('lightbox').classList.contains('open')) {
    if (e.key === 'ArrowLeft') stepLightbox(-1);
    if (e.key === 'ArrowRight') stepLightbox(1);
  }
});

/* ---------- theme ---------- */
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  $('themeBtn').textContent = theme === 'dark' ? 'Light mode' : 'Dark mode';
}
applyTheme(document.documentElement.dataset.theme);
$('themeBtn').addEventListener('click', () => {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem('theme', theme);
  applyTheme(theme);
});

/* ---------- photos ---------- */
// Full-size photos live in their own collection so the catalog only downloads thumbnails.
const photoCache = new Map();
function loadPhoto(id) {
  if (!photoCache.has(id)) {
    const request = getDoc(doc(db, 'photos', id)).then((snap) => {
      if (!snap.exists()) throw new Error('that photo no longer exists');
      return snap.data().data;
    });
    request.catch(() => photoCache.delete(id));
    photoCache.set(id, request);
  }
  return photoCache.get(id);
}

let lightboxIds = [];
let lightboxIndex = 0;
let lightboxName = '';

async function showLightboxPhoto() {
  const id = lightboxIds[lightboxIndex];
  const multiple = lightboxIds.length > 1;
  $('lightboxImg').removeAttribute('src');
  $('lightboxImg').alt = multiple ? `${lightboxName}, photo ${lightboxIndex + 1}` : lightboxName;
  $('lightboxPrev').hidden = !multiple;
  $('lightboxNext').hidden = !multiple;
  $('lightboxCount').textContent = multiple ? `${lightboxIndex + 1} of ${lightboxIds.length}` : '';
  try {
    const data = await loadPhoto(id);
    if (id === lightboxIds[lightboxIndex]) $('lightboxImg').src = data;
  } catch (err) {
    showToast(`Couldn't load photo: ${err.message}`, true);
  }
}

function stepLightbox(step) {
  lightboxIndex = (lightboxIndex + step + lightboxIds.length) % lightboxIds.length;
  showLightboxPhoto();
}

document.addEventListener('click', (e) => {
  const btn = e.target.closest('.photo-btn');
  if (!btn) return;
  lightboxIds = btn.dataset.photoIds.split(',');
  lightboxIndex = 0;
  lightboxName = btn.dataset.photoName;
  openModal('lightbox', $('lightboxClose'));
  showLightboxPhoto();
});
$('lightboxPrev').addEventListener('click', () => stepLightbox(-1));
$('lightboxNext').addEventListener('click', () => stepLightbox(1));
$('lightbox').addEventListener('click', (e) => {
  if (!e.target.closest('.lightbox-nav')) closeModal('lightbox');
});

function setSaveDisabled(form, disabled) {
  form.querySelectorAll('[type="submit"]').forEach((btn) => { btn.disabled = disabled; });
}

// Photos in the open edit form: saved ones have an id, newly picked ones don't yet.
const MAX_PHOTOS = 6;
let photoDraft = [];
let savedPhotoIds = [];

function renderPhotoDraft() {
  const html = photoDraft.map((photo, i) => `
    <div class="photo-tile">
      ${photo.data ? `<img src="${escapeHtml(photo.data)}" alt="Photo ${i + 1}">` : '<span class="hint">Loading&hellip;</span>'}
      <div class="photo-tile-actions">
        ${i === 0 ? '<span class="badge badge-other">Cover</span>' : `<button type="button" class="btn btn-secondary btn-small" data-cover-photo="${i}">Make cover</button>`}
        <button type="button" class="btn btn-secondary btn-small" data-remove-photo="${i}" aria-label="Remove photo ${i + 1}">Remove</button>
      </div>
    </div>`).join('');
  document.querySelectorAll('.photo-tiles').forEach((el) => redraw(el, html, el.nextElementSibling));
}

function startPhotoDraft(item) {
  savedPhotoIds = item?.photoIds ?? [];
  photoDraft = savedPhotoIds.map((id) => ({ id }));
  renderPhotoDraft();
  photoDraft.forEach(async (photo) => {
    try {
      photo.data = await loadPhoto(photo.id);
      renderPhotoDraft();
    } catch (err) {
      showToast(`Couldn't load photo: ${err.message}`, true);
    }
  });
}

document.querySelectorAll('.photo-input').forEach((input) => {
  input.addEventListener('change', async () => {
    const files = [...input.files];
    const draft = photoDraft;
    input.value = '';
    setSaveDisabled(input.form, true);
    try {
      for (const file of files) {
        if (draft.length >= MAX_PHOTOS) throw new Error(`Each item can have up to ${MAX_PHOTOS} photos.`);
        draft.push({ data: await compressPhoto(file) });
        renderPhotoDraft();
      }
    } catch (err) {
      showToast(err.message, true);
    } finally {
      setSaveDisabled(input.form, false);
    }
  });
});

document.querySelectorAll('.photo-tiles').forEach((el) => {
  el.addEventListener('click', (e) => {
    const { removePhoto, coverPhoto } = e.target.dataset;
    if (removePhoto) photoDraft.splice(Number(removePhoto), 1);
    if (coverPhoto) photoDraft.unshift(...photoDraft.splice(Number(coverPhoto), 1));
    if (removePhoto || coverPhoto) renderPhotoDraft();
  });
});

// Adds the draft's photo writes to the batch and returns the fields to store on the item.
async function stagePhotos(batch) {
  const photoIds = photoDraft.map((photo) => {
    if (photo.id) return photo.id;
    const photoRef = doc(collection(db, 'photos'));
    batch.set(photoRef, { data: photo.data });
    return photoRef.id;
  });
  savedPhotoIds.filter((id) => !photoIds.includes(id))
    .forEach((id) => batch.delete(doc(db, 'photos', id)));

  const [cover] = photoDraft;
  const thumb = cover ? await makeThumb(cover.data ?? await loadPhoto(cover.id)) : null;
  return { photoIds, thumb };
}

/* ---------- tabs ---------- */
// The tab is in the address (#wishlist), so it can be shared and survives a refresh.
function showTabFromAddress() {
  const links = [...document.querySelectorAll('.tab-btn')];
  const current = links.find((link) => link.hash === location.hash) ?? links[0];
  links.forEach((link) => {
    const active = link === current;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
    $(`tab-${link.dataset.tab}`).classList.toggle('active', active);
  });
}
window.addEventListener('hashchange', showTabFromAddress);
showTabFromAddress();

/* ---------- auth ---------- */
const SIGN_IN_ERRORS = {
  'auth/too-many-requests': 'Too many tries. Wait a few minutes, then try again.',
  'auth/network-request-failed': "Couldn't connect. Check your internet connection and try again.",
  'auth/user-disabled': 'This account has been turned off.',
};
['invalid-credential', 'wrong-password', 'user-not-found', 'invalid-email'].forEach((code) => {
  SIGN_IN_ERRORS[`auth/${code}`] = "That email and password don't match. Check both and try again.";
});

$('loginBtn').addEventListener('click', () => {
  $('loginError').textContent = '';
  openModal('loginModal', $('loginEmail'));
});
$('logoutBtn').addEventListener('click', () => {
  signOut(auth).then(() => showToast('Signed out'));
});

$('loginForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const email = $('loginEmail').value.trim();
  const password = $('loginPassword').value;
  $('loginError').textContent = '';
  setSaveDisabled($('loginForm'), true);
  signInWithEmailAndPassword(auth, email, password)
    .then(() => {
      closeModal('loginModal');
      $('loginForm').reset();
      showToast('Signed in');
    })
    .catch((err) => {
      $('loginError').textContent = SIGN_IN_ERRORS[err.code] ?? `Couldn't sign in (${err.code}). Try again in a minute.`;
    })
    .finally(() => setSaveDisabled($('loginForm'), false));
});

onAuthStateChanged(auth, async (user) => {
  let admin = false;
  if (user) {
    try {
      admin = (await getDoc(doc(db, 'admins', user.uid))).exists();
      if (!admin) {
        showToast(`This account isn't an admin. Its UID is ${user.uid} (see step 4 of the README).`, true);
      }
    } catch (err) {
      showToast(`Couldn't check admin access: ${err.message}`, true);
    }
  }
  if (auth.currentUser !== user) return; // signed out or switched accounts while checking
  isAdmin = admin;
  document.body.classList.toggle('is-admin', isAdmin);
  $('loginBtn').style.display = user ? 'none' : '';
  $('logoutBtn').style.display = user ? '' : 'none';
  refreshSeedButtonVisibility();
});

/* ---------- live data ---------- */
function subscribe(collectionName, onItems) {
  onSnapshot(collection(db, collectionName), { includeMetadataChanges: true }, (snap) => {
    // With no connection, Firestore reports an empty list from its cache.
    const state = snap.empty && snap.metadata.fromCache ? 'offline' : 'ready';
    if (state === loadState[collectionName] && !snap.docChanges().length) return;
    loadState[collectionName] = state;
    onItems(snap.docs.map((d) => ({ ...d.data({ serverTimestamps: 'estimate' }), id: d.id })));
  }, (err) => {
    console.error(err);
    loadState[collectionName] = 'failed';
    onItems([]);
  });
}

/* ---------- one-time sheet import ---------- */
function refreshSeedButtonVisibility() {
  $('importSeedBtn').style.display = (isAdmin && !alreadySeeded) ? '' : 'none';
}

onSnapshot(doc(db, 'meta', 'seedInfo'), (snap) => {
  alreadySeeded = snap.exists();
  refreshSeedButtonVisibility();
}, (err) => showToast(`Couldn't load setup info: ${err.message}`, true));

$('importSeedBtn').addEventListener('click', async () => {
  if (!confirm('Import the original spreadsheet data into Inventory, Wishlist, and Pending Trades? This should only be done once.')) return;
  try {
    const batch = writeBatch(db);
    // No createdAt: imported shirts aren't new, so they shouldn't get the "New" badge.
    Object.entries({ inventory: seedInventory, wishlist: seedWishlist, trades: seedTrades })
      .forEach(([name, items]) => {
        items.forEach((item) => batch.set(doc(collection(db, name)), item));
      });
    batch.set(doc(db, 'meta', 'seedInfo'), { seeded: true, seededAt: serverTimestamp() });
    await batch.commit();
    showToast('Sheet data imported!');
  } catch (err) {
    showToast(`Import failed: ${err.message}`, true);
  }
});

/* ---------- quick entry in the add forms ---------- */
const thisYear = new Date().getFullYear();
const QUICK_PICKS = {
  Type: ['T-Shirt', 'Hoodie', 'Long Sleeve', 'Polo', 'Jacket', 'Hat'],
  Size: ['S', 'M', 'L', 'XL', '2XL', '3XL', 'N/A'],
  Year: [0, 1, 2, 3, 4].map((ago) => String(thisYear - ago)),
};

function showPickedChips(form) {
  form.querySelectorAll('.chips').forEach((chips) => {
    chips.querySelectorAll('button').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.textContent === $(chips.dataset.for).value));
    });
  });
}

document.querySelectorAll('.chips').forEach((chips) => {
  const input = $(chips.dataset.for);
  chips.innerHTML = QUICK_PICKS[chips.dataset.picks]
    .map((value) => `<button type="button" class="chip">${value}</button>`).join('');
  chips.addEventListener('click', (e) => {
    const btn = e.target.closest('.chip');
    if (!btn) return;
    input.value = input.value === btn.textContent ? '' : btn.textContent;
    showPickedChips(input.form);
  });
  input.addEventListener('input', () => showPickedChips(input.form));
});

// Fills in name and region from the team number, but never replaces something typed by hand.
function setUpTeamAutofill(prefix) {
  const teamEl = $(`${prefix}Team`);
  const programEl = $(`${prefix}Program`);
  const hintEl = $(`${prefix}TeamHint`);
  const targets = { name: $(`${prefix}Name`), region: $(`${prefix}Region`) };
  let filled = {};

  async function fillFromTeam() {
    const team = teamEl.value.trim();
    const program = programEl.value;
    const otherProgram = program === 'FRC' ? 'FTC' : 'FRC';
    let found = { name: '', region: '' };
    let hint = '';
    if (/\d/.test(team)) {
      try {
        found = await lookUpTeam(team, program);
        hint = [found.name, found.region].filter(Boolean).join(', ');
        hint = hint ? `${program} team found: ${hint}`
          : `No ${program} team found. If it's an ${otherProgram} team, switch to ${otherProgram}. Otherwise, type the name yourself.`;
      } catch {
        hint = "Couldn't load the team list. Type the name yourself.";
      }
      // The form changed while looking this one up.
      if (teamEl.value.trim() !== team || programEl.value !== program) return;
      const owned = [...inventoryItems, ...wishlistItems].find((item) => item.team === team && programOf(item) === program);
      if (owned) found = { name: owned.name, region: owned.region || found.region };
    }
    hintEl.textContent = hint;
    Object.entries(targets).forEach(([key, el]) => {
      if (el.value && el.value !== filled[key]) return;
      el.value = found[key];
      filled[key] = found[key];
    });
  }

  function offerRegions() {
    loadTeamList(programEl.value).then(({ regions }) => {
      $('regionOptions').innerHTML = regions.map((name) => `<option value="${escapeHtml(name)}">`).join('');
    }, () => {}); // the hint reports this when a team number is typed
  }

  teamEl.addEventListener('input', fillFromTeam);
  programEl.addEventListener('change', () => {
    offerRegions();
    fillFromTeam();
  });

  return function resetAutofill() {
    filled = {};
    hintEl.textContent = '';
    offerRegions();
  };
}

/* ---------- shared record save/delete (inventory, wishlist, trades) ---------- */
async function saveRecord({
  collectionName, idElId, formId, fields, hasPhotos, modalId, successMsg, addAnother,
}) {
  setSaveDisabled($(formId), true);
  try {
    const id = $(idElId).value;
    const batch = writeBatch(db);
    const data = getFormValues(fields);
    if (hasPhotos) Object.assign(data, await stagePhotos(batch));
    if (id) {
      batch.update(doc(db, collectionName, id), data);
    } else {
      batch.set(doc(collection(db, collectionName)), { ...data, createdAt: serverTimestamp() });
    }
    await batch.commit();
    if (addAnother) addAnother(data);
    else closeModal(modalId);
    showToast(successMsg);
  } catch (err) {
    showToast(`Save failed: ${err.message}`, true);
  } finally {
    setSaveDisabled($(formId), false);
  }
}

const describeForDelete = (item) => `${describeItem(item)} (${teamLabel(item)})${item.photoIds?.length ? ' and its photos' : ''}`;

async function deleteRecord({
  collectionName, idElId, hasPhotos, modalId, describe, successMsg,
}) {
  const id = $(idElId).value;
  if (!id || !confirm(`Delete ${describe(id)}? This can't be undone.`)) return;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, collectionName, id));
    if (hasPhotos) savedPhotoIds.forEach((photoId) => batch.delete(doc(db, 'photos', photoId)));
    await batch.commit();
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
  ['invProgram', 'program'], ['invTeam', 'team'], ['invName', 'name'], ['invGroup', 'group'], ['invRegion', 'region'],
  ['invYear', 'year'], ['invSize', 'size'], ['invType', 'type'],
  ['invColor', 'color'], ['invStatus', 'status'], ['invNam', 'nam'],
  ['invNotes', 'notes'],
];

const inventoryStatusFilterEl = $('inventoryStatusFilter');
const inventoryGroupByEl = $('inventoryGroupBy');
const inventorySortEl = $('inventorySort');
const inventoryContainerEl = $('inventoryContainer');

const AVAILABLE = 'Available to trade';
const isAvailable = (item) => statusBadgeClass(item.status) !== 'badge-not';

setUpToolbar('inventory', renderInventory);

const sheetOf = (item) => item.group || 'Other';
const sheetRank = (name) => (SHEET_ORDER.includes(name) ? SHEET_ORDER.indexOf(name) : SHEET_ORDER.length);
const orderSheets = (counts) => [...counts.keys()]
  .sort((a, b) => sheetRank(a) - sheetRank(b) || a.localeCompare(b));

const GROUPINGS = {
  region: { headingOf: regionHeading, order: orderRegions },
  type: { headingOf: apparelOf, order: orderApparel },
  sheet: { headingOf: sheetOf, order: orderSheets },
};

function populateInventoryFilterOptions() {
  fillCategoryFilters('inventory', inventoryItems);
  const statuses = countBy(inventoryItems, (item) => [item.status].filter(Boolean));
  const statusNames = [...statuses.keys()].sort();
  statuses.set(AVAILABLE, inventoryItems.filter(isAvailable).length);
  fillFilter(inventoryStatusFilterEl, 'All statuses', statuses, [AVAILABLE, ...statusNames]);

  const sheets = orderSheets(countBy(inventoryItems, (item) => [sheetOf(item)]));
  $('groupOptions').innerHTML = sheets.map((name) => `<option value="${escapeHtml(name)}">`).join('');
}

function inventoryCardHTML(item) {
  return `
    <div class="card" data-id="${item.id}">
      ${photoCellHTML(item)}
      <div class="card-body">
        <h3 class="card-title"><span>${escapeHtml(item.name)}</span><span class="team-num">${escapeHtml(teamLabel(item))}</span></h3>
        <div class="card-meta">${metaLine([item.year, item.size, item.type, item.color])}</div>
        <div class="badges">
          <span class="badge ${statusBadgeClass(item.status)}">${escapeHtml(item.status || 'Unknown')}</span>
          ${newBadgeHTML(item)}
        </div>
        ${item.notes ? `<div class="card-notes">${escapeHtml(item.notes)}</div>` : ''}
        <div class="card-footer admin-only flex">
          <button class="btn btn-secondary btn-small" data-edit-inventory="${item.id}">Edit / Photos${forScreenReaders(describeItem(item))}</button>
        </div>
      </div>
    </div>`;
}

function visibleInventory() {
  const status = inventoryStatusFilterEl.value;
  const matchesStatus = (item) => !status || (status === AVAILABLE ? isAvailable(item) : item.status === status);
  const filtered = inventoryItems.filter((item) => matchesStatus(item) && matchesFilters('inventory', item));
  return sortItems(filtered, inventorySortEl.value);
}

function renderInventory() {
  const items = visibleInventory();
  $('inventoryCount').textContent = countText('inventory', items.length);

  if (items.length === 0) {
    const message = loadMessage('inventory', 'the shirts') ?? (inventoryItems.length ? null : 'No shirts yet.');
    redraw(inventoryContainerEl, message ? messageHTML(message) : noMatchesHTML('No shirts match.'));
    return;
  }

  // Newest-first is one flat list; splitting it into groups would bury new shirts.
  if (inventorySortEl.value === 'newest') {
    redraw(inventoryContainerEl, `<div class="grid">${items.map(inventoryCardHTML).join('')}</div>`);
    return;
  }

  const { headingOf, order } = GROUPINGS[inventoryGroupByEl.value];
  const counts = countBy(items, (item) => [headingOf(item)]);
  redraw(inventoryContainerEl, order(counts).map((name) => `
    <h2 class="group-heading">${escapeHtml(name)} <span class="count-pill">${counts.get(name)}</span></h2>
    <div class="grid">${items.filter((item) => headingOf(item) === name).map(inventoryCardHTML).join('')}</div>
  `).join(''));
}

$('exportCsvBtn').addEventListener('click', () => {
  const rows = visibleInventory().map((item) => ({ ...item, program: programOf(item), region: regionsOf(item).join(' / ') }));
  // The byte-order mark makes Excel read the file as UTF-8.
  const url = URL.createObjectURL(new Blob(['\uFEFF', toCsv(rows)], { type: 'text/csv' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `shirt-inventory-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
});

inventoryContainerEl.addEventListener('click', (e) => {
  const editBtn = e.target.closest('[data-edit-inventory]');
  if (editBtn) openInventoryModal(editBtn.dataset.editInventory);
});

$('addInventoryBtn').addEventListener('click', () => openInventoryModal(null));

const resetInventoryAutofill = setUpTeamAutofill('inv');

function fillInventoryForm(item, defaults = {}) {
  $('inventoryForm').reset();
  $('inventoryId').value = item?.id ?? '';
  $('inventoryModalTitle').textContent = item ? 'Edit Shirt' : 'Add Shirt';
  $('inventoryDeleteBtn').style.display = item ? '' : 'none';
  $('inventoryAnotherBtn').hidden = !!item;
  setFormValues(INVENTORY_FIELDS, item, {
    group: "Kai's Inventory Sheet",
    status: 'Tradeable',
    program: item ? programOf(item) : 'FRC',
    ...defaults,
  });
  showPickedChips($('inventoryForm'));
  resetInventoryAutofill();
  startPhotoDraft(item);
}

function openInventoryModal(id) {
  const item = id ? inventoryItems.find((i) => i.id === id) : null;
  fillInventoryForm(item);
  openModal('inventoryModal', item ? undefined : $('invTeam'));
}

// Shirts often get added in batches, so carry over what's likely to be the same.
function startNextShirt({
  program, type, size, year, status, group,
}) {
  fillInventoryForm(null, { program, type, size, year, status, group });
  $('invTeam').focus();
  rememberFormState();
}

$('inventoryForm').addEventListener('submit', (e) => {
  e.preventDefault();
  saveRecord({
    collectionName: 'inventory',
    idElId: 'inventoryId',
    formId: 'inventoryForm',
    fields: INVENTORY_FIELDS,
    hasPhotos: true,
    modalId: 'inventoryModal',
    successMsg: 'Shirt saved!',
    addAnother: e.submitter === $('inventoryAnotherBtn') ? startNextShirt : null,
  });
});

$('inventoryDeleteBtn').addEventListener('click', () => deleteRecord({
  collectionName: 'inventory',
  idElId: 'inventoryId',
  hasPhotos: true,
  modalId: 'inventoryModal',
  describe: (id) => describeForDelete(inventoryItems.find((item) => item.id === id)),
  successMsg: 'Shirt deleted',
}));

subscribe('inventory', (items) => {
  inventoryItems = items;
  populateInventoryFilterOptions();
  renderInventory();
});

/* =====================================================================
   WISHLIST
   ===================================================================== */

const WISHLIST_FIELDS = [
  ['wishProgram', 'program'], ['wishTeam', 'team'], ['wishName', 'name'], ['wishYear', 'year'],
  ['wishSize', 'size'], ['wishType', 'type'], ['wishColor', 'color'],
  ['wishTrade', 'trade'], ['wishNotes', 'notes'], ['wishRegion', 'region'],
];

const wishlistGridEl = $('wishlistGrid');
const wishlistSortEl = $('wishlistSort');
setUpToolbar('wishlist', renderWishlist);

function wishlistCardHTML(item) {
  return `
    <div class="card" data-id="${item.id}">
      ${photoCellHTML(item)}
      <div class="card-body">
        <h3 class="card-title"><span>${escapeHtml(item.name)}</span><span class="team-num">${escapeHtml(teamLabel(item))}</span></h3>
        <div class="card-meta">${metaLine([item.year, item.size, item.type, item.color])}</div>
        <div class="badges">
          ${item.trade ? `<span class="badge badge-special">Want: ${escapeHtml(item.trade)}${/^\d+$/.test(item.trade) ? '/10' : ''}</span>` : ''}
          ${newBadgeHTML(item)}
        </div>
        ${item.notes ? `<div class="card-notes">${escapeHtml(item.notes)}</div>` : ''}
        <div class="card-footer">
          <button class="btn btn-secondary btn-small" data-copy-offer="${item.id}">Copy trade offer${forScreenReaders(`for ${describeItem(item)}`)}</button>
          <button class="btn btn-secondary btn-small admin-only inline" data-edit-wishlist="${item.id}">Edit / Photos${forScreenReaders(describeItem(item))}</button>
        </div>
      </div>
    </div>`;
}

function renderWishlist() {
  const filtered = wishlistItems.filter((item) => matchesFilters('wishlist', item));
  $('wishlistCount').textContent = countText('wishlist', filtered.length);
  if (filtered.length) {
    redraw(wishlistGridEl, sortItems(filtered, wishlistSortEl.value).map(wishlistCardHTML).join(''));
    return;
  }
  const message = loadMessage('wishlist', 'the wishlist') ?? (wishlistItems.length ? null : 'Nothing on the wishlist yet.');
  redraw(wishlistGridEl, message ? messageHTML(message) : noMatchesHTML('Nothing on the wishlist matches.'));
}

async function copyText(text, successMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg);
  } catch (err) {
    showToast(`Couldn't copy: ${err.message}`, true);
  }
}

$('copyContactBtn').addEventListener('click', () => copyText('bigbossg13', 'Discord name copied'));

wishlistGridEl.addEventListener('click', (e) => {
  const editBtn = e.target.closest('[data-edit-wishlist]');
  if (editBtn) openWishlistModal(editBtn.dataset.editWishlist);

  const copyBtn = e.target.closest('[data-copy-offer]');
  if (copyBtn) {
    const item = wishlistItems.find((i) => i.id === copyBtn.dataset.copyOffer);
    const offer = offerText({ ...item, program: programOf(item) }, location.origin + location.pathname);
    copyText(offer, 'Trade offer copied. Paste it anywhere!');
  }
});

$('addWishlistBtn').addEventListener('click', () => openWishlistModal(null));

const resetWishlistAutofill = setUpTeamAutofill('wish');

function openWishlistModal(id) {
  const item = id ? wishlistItems.find((i) => i.id === id) : null;
  $('wishlistForm').reset();
  $('wishlistId').value = id || '';
  $('wishlistModalTitle').textContent = id ? 'Edit Wishlist Item' : 'Add Wishlist Item';
  $('wishlistDeleteBtn').style.display = id ? '' : 'none';
  setFormValues(WISHLIST_FIELDS, item, { program: item ? programOf(item) : 'FRC' });
  showPickedChips($('wishlistForm'));
  resetWishlistAutofill();
  startPhotoDraft(item);
  openModal('wishlistModal', item ? undefined : $('wishTeam'));
}

$('wishlistForm').addEventListener('submit', (e) => {
  e.preventDefault();
  saveRecord({
    collectionName: 'wishlist',
    idElId: 'wishlistId',
    formId: 'wishlistForm',
    fields: WISHLIST_FIELDS,
    hasPhotos: true,
    modalId: 'wishlistModal',
    successMsg: 'Wishlist item saved!',
  });
});

$('wishlistDeleteBtn').addEventListener('click', () => deleteRecord({
  collectionName: 'wishlist',
  idElId: 'wishlistId',
  hasPhotos: true,
  modalId: 'wishlistModal',
  describe: (id) => `${describeForDelete(wishlistItems.find((item) => item.id === id))} from the wishlist`,
  successMsg: 'Wishlist item deleted',
}));

subscribe('wishlist', (items) => {
  wishlistItems = items;
  fillCategoryFilters('wishlist', items);
  renderWishlist();
});

/* =====================================================================
   TRADES (pending trades and trade history share one collection)
   ===================================================================== */

const TRADE_FIELDS = [
  ['tradeTeam', 'team'], ['tradeWho', 'who'], ['tradeFor', 'tradingFor'],
  ['tradeAway', 'trading'], ['tradeTicket', 'ticket'], ['tradeNotes', 'notes'],
  ['tradeConfirmed', 'confirmed'],
];

const tradesBodyEl = $('tradesBody');
const historyBodyEl = $('historyBody');

function tradeRowHTML(item) {
  return `
    <tr>
      <td data-label="Team #">${escapeHtml(item.team)}</td>
      <td data-label="Who">${escapeHtml(item.who)}</td>
      <td data-label="Trading for">${escapeHtml(item.tradingFor)}</td>
      <td data-label="Trading away">${escapeHtml(item.trading)}</td>
      <td data-label="Ticket #">${escapeHtml(item.ticket)}</td>
      <td data-label="Confirmed?">${item.confirmed ? 'Yes' : 'Not yet'}</td>
      <td data-label="Notes">${escapeHtml(item.notes)}</td>
      <td class="admin-only">
        <button class="btn btn-primary btn-small" data-complete-trade="${item.id}">Mark as traded${forScreenReaders(`with ${item.who}`)}</button>
        <button class="btn btn-secondary btn-small" data-edit-trade="${item.id}">Edit${forScreenReaders(`trade with ${item.who}`)}</button>
      </td>
    </tr>`;
}

function historyRowHTML(item) {
  return `
    <tr>
      <td data-label="Finished">${item.completedAt ? item.completedAt.toDate().toLocaleDateString() : ''}</td>
      <td data-label="Team #">${escapeHtml(item.team)}</td>
      <td data-label="Who">${escapeHtml(item.who)}</td>
      <td data-label="Got">${escapeHtml(item.tradingFor)}</td>
      <td data-label="Gave">${escapeHtml(item.trading)}</td>
      <td data-label="Notes">${escapeHtml(item.notes)}</td>
      <td class="admin-only"><button class="btn btn-secondary btn-small" data-reopen-trade="${item.id}">Move back to pending${forScreenReaders(`(trade with ${item.who})`)}</button></td>
    </tr>`;
}

function renderTrades() {
  const pending = sortItems(tradeItems.filter((t) => !t.done).map((t) => ({ ...t, name: t.who })), 'team');
  const history = tradeItems.filter((t) => t.done)
    .sort((a, b) => (b.completedAt?.toMillis() ?? 0) - (a.completedAt?.toMillis() ?? 0));
  const message = loadMessage('trades', 'the trades');
  redraw(tradesBodyEl, pending.map(tradeRowHTML).join('')
    || `<tr><td colspan="8" class="empty-state">${message ?? 'No pending trades right now.'}</td></tr>`);
  redraw(historyBodyEl, history.map(historyRowHTML).join('')
    || `<tr><td colspan="7" class="empty-state">${message ?? 'No finished trades yet.'}</td></tr>`);
}

async function setTradeDone(id, done) {
  try {
    await updateDoc(doc(db, 'trades', id), { done, completedAt: done ? serverTimestamp() : null });
    showToast(done ? 'Moved to trade history' : 'Moved back to pending');
  } catch (err) {
    showToast(`Update failed: ${err.message}`, true);
  }
}

$('tab-trades').addEventListener('click', (e) => {
  const { editTrade, completeTrade, reopenTrade } = e.target.dataset;
  if (editTrade) openTradeModal(editTrade);
  if (completeTrade) setTradeDone(completeTrade, true);
  if (reopenTrade) setTradeDone(reopenTrade, false);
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

$('tradeForm').addEventListener('submit', (e) => {
  e.preventDefault();
  saveRecord({
    collectionName: 'trades',
    idElId: 'tradeId',
    formId: 'tradeForm',
    fields: TRADE_FIELDS,
    modalId: 'tradeModal',
    successMsg: 'Trade saved!',
  });
});

$('tradeDeleteBtn').addEventListener('click', () => deleteRecord({
  collectionName: 'trades',
  idElId: 'tradeId',
  modalId: 'tradeModal',
  describe: (id) => `the trade with ${tradeItems.find((item) => item.id === id).who}`,
  successMsg: 'Trade deleted',
}));

subscribe('trades', (items) => {
  tradeItems = items;
  renderTrades();
});

[renderInventory, renderWishlist, renderTrades].forEach((render) => render());
