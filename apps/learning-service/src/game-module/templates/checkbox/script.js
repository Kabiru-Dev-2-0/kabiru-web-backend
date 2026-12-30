(function () {
  var selectedSet = {};
  var submitted = false;
  var activeConfig = window.__KABIRU_INITIAL_CONFIG__ || {};
  var maxScore = 100;
  var startedAtMs = Date.now();
  var runtime = window.KabiruRuntime;

  var questionEl = document.getElementById('question-text');
  var countEl = document.getElementById('selection-count');
  var optionsEl = document.getElementById('options-list');
  var feedbackEl = document.getElementById('feedback-text');
  var submitBtn = document.getElementById('submit-btn');
  var scoreEl = document.getElementById('score-display');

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
    if (runtime) runtime.notifyCanSubmit(!submitBtn.disabled);
  }

  function renderGame(config, limitScore) {
    activeConfig = config || activeConfig;
    maxScore = typeof limitScore === 'number' ? limitScore : 100;
    selectedSet = {};
    submitted = false;
    startedAtMs = Date.now();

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

  async function handleSubmit() {
    var chosen = getSelectedIndices();
    if (chosen.length === 0 || submitted) return;
    submitted = true;
    submitBtn.disabled = true;
    if (runtime) runtime.notifyCanSubmit(false);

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
    if (runtime) runtime.playSfx(activeConfig, isPerfect ? 'correctSfx' : 'wrongSfx');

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
  }

  submitBtn.addEventListener('click', handleSubmit);
  if (runtime) {
    runtime.bindLifecycle({ onRender: renderGame, onSubmit: handleSubmit });
  } else {
    renderGame(activeConfig, maxScore);
  }
})();
