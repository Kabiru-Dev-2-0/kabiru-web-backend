(function () {
  var codeLines = [];
  var selectedLine = -1;
  var submitted = false;
  var activeConfig = window.__KABIRU_INITIAL_CONFIG__ || {};
  var maxScore = 100;
  var startedAtMs = Date.now();
  var runtime = window.KabiruRuntime;

  var langBadgeEl = document.getElementById('lang-badge');
  var codeEditorEl = document.getElementById('code-editor');
  var fixPanelEl = document.getElementById('fix-panel');
  var fixLabelEl = document.getElementById('fix-label');
  var fixInputEl = document.getElementById('fix-input');
  var feedbackEl = document.getElementById('feedback-text');
  var checkBtn = document.getElementById('check-btn');
  var scoreEl = document.getElementById('score-display');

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
        if (runtime) runtime.notifyCanSubmit(true);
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
    if (runtime) runtime.notifyCanSubmit(false);
    renderCode(Number(content.bugLine ?? 1));
  }

  async function handleSubmit() {
    if (selectedLine < 1 || submitted) return;
    submitted = true;
    checkBtn.disabled = true;
    fixInputEl.disabled = true;
    if (runtime) runtime.notifyCanSubmit(false);

    var content = activeConfig.content || activeConfig;
    var bugLine = Number(content.bugLine ?? 1);
    var expectedFix = String(content.fixedLine || '');
    var userFix = fixInputEl.value;

    var lineMatched = selectedLine === bugLine;
    var fixMatched =
      lineMatched && normalizeCodeLine(userFix) === normalizeCodeLine(expectedFix);

    var earnedRaw = (lineMatched ? 1 : 0) + (fixMatched ? 1 : 0);
    var rawMax = 2;

    if (runtime) runtime.playSfx(activeConfig, earnedRaw === rawMax ? 'correctSfx' : 'wrongSfx');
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
  }

  checkBtn.addEventListener('click', handleSubmit);
  if (runtime) {
    runtime.bindLifecycle({ onRender: initGame, onSubmit: handleSubmit });
  } else {
    initGame(activeConfig, maxScore);
  }
})();
