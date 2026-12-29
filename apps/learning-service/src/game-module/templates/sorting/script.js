(function () {
  var currentItems = [];
  var correctItems = [];
  var activeConfig = window.__KABIRU_INITIAL_CONFIG__ || {};
  var maxScore = 100;
  var startedAtMs = Date.now();
  var draggedIndex = -1;
  var submitted = false;
  var runtime = window.KabiruRuntime;

  var instructionEl = document.getElementById('instruction-text');
  var listEl = document.getElementById('sortable-list');
  var feedbackEl = document.getElementById('feedback-text');
  var checkBtn = document.getElementById('check-btn');
  var scoreEl = document.getElementById('score-display');

  function reorderItems(fromIdx, toIdx) {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;
    var moved = currentItems.splice(fromIdx, 1)[0];
    currentItems.splice(toIdx, 0, moved);
    renderList();
  }

  function renderList() {
    listEl.textContent = '';
    currentItems.forEach(function (itemText, idx) {
      var li = document.createElement('li');
      li.className = 'sortable-item';
      li.draggable = !submitted;

      if (submitted) {
        li.classList.add(itemText === correctItems[idx] ? 'is-correct' : 'is-wrong');
      }

      li.addEventListener('dragstart', function (e) {
        if (submitted) return;
        draggedIndex = idx;
        li.classList.add('dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', String(idx));
        }
      });
      li.addEventListener('dragend', function () {
        draggedIndex = -1;
        li.classList.remove('dragging');
        listEl.querySelectorAll('.drag-over').forEach(function (el) {
          el.classList.remove('drag-over');
        });
      });
      li.addEventListener('dragover', function (e) {
        if (submitted) return;
        e.preventDefault();
        li.classList.add('drag-over');
      });
      li.addEventListener('dragleave', function () {
        li.classList.remove('drag-over');
      });
      li.addEventListener('drop', function (e) {
        if (submitted) return;
        e.preventDefault();
        li.classList.remove('drag-over');
        if (draggedIndex >= 0 && draggedIndex !== idx) {
          reorderItems(draggedIndex, idx);
        }
      });

      var left = document.createElement('div');
      left.className = 'item-left';

      var grip = document.createElement('span');
      grip.className = 'drag-grip';
      grip.textContent = '⋮⋮';

      var num = document.createElement('span');
      num.className = 'order-num';
      num.textContent = String(idx + 1);

      var label = document.createElement('span');
      label.className = 'item-text';
      label.textContent = String(itemText);

      left.appendChild(grip);
      left.appendChild(num);
      left.appendChild(label);

      var controls = document.createElement('div');
      controls.className = 'move-controls';

      var upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'move-btn';
      upBtn.textContent = '↑';
      upBtn.setAttribute('aria-label', 'Naikkan urutan');
      upBtn.disabled = submitted || idx === 0;
      upBtn.addEventListener('click', function () {
        if (submitted || idx <= 0) return;
        reorderItems(idx, idx - 1);
      });

      var downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'move-btn';
      downBtn.textContent = '↓';
      downBtn.setAttribute('aria-label', 'Turunkan urutan');
      downBtn.disabled = submitted || idx === currentItems.length - 1;
      downBtn.addEventListener('click', function () {
        if (submitted || idx >= currentItems.length - 1) return;
        reorderItems(idx, idx + 1);
      });

      controls.appendChild(upBtn);
      controls.appendChild(downBtn);
      li.appendChild(left);
      li.appendChild(controls);
      listEl.appendChild(li);
    });
  }

  function initGame(config, limitScore) {
    activeConfig = config || activeConfig;
    maxScore = typeof limitScore === 'number' ? limitScore : 100;
    submitted = false;
    startedAtMs = Date.now();

    var content = activeConfig.content || activeConfig;
    instructionEl.textContent = String(content.instruction || 'Urutkan langkah-langkah berikut dengan benar:');
    correctItems = Array.isArray(content.items) ? content.items.map(String) : [];
    currentItems = correctItems.slice().reverse();
    feedbackEl.hidden = true;
    feedbackEl.className = 'feedback';
    checkBtn.disabled = false;
    scoreEl.textContent = 'Skor: 0';
    if (runtime) runtime.notifyCanSubmit(correctItems.length > 0);
    renderList();
  }

  async function handleSubmit() {
    if (submitted) return;
    submitted = true;
    checkBtn.disabled = true;
    if (runtime) runtime.notifyCanSubmit(false);

    var matched = 0;
    for (var i = 0; i < correctItems.length; i++) {
      if (currentItems[i] === correctItems[i]) matched++;
    }
    var rawMax = Math.max(1, correctItems.length);
    var isAllCorrect = matched === correctItems.length;
    if (runtime) runtime.playSfx(activeConfig, isAllCorrect ? 'correctSfx' : 'wrongSfx');
    renderList();

    var durationSeconds = Math.max(1, Math.round((Date.now() - startedAtMs) / 1000));

    if (window.Kabiru && typeof window.Kabiru.complete === 'function') {
      var res = await window.Kabiru.complete({
        rawScore: matched,
        rawMax: rawMax,
        unit: 'positions',
        answers: { orderedItems: currentItems },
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
      'feedback ' + (isAllCorrect ? 'is-success' : matched > 0 ? 'is-partial' : 'is-error');
    feedbackEl.textContent = isAllCorrect
      ? 'Sempurna! Semua ' + String(correctItems.length) + ' langkah sudah berada di urutan yang tepat.'
      : String(matched) + ' dari ' + String(correctItems.length) + ' langkah berada di posisi yang benar.';
  }

  checkBtn.addEventListener('click', handleSubmit);
  if (runtime) {
    runtime.bindLifecycle({ onRender: initGame, onSubmit: handleSubmit });
  } else {
    initGame(activeConfig, maxScore);
  }
})();
