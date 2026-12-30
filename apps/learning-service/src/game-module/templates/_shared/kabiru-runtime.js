/* Kabiru Game Runtime v1.2.0 — Single Source of Truth (SSOT)
 * Disediakan otomatis oleh learning-service untuk seluruh modul Template & Custom.
 * Menyediakan helper tema, aset BGM/SFX, status submit, dan lifecycle hook SDK v1.2.
 */
(function () {
  if (window.KabiruRuntime) return;

  var bgmEl = null;

  function applyThemeAndAssets(cfg) {
    var safeCfg = cfg && typeof cfg === 'object' ? cfg : {};
    var theme = safeCfg.theme || {};
    var assets = safeCfg.assets || {};
    var root = document.documentElement.style;

    if (theme.primaryColor) root.setProperty('--kabiru-primary', theme.primaryColor);
    if (theme.backgroundColor) root.setProperty('--kabiru-bg', theme.backgroundColor);
    if (theme.surfaceColor) root.setProperty('--kabiru-surface', theme.surfaceColor);
    if (theme.textColor) root.setProperty('--kabiru-text', theme.textColor);
    if (theme.accentColor) root.setProperty('--kabiru-accent', theme.accentColor);

    var bgUrl = assets.backgroundImage && assets.backgroundImage.url ? assets.backgroundImage.url : null;
    root.setProperty('--kabiru-bg-image', bgUrl ? 'url("' + encodeURI(bgUrl) + '")' : 'none');

    var bgmUrl = assets.bgmAudio && assets.bgmAudio.url ? assets.bgmAudio.url : null;
    if (bgmUrl) {
      if (!bgmEl || bgmEl.src !== bgmUrl) {
        if (bgmEl) bgmEl.pause();
        bgmEl = new Audio(bgmUrl);
        bgmEl.loop = true;
        var vol = safeCfg.gameplay && typeof safeCfg.gameplay.bgmVolume === 'number'
          ? safeCfg.gameplay.bgmVolume
          : 0.5;
        bgmEl.volume = Math.max(0, Math.min(1, vol));
        bgmEl.play().catch(function () {});
      }
    } else if (bgmEl) {
      bgmEl.pause();
      bgmEl = null;
    }
  }

  function playSfx(cfg, slot) {
    var assets = (cfg && cfg.assets) || {};
    var url = assets[slot] && assets[slot].url ? assets[slot].url : null;
    if (url) new Audio(url).play().catch(function () {});
  }

  function notifyCanSubmit(canSubmit) {
    if (window.Kabiru && typeof window.Kabiru.setCanSubmit === 'function') {
      window.Kabiru.setCanSubmit(Boolean(canSubmit));
    }
  }

  function bindLifecycle(options) {
    var opts = options || {};
    var onRender = typeof opts.onRender === 'function' ? opts.onRender : function () {};
    var onSubmit = typeof opts.onSubmit === 'function' ? opts.onSubmit : null;
    var fallbackConfig = opts.fallbackConfig || window.__KABIRU_INITIAL_CONFIG__ || {};
    var fallbackMaxScore = typeof opts.fallbackMaxScore === 'number' ? opts.fallbackMaxScore : 100;

    function handleRender(config, maxScore) {
      applyThemeAndAssets(config);
      onRender(config, maxScore);
    }

    if (window.Kabiru && typeof window.Kabiru.onInit === 'function') {
      window.Kabiru.onInit(function (payload) {
        handleRender(payload && payload.config ? payload.config : fallbackConfig, payload ? payload.maxScore : fallbackMaxScore);
      });
      if (typeof window.Kabiru.onConfigUpdate === 'function') {
        window.Kabiru.onConfigUpdate(function (payload) {
          handleRender(payload && payload.config ? payload.config : fallbackConfig, payload ? payload.maxScore : fallbackMaxScore);
        });
      }
      if (onSubmit && typeof window.Kabiru.onSubmitRequest === 'function') {
        window.Kabiru.onSubmitRequest(onSubmit);
      }
    } else {
      handleRender(fallbackConfig, fallbackMaxScore);
    }
  }

  window.KabiruRuntime = {
    version: '1.2.0',
    applyThemeAndAssets: applyThemeAndAssets,
    playSfx: playSfx,
    notifyCanSubmit: notifyCanSubmit,
    bindLifecycle: bindLifecycle,
  };
})();
