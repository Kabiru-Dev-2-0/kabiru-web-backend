(function () {
  var codeLines = [];
  var selectedLine = -1;
  var submitted = false;
  var activeConfig = window.__KABIRU_INITIAL_CONFIG__ || {};
  var maxScore = 100;
  var startedAtMs = Date.now();
  var bgmEl = null;

  var langBadgeEl = document.getElementById('lang-badge');
  var codeEditorEl = document.getElementById('code-editor');
  var fixPanelEl = document.getElementById('fix-panel');
  var fixLabelEl = document.getElementById('fix-label');
  var fixInputEl = document.getElementById('fix-input');
  var feedbackEl = document.getElementById('feedback-text');
  var checkBtn = document.getElementById('check-btn');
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

  function normalizeCodeLine(str) {
    return String(str || '').trim().replace(/\s+/g, ' ');
  }

  function renderCode(bugLine) {
    codeEditorEl.textContent = '';
    codeLines.forEach(function (lineText, idx) {
      var lineNo = idx + 1;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'code-line';
      btn.disabled = submitted;

      if (!submitted && selectedLine === lineNo) {
        btn.classList.add('selected');
      }
      if (submitted) {
        if (lineNo === bugLine) {
          btn.classList.add('is-correct');
        } else if (lineNo === selectedLine && selectedLine !== bugLine) {
          btn.classList.add('is-wrong');
        }
      }

      var num = document.createElement('span');
      num.className = 'line-num';
      num.textContent = String(lineNo);

      var code = document.createElement('span');
      code.className = 'line-code';
      code.textContent = lineText || ' ';

      btn.appendChild(num);
      btn.appendChild(code);

      btn.addEventListener('click', function () {
        if (submitted) return;
        selectedLine = lineNo;
        fixPanelEl.hidden = false;
        fixLabelEl.textContent = 'Perbaiki Baris ke-' + String(lineNo) + ':';
        fixInputEl.value = lineText;
        fixInputEl.disabled = false;
        checkBtn.disabled = false;
        renderCode(bugLine);
        fixInputEl.focus();
      });

      codeEditorEl.appendChild(btn);
    });
  }

  function initGame(config, limitScore) {
    activeConfig = config || activeConfig;
    maxScore = typeof limitScore === 'number' ? limitScore : 100;
    selectedLine = -1;
    submitted = false;
    startedAtMs = Date.now();
    applyThemeAndAssets(activeConfig);

    var content = activeConfig.content || activeConfig;
    langBadgeEl.textContent = String(content.language || 'python').toUpperCase();
    var rawCode = String(content.buggyCode || '');
    codeLines = rawCode.split('\n');

    fixPanelEl.hidden = true;
    fixInputEl.value = '';
    fixInputEl.disabled = false;
    feedbackEl.hidden = true;
    feedbackEl.className = 'feedback';
    checkBtn.disabled = true;
    scoreEl.textContent = 'Skor: 0';
    renderCode(Number(content.bugLine ?? 1));
  }

  checkBtn.addEventListener('click', async function () {
    if (selectedLine < 1 || submitted) return;
    submitted = true;
    checkBtn.disabled = true;
    fixInputEl.disabled = true;

    var content = activeConfig.content || activeConfig;
    var bugLine = Number(content.bugLine ?? 1);
    var expectedFix = String(content.fixedLine || '');
    var userFix = fixInputEl.value;

    var lineMatched = selectedLine === bugLine;
    var fixMatched =
      lineMatched && normalizeCodeLine(userFix) === normalizeCodeLine(expectedFix);

    var earnedRaw = (lineMatched ? 1 : 0) + (fixMatched ? 1 : 0);
    var rawMax = 2;

    playSfx(earnedRaw === rawMax ? 'correctSfx' : 'wrongSfx');
    renderCode(bugLine);

    var durationSeconds = Math.max(1, Math.round((Date.now() - startedAtMs) / 1000));
    if (window.Kabiru && typeof window.Kabiru.complete === 'function') {
      var res = await window.Kabiru.complete({
        rawScore: earnedRaw,
        rawMax: rawMax,
        unit: 'steps',
        answers: { selectedLine: selectedLine, submittedFix: userFix },
        durationSeconds: durationSeconds,
      });
      var finalScore =
        res && typeof res.finalScore === 'number' ? res.finalScore : Math.round((earnedRaw / rawMax) * maxScore);
      scoreEl.textContent = 'Skor: ' + String(finalScore);
    } else {
      scoreEl.textContent = 'Skor: ' + String(Math.round((earnedRaw / rawMax) * maxScore));
    }

    feedbackEl.hidden = false;
    if (earnedRaw === 2) {
      feedbackEl.className = 'feedback is-success';
      feedbackEl.textContent = 'Tepat sekali! Bug pada baris ' + String(bugLine) + ' berhasil ditemukan dan diperbaiki.';
    } else if (earnedRaw === 1) {
      feedbackEl.className = 'feedback is-partial';
      feedbackEl.textContent =
        'Baris bug (baris ' +
        String(bugLine) +
        ') sudah benar, namun perbaikannya belum sesuai. Kunci: ' +
        expectedFix.trim();
    } else {
      feedbackEl.className = 'feedback is-error';
      feedbackEl.textContent =
        'Bug sebenarnya berada di baris ' + String(bugLine) + '. Perbaikan yang diharapkan: ' + expectedFix.trim();
    }
  });

  if (window.Kabiru && typeof window.Kabiru.onInit === 'function') {
    window.Kabiru.onInit(function (payload) {
      initGame(payload.config, payload.maxScore);
    });
    if (typeof window.Kabiru.onConfigUpdate === 'function') {
      window.Kabiru.onConfigUpdate(function (payload) {
        initGame(payload.config, payload.maxScore);
      });
    }
  } else {
    initGame(activeConfig, maxScore);
  }
})();
