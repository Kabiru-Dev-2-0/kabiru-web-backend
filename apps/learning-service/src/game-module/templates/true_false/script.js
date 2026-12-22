(function () {
  var selectedValue = null;
  var submitted = false;
  var activeConfig = window.__KABIRU_INITIAL_CONFIG__ || {};
  var maxScore = 100;
  var startedAtMs = Date.now();
  var bgmEl = null;

  var statementEl = document.getElementById('statement-text');
  var btnTrue = document.getElementById('btn-true');
  var btnFalse = document.getElementById('btn-false');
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

  function selectOption(val) {
    if (submitted) return;
    selectedValue = val;
    btnTrue.classList.toggle('selected', val === true);
    btnFalse.classList.toggle('selected', val === false);
    btnTrue.setAttribute('aria-checked', val === true ? 'true' : 'false');
    btnFalse.setAttribute('aria-checked', val === false ? 'true' : 'false');
    submitBtn.disabled = false;
  }

  btnTrue.addEventListener('click', function () {
    selectOption(true);
  });
  btnFalse.addEventListener('click', function () {
    selectOption(false);
  });

  function renderGame(config, limitScore) {
    activeConfig = config || activeConfig;
    maxScore = typeof limitScore === 'number' ? limitScore : 100;
    selectedValue = null;
    submitted = false;
    startedAtMs = Date.now();
    applyThemeAndAssets(activeConfig);

    var content = activeConfig.content || activeConfig;
    statementEl.textContent = String(
      content.statement || content.question || 'Pernyataan ini benar secara logika.',
    );

    [btnTrue, btnFalse].forEach(function (b) {
      b.disabled = false;
      b.classList.remove('selected', 'correct', 'wrong');
      b.setAttribute('aria-checked', 'false');
    });

    feedbackEl.hidden = true;
    feedbackEl.className = 'feedback';
    submitBtn.disabled = true;
    scoreEl.textContent = 'Skor: 0';
  }

  submitBtn.addEventListener('click', async function () {
    if (selectedValue === null || submitted) return;
    submitted = true;
    submitBtn.disabled = true;
    btnTrue.disabled = true;
    btnFalse.disabled = true;

    var content = activeConfig.content || activeConfig;
    var expected = Boolean(content.correctAnswer ?? true);
    var isCorrect = selectedValue === expected;
    playSfx(isCorrect ? 'correctSfx' : 'wrongSfx');

    btnTrue.classList.remove('selected');
    btnFalse.classList.remove('selected');
    (expected ? btnTrue : btnFalse).classList.add('correct');
    if (!isCorrect) {
      (selectedValue ? btnTrue : btnFalse).classList.add('wrong');
    }

    var durationSeconds = Math.max(1, Math.round((Date.now() - startedAtMs) / 1000));
    var earnedRaw = isCorrect ? 1 : 0;

    if (window.Kabiru && typeof window.Kabiru.complete === 'function') {
      var res = await window.Kabiru.complete({
        rawScore: earnedRaw,
        rawMax: 1,
        unit: 'correct',
        answers: { answer: selectedValue },
        durationSeconds: durationSeconds,
      });
      var finalScore = res && typeof res.finalScore === 'number' ? res.finalScore : earnedRaw * maxScore;
      scoreEl.textContent = 'Skor: ' + String(finalScore);
    } else {
      scoreEl.textContent = 'Skor: ' + String(earnedRaw * maxScore);
    }

    feedbackEl.hidden = false;
    feedbackEl.className = 'feedback ' + (isCorrect ? 'is-success' : 'is-error');
    feedbackEl.textContent = isCorrect
      ? 'Benar! ' + String(content.explanation || 'Jawaban kamu tepat.')
      : 'Belum tepat. Jawaban yang benar adalah ' +
        (expected ? 'Benar' : 'Salah') +
        '. ' +
        String(content.explanation || '');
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
