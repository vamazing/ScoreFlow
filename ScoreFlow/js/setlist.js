/* Setlists and recently-played history, persisted in localStorage.
 *
 * A setlist item keeps enough information to reopen a score later: the IMSLP
 * file id, the display metadata, and the storage key used for annotations.
 */

const SETLISTS_KEY = 'scoreflow.setlists';
const RECENT_KEY = 'scoreflow.recent';
const MAX_RECENT = 8;

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function getSetlists() {
  const lists = read(SETLISTS_KEY, []);
  return Array.isArray(lists) ? lists : [];
}

export function saveSetlists(lists) {
  write(SETLISTS_KEY, lists);
}

export function createSetlist(name, items = []) {
  const lists = getSetlists();
  const setlist = {
    id: `sl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name,
    items,
  };
  lists.push(setlist);
  saveSetlists(lists);
  return setlist;
}

export function deleteSetlist(id) {
  saveSetlists(getSetlists().filter((list) => list.id !== id));
}

export function addToSetlist(id, item) {
  const lists = getSetlists();
  const list = lists.find((entry) => entry.id === id);
  if (!list) return false;
  if (!list.items.some((existing) => existing.key === item.key)) {
    list.items.push(item);
    saveSetlists(lists);
  }
  return true;
}

export function removeFromSetlist(id, itemKey) {
  const lists = getSetlists();
  const list = lists.find((entry) => entry.id === id);
  if (!list) return;
  list.items = list.items.filter((item) => item.key !== itemKey);
  saveSetlists(lists);
}

/** Every setlist that already holds this score. */
export function setlistsContaining(itemKey) {
  return getSetlists().filter((list) => list.items.some((item) => item.key === itemKey));
}

export function getRecent() {
  const items = read(RECENT_KEY, []);
  return Array.isArray(items) ? items : [];
}

export function pushRecent(item) {
  const items = getRecent().filter((entry) => entry.key !== item.key);
  items.unshift({ ...item, at: Date.now() });
  write(RECENT_KEY, items.slice(0, MAX_RECENT));
}

export function clearRecent() {
  write(RECENT_KEY, []);
}
