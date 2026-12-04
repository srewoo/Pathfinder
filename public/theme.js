// Applies the theme saved in the Pathfinder side panel to this page.
// Runs as a separate file because extension pages cannot use inline scripts.
// With no saved theme, or outside the extension, the page follows the system
// colour scheme (see pages.css).
(function () {
  var KEY = 'pathfinder_settings';
  var root = document.documentElement;

  function apply(theme) {
    if (theme === 'light' || theme === 'dark') {
      root.setAttribute('data-theme', theme);
    }
  }

  if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return;

  chrome.storage.local.get(KEY, function (result) {
    var settings = result && result[KEY];
    if (settings) apply(settings.theme);
  });

  chrome.storage.onChanged.addListener(function (changes, area) {
    if (area !== 'local' || !changes[KEY] || !changes[KEY].newValue) return;
    apply(changes[KEY].newValue.theme);
  });
})();
