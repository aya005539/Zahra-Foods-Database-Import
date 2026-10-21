const event = 'quality-incidents-changed';
export function notifyQualityIncidentsChanged() {
  window.dispatchEvent(new Event(event));
  try { localStorage.setItem(event, `${Date.now()}-${Math.random()}`); } catch { /* Same-tab refresh still works. */ }
}
export function subscribeQualityIncidentsChanged(refresh: () => void) {
  const storage = (e: StorageEvent) => { if (e.key === event) refresh(); };
  window.addEventListener(event, refresh);
  window.addEventListener('storage', storage);
  return () => {
    window.removeEventListener(event, refresh);
    window.removeEventListener('storage', storage);
  };
}
