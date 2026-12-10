if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/service-worker.js')
    .catch(error => {
      console.error('Offline support could not be activated:', error);
      window.qdOfflineUnavailable = true;
      window.dispatchEvent(new CustomEvent('qd-offline-status', {
        detail: { status: 'unavailable' }
      }));
    });
} else {
  window.qdOfflineUnavailable = true;
}
