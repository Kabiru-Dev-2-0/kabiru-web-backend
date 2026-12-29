(function () {
  var selectedValue = null;
  var submitted = false;
  var activeConfig = window.__KABIRU_INITIAL_CONFIG__ || {};
  var maxScore = 100;
  var startedAtMs = Date.now();
  var runtime = window.KabiruRuntime;

  var statementEl = document.getElementById('statement-text');
  var btnTrue = document.getElementById('btn-true');
  var btnFalse = document.getElementById('btn-false');
  var feedbackEl = document.getElementById('feedback-text');
  var submitBtn = document.getElementById('submit-btn');
  var scoreEl = document.getElementById('score-display');

  function selectOption(val) {
    if (submitted) return;
    selectedValue = val;
    btnTrue.classList.toggle('selected', val === true);
    btnFalse.classList.toggle('selected', val === false);
    btnTrue.setAttribute('aria-checked', val === true ? 'true' : 'false');
    btnFalse.setAttribute('aria-checked', val === false ? 'true' : 'false');
    submitBtn.disabled = false;
    if (runtime) runtime.notifyCanSubmit(true);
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
    if (runtime) runtime.notifyCanSubmit(false);
  }

  async function handleSubmit() {
    if (selectedValue === null || submitted) return;
    submitted = true;
    submitBtn.disabled = true;
    if (runtime) runtime.notifyCanSubmit(false);
    btnTrue.disabled = true;
    btnFalse.disabled = true;

    var content = activeConfig.content || activeConfig;
    var expected = Boolean(content.correctAnswer ?? true);
    var isCorrect = selectedValue === expected;
    if (runtime) runtime.playSfx(activeConfig, isCorrect ? 'correctSfx' : 'wrongSfx');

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
  }

  submitBtn.addEventListener('click', handleSubmit);
  if (runtime) {
    runtime.bindLifecycle({ onRender: renderGame, onSubmit: handleSubmit });
  } else {
    renderGame(activeConfig, maxScore);
  }
})();
