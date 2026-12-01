/** Optional elements: installButton, updateButton, installHelp, offlineStatus. */
export function setupPWA({ onStatus = () => {} } = {}) {
  const install = document.getElementById('installButton');
  const update = document.getElementById('updateButton');
  const help = document.getElementById('installHelp');
  const connection = document.getElementById('offlineStatus');
  const installed = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  let installPrompt = null;
  let registration;
  let updateRequested = false;
  let reloading = false;
  const report = message => onStatus(message);

  if (install) install.hidden = true;
  if (update) update.hidden = true;
  if (help) help.textContent = installed()
    ? 'Installed on this device. Forecasts need a connection to refresh; saved forecasts always show their age.'
    : 'On iPhone or iPad: open in Safari, choose Share, then Add to Home Screen. On supported desktop or Android browsers, use Install app in the browser menu. Installation availability depends on your browser.';

  function networkStatus() {
    if (connection) connection.textContent = navigator.onLine
      ? 'Device online · provider availability is shown with each forecast.'
      : 'Device offline · showing saved data where available.';
  }
  networkStatus();
  window.addEventListener('online', networkStatus);
  window.addEventListener('offline', networkStatus);

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event;
    if (install && !installed()) install.hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    if (install) install.hidden = true;
    if (help) help.textContent = 'App installed. Open it from your home screen or app launcher.';
    report('Cerritos Surf Watch installed.');
  });
  if (install) install.addEventListener('click', async () => {
    if (!installPrompt) return;
    install.disabled = true;
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      report(choice.outcome === 'accepted' ? 'Installation requested.' : 'Installation dismissed. You can use your browser menu later.');
    } catch {
      report('Use your browser menu to install the app.');
    } finally {
      installPrompt = null;
      install.disabled = false;
      install.hidden = true;
    }
  });

  function showUpdate() {
    if (registration?.waiting && navigator.serviceWorker.controller && update) {
      update.hidden = false;
      update.disabled = false;
      update.textContent = 'Update app';
      report('An app update is ready. Save any observation before updating.');
    }
  }
  if (update) update.addEventListener('click', () => {
    if (!registration?.waiting) return;
    updateRequested = true;
    update.disabled = true;
    update.textContent = 'Updating…';
    registration.waiting.postMessage({ type: 'SKIP_WAITING' });
  });

  async function checkForUpdates() {
    if (!registration || !navigator.onLine) return;
    try { await registration.update(); showUpdate(); }
    catch { /* Update failure does not disable the forecast or journal. */ }
  }
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (updateRequested && !reloading) {
        reloading = true;
        window.location.reload();
      }
    });
    navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' }).then(result => {
      registration = result;
      showUpdate();
      registration.addEventListener('updatefound', () => {
        const worker = registration.installing;
        worker?.addEventListener('statechange', () => {
          if (worker.state === 'installed') showUpdate();
          if (worker.state === 'redundant') report('App update could not be saved. Your current app remains available.');
        });
      });
      void checkForUpdates();
    }).catch(() => report('Offline app storage is unavailable in this browser. Online forecasts and the journal can still work.'));
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) void checkForUpdates();
    });
  } else {
    report('Offline installation requires HTTPS and a supported browser.');
  }
  return { checkForUpdates };
}
