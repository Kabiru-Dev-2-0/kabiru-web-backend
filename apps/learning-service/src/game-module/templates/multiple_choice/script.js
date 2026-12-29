(function () {
  var selectedIndex = -1;
  var submitted = false;
  var activeConfig = window.__KABIRU_INITIAL_CONFIG__ || {};
  var maxScore = 100;
  var startedAtMs = Date.now();
  var runtime = window.KabiruRuntime;

  var questionEl = document.getElementById('question-text');
  var optionsEl = document.getElementById('options-list');
  var feedbackEl = document.getElementById('feedback-text');
  var submitBtn = document.getElementById('submit-btn');
  var scoreEl = document.getElementById('score-display');

  function renderGame(config, limitScore) {
    activeConfig = config || activeConfig;
    maxScore = typeof limitScore === 'number' ? limitScore : 100;
    selectedIndex = -1;
    submitted = false;
    startedAtMs = Date.now();

    var content = activeConfig.content || activeConfig;
    questionEl.textContent = String(content.question || 'Pilih jawaban yang paling tepat:');
    optionsEl.textContent = '';
    feedbackEl.hidden = true;
    feedbackEl.className = 'feedback';
    submitBtn.disabled = true;
    submitBtn.textContent = 'Kirim Jawaban';
    scoreEl.textContent = 'Skor: 0';
    if (runtime) runtime.notifyCanSubmit(false);

    var options = Array.isArray(content.options) ? content.options : [];
    options.forEach(function (optText, idx) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'option-btn';
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', 'false');

      var letter = document.createElement('span');
      letter.className = 'option-letter';
      letter.textContent = String.fromCharCode(65 + idx);

      var text = document.createElement('span');
      text.textContent = String(optText);

      btn.appendChild(letter);
      btn.appendChild(text);

      btn.addEventListener('click', function () {
        if (submitted) return;
        selectedIndex = idx;
        optionsEl.querySelectorAll('.option-btn').forEach(function (b, bIdx) {
          var isSel = bIdx === idx;
          b.classList.toggle('selected', isSel);
          b.setAttribute('aria-checked', isSel ? 'true' : 'false');
        });
        submitBtn.disabled = false;
        if (runtime) runtime.notifyCanSubmit(true);
      });
      optionsEl.appendChild(btn);
    });
  }

  async function handleSubmit() {
    if (selectedIndex < 0 || submitted) return;
    submitted = true;
    submitBtn.disabled = true;
    if (runtime) runtime.notifyCanSubmit(false);

    var content = activeConfig.content || activeConfig;
    var correctIndex = Number(content.answerIndex ?? 0);
    var isCorrect = selectedIndex === correctIndex;
    if (runtime) runtime.playSfx(activeConfig, isCorrect ? 'correctSfx' : 'wrongSfx');

    optionsEl.querySelectorAll('.option-btn').forEach(function (b, idx) {
      b.disabled = true;
      b.classList.remove('selected');
      if (idx === correctIndex) {
        b.classList.add('correct');
      } else if (idx === selectedIndex && !isCorrect) {
        b.classList.add('wrong');
      }
    });

    var durationSeconds = Math.max(1, Math.round((Date.now() - startedAtMs) / 1000));
    var earnedRaw = isCorrect ? 1 : 0;

    if (window.Kabiru && typeof window.Kabiru.complete === 'function') {
      var res = await window.Kabiru.complete({
        rawScore: earnedRaw,
        rawMax: 1,
        unit: 'correct',
        answers: { selectedIndex: selectedIndex },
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
      : 'Belum tepat. ' + String(content.explanation || 'Cermati kembali pilihan yang ditandai hijau.');
  }

  submitBtn.addEventListener('click', handleSubmit);
  if (runtime) {
    runtime.bindLifecycle({ onRender: renderGame, onSubmit: handleSubmit });
  } else {
    renderGame(activeConfig, maxScore);
  }
})();
