(function () {
  'use strict';

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register(document.currentScript.dataset.sw);
  }

  // An installed app is resumed, not reloaded: refresh the home page so the new edition shows.
  var hiddenAt = 0;
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      hiddenAt = Date.now();
    } else if (hiddenAt && Date.now() - hiddenAt > 600000 && navigator.onLine &&
               document.querySelector('.lang-section')) {
      location.reload();
    }
  });
})();
