const event = 'finished-lots-changed';
export function notifyFinishedLotsChanged() {
  window.dispatchEvent(new Event(event));
  // Also refresh already-open tracing in other tabs.
  try { localStorage.setItem(event, `${Date.now()}-${Math.random()}`); } catch { /* Local refresh still works when storage is disabled. */ }
}
export function subscribeFinishedLotsChanged(refresh: () => void) {
  const storage = (e: StorageEvent) => { if (e.key === event) refresh(); };
  window.addEventListener(event, refresh);
  window.addEventListener('storage', storage);
  return () => {
    window.removeEventListener(event, refresh);
    window.removeEventListener('storage', storage);
  };
}
