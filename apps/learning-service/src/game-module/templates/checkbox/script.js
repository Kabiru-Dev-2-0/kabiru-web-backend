(function () {
  var selectedSet = {};
  var submitted = false;
  var activeConfig = window.__KABIRU_INITIAL_CONFIG__ || {};
  var maxScore = 100;
  var startedAtMs = Date.now();
  var bgmEl = null;

  var questionEl = document.getElementById('question-text');
  var countEl = document.getElementById('selection-count');
  var optionsEl = document.getElementById('options-list');
  var feedbackEl = document.getElementById('feedback-text');
  var submitBtn = document.getElementById('submit-btn');
  var scoreEl = document.getElementById('score-display');

  function applyThemeAndAssets(cfg) {
    var theme = (cfg && cfg.theme) || {};
    var assets = (cfg && cfg.assets) || {};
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
        bgmEl.volume = Number((cfg.gameplay && cfg.gameplay.bgmVolume) ?? 0.5);
        bgmEl.play().catch(function () {});
      }
    } else if (bgmEl) {
      bgmEl.pause();
      bgmEl = null;
    }
  }

  function playSfx(slot) {
    var assets = (activeConfig && activeConfig.assets) || {};
    var url = assets[slot] && assets[slot].url ? assets[slot].url : null;
    if (url) new Audio(url).play().catch(function () {});
  }

  function getSelectedIndices() {
    return Object.keys(selectedSet)
      .filter(function (k) {
        return selectedSet[k];
      })
      .map(Number)
      .sort(function (a, b) {
        return a - b;
      });
  }

  function updateCountUI() {
    var count = getSelectedIndices().length;
    countEl.textContent = 'Pilih semua jawaban yang benar (dipilih: ' + String(count) + ').';
    submitBtn.disabled = submitted || count === 0;
  }

  function renderGame(config, limitScore) {
    activeConfig = config || activeConfig;
    maxScore = typeof limitScore === 'number' ? limitScore : 100;
    selectedSet = {};
    submitted = false;
    startedAtMs = Date.now();
    applyThemeAndAssets(activeConfig);

    var content = activeConfig.content || activeConfig;
    questionEl.textContent = String(content.question || 'Pilih semua jawaban yang tepat:');
    optionsEl.textContent = '';
    feedbackEl.hidden = true;
    feedbackEl.className = 'feedback';
    scoreEl.textContent = 'Skor: 0';

    var options = Array.isArray(content.options) ? content.options : [];
    options.forEach(function (optText, idx) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'option-btn';
      btn.setAttribute('role', 'checkbox');
      btn.setAttribute('aria-checked', 'false');

      var box = document.createElement('span');
      box.className = 'check-box';
      box.textContent = '';

      var label = document.createElement('span');
      label.textContent = String(optText);

      btn.appendChild(box);
      btn.appendChild(label);

      btn.addEventListener('click', function () {
        if (submitted) return;
        selectedSet[idx] = !selectedSet[idx];
        var checked = Boolean(selectedSet[idx]);
        btn.classList.toggle('selected', checked);
        btn.setAttribute('aria-checked', checked ? 'true' : 'false');
        box.textContent = checked ? '✓' : '';
        updateCountUI();
      });

      optionsEl.appendChild(btn);
    });

    updateCountUI();
  }

  submitBtn.addEventListener('click', async function () {
    var chosen = getSelectedIndices();
    if (chosen.length === 0 || submitted) return;
    submitted = true;
    submitBtn.disabled = true;

    var content = activeConfig.content || activeConfig;
    var correctList = Array.isArray(content.correctIndices) ? content.correctIndices.map(Number) : [];
    var correctMap = {};
    correctList.forEach(function (i) {
      correctMap[i] = true;
    });

    var hits = 0;
    var wrongPicks = 0;
    chosen.forEach(function (idx) {
      if (correctMap[idx]) hits++;
      else wrongPicks++;
    });

    var rawMax = Math.max(1, correctList.length);
    var earnedRaw = Math.max(0, hits - wrongPicks);
    var isPerfect = hits === correctList.length && wrongPicks === 0;
    playSfx(isPerfect ? 'correctSfx' : 'wrongSfx');

    optionsEl.querySelectorAll('.option-btn').forEach(function (btn, idx) {
      btn.disabled = true;
      btn.classList.remove('selected');
      var isPicked = Boolean(selectedSet[idx]);
      var isRight = Boolean(correctMap[idx]);
      var box = btn.querySelector('.check-box');

      if (isPicked && isRight) {
        btn.classList.add('correct');
        if (box) box.textContent = '✓';
      } else if (isPicked && !isRight) {
        btn.classList.add('wrong');
        if (box) box.textContent = '✕';
      } else if (!isPicked && isRight) {
        btn.classList.add('missed');
        if (box) box.textContent = '!';
      }
    });

    var durationSeconds = Math.max(1, Math.round((Date.now() - startedAtMs) / 1000));
    if (window.Kabiru && typeof window.Kabiru.complete === 'function') {
      var res = await window.Kabiru.complete({
        rawScore: earnedRaw,
        rawMax: rawMax,
        unit: 'correct',
        answers: { selectedIndices: chosen },
        durationSeconds: durationSeconds,
      });
      var finalScore =
        res && typeof res.finalScore === 'number' ? res.finalScore : Math.round((earnedRaw / rawMax) * maxScore);
      scoreEl.textContent = 'Skor: ' + String(finalScore);
    } else {
      scoreEl.textContent = 'Skor: ' + String(Math.round((earnedRaw / rawMax) * maxScore));
    }

    feedbackEl.hidden = false;
    feedbackEl.className =
      'feedback ' + (isPerfect ? 'is-success' : earnedRaw > 0 ? 'is-partial' : 'is-error');
    feedbackEl.textContent = isPerfect
      ? 'Sempurna! Semua pilihan yang tepat berhasil kamu pilih.'
      : 'Tepat: ' +
        String(hits) +
        '/' +
        String(correctList.length) +
        (wrongPicks > 0 ? ' (' + String(wrongPicks) + ' pilihan keliru).' : '.');
  });

  if (window.Kabiru && typeof window.Kabiru.onInit === 'function') {
    window.Kabiru.onInit(function (payload) {
      renderGame(payload.config, payload.maxScore);
    });
    if (typeof window.Kabiru.onConfigUpdate === 'function') {
      window.Kabiru.onConfigUpdate(function (payload) {
        renderGame(payload.config, payload.maxScore);
      });
    }
  } else {
    renderGame(activeConfig, maxScore);
  }
})();
