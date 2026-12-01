const KEY = 'observations'; // Keep the existing v5 journal key and string entries.
export function readObservations(storage) {
  const raw = storage.getItem(KEY);
  if (raw === null) return [];
  const entries = JSON.parse(raw);
  if (!Array.isArray(entries) || !entries.every(entry => typeof entry === 'string')) throw new Error('Stored journal format is unreadable');
  return entries;
}
export function saveObservation(storage, text, now = new Date()) {
  const note = text.trim();
  if (!note) return false;
  const entries = readObservations(storage);
  const date = new Intl.DateTimeFormat('en-US', { timeZone:'America/Mazatlan', year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit' }).format(now);
  storage.setItem(KEY, JSON.stringify([date + ' · ' + note, ...entries]));
  return true;
}
export function setupJournal() {
  const $ = id => document.getElementById(id);
  const status = message => { $('journalStatus').textContent = message; };
  function render() {
    try { const entries = readObservations(localStorage);
      $('journal').replaceChildren(...entries.map(entry => { const p = document.createElement('p'); p.className = 'journal-entry'; p.textContent = entry; return p; }));
      if (!entries.length) { const p = document.createElement('p'); p.className = 'muted'; p.textContent = 'Your observations will appear here.'; $('journal').append(p); }
    } catch { status('Journal could not be read. Existing stored data has not been changed. Export a copy before troubleshooting.'); }
  }
  $('save').addEventListener('click', () => {
    try { if (!saveObservation(localStorage, $('note').value)) { status('Write an observation first.'); return; }
      $('note').value = ''; render(); status('Observation saved on this device.');
    } catch { status('Could not save. Your text is still here; existing journal data has not been replaced. Storage may be blocked, full or unreadable.'); }
  });
  $('exportJournal').addEventListener('click', () => {
    try { const raw = localStorage.getItem(KEY) || '[]';
      const url = URL.createObjectURL(new Blob([raw], { type:'application/json' }));
      const link = document.createElement('a'); link.href = url; link.download = 'cerritos-observations.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); status('Journal export prepared. Save the downloaded file.');
    } catch { status('Export unavailable: this browser is blocking storage access.'); }
  });
  window.addEventListener('storage', event => { if (event.key === KEY) render(); });
  window.addEventListener('beforeunload', event => { if ($('note').value.trim()) { event.preventDefault(); event.returnValue = ''; } });
  render();
}
