(function () {
  var expectedBlanks = [];
  var inputs = [];
  var caseSensitive = false;
  var submitted = false;
  var activeConfig = window.__KABIRU_INITIAL_CONFIG__ || {};
  var maxScore = 100;
  var startedAtMs = Date.now();
  var runtime = window.KabiruRuntime;

  var caseHintEl = document.getElementById('case-hint');
  var promptAreaEl = document.getElementById('prompt-area');
  var feedbackEl = document.getElementById('feedback-text');
  var checkBtn = document.getElementById('check-btn');
  var scoreEl = document.getElementById('score-display');

  function updateSubmitState() {
    if (submitted || inputs.length === 0) {
      checkBtn.disabled = true;
      if (runtime) runtime.notifyCanSubmit(false);
      return;
    }
    var allFilled = inputs.every(function (inp) {
      return inp.value.trim().length > 0;
    });
    checkBtn.disabled = !allFilled;
    if (runtime) runtime.notifyCanSubmit(allFilled);
  }

  function initGame(config, limitScore) {
    activeConfig = config || activeConfig;
    maxScore = typeof limitScore === 'number' ? limitScore : 100;
    submitted = false;
    inputs = [];
    startedAtMs = Date.now();

    var content = activeConfig.content || activeConfig;
    var promptText = String(content.prompt || 'Isi bagian rumpang: ___');
    expectedBlanks = Array.isArray(content.blanks) ? content.blanks.map(String) : [];
    caseSensitive = Boolean(content.caseSensitive);

    caseHintEl.textContent = caseSensitive
      ? 'Perhatikan huruf besar dan huruf kecil (case-sensitive).'
      : 'Tidak peka huruf besar/kecil.';

    promptAreaEl.textContent = '';
    promptAreaEl.className = 'prompt-box' + (promptText.indexOf('\n') >= 0 ? ' is-code' : '');

    var parts = promptText.split('___');
    var blankCount = Math.max(
      parts.length - 1,
      expectedBlanks.length > 0 && parts.length === 1 ? expectedBlanks.length : 0,
    );

    parts.forEach(function (segment, idx) {
      if (segment.length > 0) {
        promptAreaEl.appendChild(document.createTextNode(segment));
      }
      if (idx < parts.length - 1) {
        var inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'blank-input';
        inp.placeholder = 'isian ' + String(idx + 1);
        inp.spellcheck = false;
        inp.autocomplete = 'off';
        inp.addEventListener('input', updateSubmitState);
        inputs.push(inp);
        promptAreaEl.appendChild(inp);
      }
    });

    if (parts.length === 1 && blankCount > 0) {
      for (var i = 0; i < blankCount; i++) {
        promptAreaEl.appendChild(document.createTextNode(' '));
        var extraInp = document.createElement('input');
        extraInp.type = 'text';
        extraInp.className = 'blank-input';
        extraInp.placeholder = 'jawaban ' + String(i + 1);
        extraInp.spellcheck = false;
        extraInp.autocomplete = 'off';
        extraInp.addEventListener('input', updateSubmitState);
        inputs.push(extraInp);
        promptAreaEl.appendChild(extraInp);
      }
    }

    feedbackEl.hidden = true;
    feedbackEl.className = 'feedback';
    scoreEl.textContent = 'Skor: 0';
    updateSubmitState();
  }

  async function handleSubmit() {
    if (submitted) return;
    submitted = true;
    checkBtn.disabled = true;
    if (runtime) runtime.notifyCanSubmit(false);

    var matched = 0;
    var userAnswers = [];

    inputs.forEach(function (inp, idx) {
      inp.disabled = true;
      var rawVal = inp.value.trim();
      userAnswers.push(rawVal);
      var expVal = String(expectedBlanks[idx] ?? '').trim();
      var ok = caseSensitive
        ? rawVal === expVal
        : rawVal.toLowerCase() === expVal.toLowerCase();
      if (ok) {
        matched++;
        inp.classList.add('is-correct');
      } else {
        inp.classList.add('is-wrong');
      }
    });

    var rawMax = Math.max(1, expectedBlanks.length || inputs.length);
    var allCorrect = matched === rawMax;
    if (runtime) runtime.playSfx(activeConfig, allCorrect ? 'correctSfx' : 'wrongSfx');

    var durationSeconds = Math.max(1, Math.round((Date.now() - startedAtMs) / 1000));
    if (window.Kabiru && typeof window.Kabiru.complete === 'function') {
      var res = await window.Kabiru.complete({
        rawScore: matched,
        rawMax: rawMax,
        unit: 'blanks',
        answers: { blanks: userAnswers },
        durationSeconds: durationSeconds,
      });
      var finalScore =
        res && typeof res.finalScore === 'number' ? res.finalScore : Math.round((matched / rawMax) * maxScore);
      scoreEl.textContent = 'Skor: ' + String(finalScore);
    } else {
      scoreEl.textContent = 'Skor: ' + String(Math.round((matched / rawMax) * maxScore));
    }

    feedbackEl.hidden = false;
    feedbackEl.className =
      'feedback ' + (allCorrect ? 'is-success' : matched > 0 ? 'is-partial' : 'is-error');
    feedbackEl.textContent = allCorrect
      ? 'Sempurna! Semua isian rumpang sudah tepat.'
      : String(matched) + ' dari ' + String(rawMax) + ' isian benar. Kunci jawaban: ' + expectedBlanks.join(', ');
  }

  checkBtn.addEventListener('click', handleSubmit);
  if (runtime) {
    runtime.bindLifecycle({ onRender: initGame, onSubmit: handleSubmit });
  } else {
    initGame(activeConfig, maxScore);
  }
})();
