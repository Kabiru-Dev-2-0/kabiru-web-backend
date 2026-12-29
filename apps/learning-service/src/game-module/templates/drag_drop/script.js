(function () {
  var pairs = [];
  var bankItems = [];
  var placements = {};
  var selectedItem = null;
  var draggedItem = null;
  var submitted = false;
  var activeConfig = window.__KABIRU_INITIAL_CONFIG__ || {};
  var maxScore = 100;
  var startedAtMs = Date.now();
  var runtime = window.KabiruRuntime;

  var instructionEl = document.getElementById('instruction-text');
  var bankEl = document.getElementById('item-bank');
  var targetsEl = document.getElementById('targets-grid');
  var feedbackEl = document.getElementById('feedback-text');
  var checkBtn = document.getElementById('check-btn');
  var scoreEl = document.getElementById('score-display');

  function assignItemToTarget(item, targetIdx) {
    if (submitted || !item) return;
    Object.keys(placements).forEach(function (key) {
      if (placements[key] === item) delete placements[key];
    });
    placements[targetIdx] = item;
    selectedItem = null;
    renderBoard();
  }

  function removeItemFromTarget(targetIdx) {
    if (submitted) return;
    delete placements[targetIdx];
    renderBoard();
  }

  function renderBoard() {
    var placedSet = {};
    Object.keys(placements).forEach(function (k) {
      placedSet[placements[k]] = true;
    });

    bankEl.textContent = '';
    var remaining = bankItems.filter(function (it) {
      return !placedSet[it];
    });

    if (remaining.length === 0) {
      var emptyMsg = document.createElement('span');
      emptyMsg.className = 'bank-empty';
      emptyMsg.textContent = 'Semua item sudah ditempatkan. Klik item di kotak untuk mengembalikannya.';
      bankEl.appendChild(emptyMsg);
    } else {
      remaining.forEach(function (item) {
        var chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'chip' + (selectedItem === item ? ' selected' : '');
        chip.draggable = !submitted;
        chip.disabled = submitted;
        chip.textContent = item;

        chip.addEventListener('click', function () {
          if (submitted) return;
          selectedItem = selectedItem === item ? null : item;
          renderBoard();
        });
        chip.addEventListener('dragstart', function (e) {
          if (submitted) return;
          draggedItem = item;
          if (e.dataTransfer) {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', item);
          }
        });
        chip.addEventListener('dragend', function () {
          draggedItem = null;
        });

        bankEl.appendChild(chip);
      });
    }

    targetsEl.textContent = '';
    pairs.forEach(function (pair, idx) {
      var row = document.createElement('div');
      row.className = 'target-row';
      var placed = placements[idx] || null;

      if (submitted) {
        row.classList.add(placed === pair.item ? 'is-correct' : 'is-wrong');
      }

      row.addEventListener('dragover', function (e) {
        if (submitted) return;
        e.preventDefault();
        row.classList.add('drag-over');
      });
      row.addEventListener('dragleave', function () {
        row.classList.remove('drag-over');
      });
      row.addEventListener('drop', function (e) {
        if (submitted) return;
        e.preventDefault();
        row.classList.remove('drag-over');
        var item = draggedItem || (e.dataTransfer ? e.dataTransfer.getData('text/plain') : null);
        if (item) assignItemToTarget(item, idx);
      });

      var title = document.createElement('div');
      title.className = 'target-title';
      title.textContent = String(pair.target);

      var slot = document.createElement('div');
      slot.className = 'drop-slot' + (placed ? ' has-item' : '');
      slot.setAttribute('role', 'button');
      slot.tabIndex = 0;

      if (placed) {
        var pill = document.createElement('span');
        pill.className = 'placed-pill';
        pill.textContent = placed;
        slot.appendChild(pill);
      } else {
        var placeholder = document.createElement('span');
        placeholder.className = 'slot-placeholder';
        placeholder.textContent = selectedItem ? 'Klik untuk taruh "' + selectedItem + '"' : 'Lepas item di sini';
        slot.appendChild(placeholder);
      }

      slot.addEventListener('click', function () {
        if (submitted) return;
        if (selectedItem) {
          assignItemToTarget(selectedItem, idx);
        } else if (placed) {
          removeItemFromTarget(idx);
        }
      });

      row.appendChild(title);
      row.appendChild(slot);
      targetsEl.appendChild(row);
    });

    var filledCount = Object.keys(placements).length;
    checkBtn.disabled = submitted || pairs.length === 0 || filledCount < pairs.length;
    if (runtime) runtime.notifyCanSubmit(!checkBtn.disabled);
  }

  function initGame(config, limitScore) {
    activeConfig = config || activeConfig;
    maxScore = typeof limitScore === 'number' ? limitScore : 100;
    placements = {};
    selectedItem = null;
    draggedItem = null;
    submitted = false;
    startedAtMs = Date.now();

    var content = activeConfig.content || activeConfig;
    instructionEl.textContent = String(content.instruction || 'Pasangkan setiap item dengan kategori yang sesuai:');
    var rawPairs = Array.isArray(content.pairs) ? content.pairs : [];
    pairs = rawPairs
      .filter(function (p) {
        return p && typeof p.item === 'string' && typeof p.target === 'string';
      })
      .map(function (p) {
        return { item: String(p.item), target: String(p.target) };
      });
    bankItems = pairs.map(function (p) {
      return p.item;
    }).reverse();

    feedbackEl.hidden = true;
    feedbackEl.className = 'feedback';
    scoreEl.textContent = 'Skor: 0';
    renderBoard();
  }

  async function handleSubmit() {
    if (submitted) return;
    submitted = true;
    checkBtn.disabled = true;
    if (runtime) runtime.notifyCanSubmit(false);

    var correctCount = 0;
    pairs.forEach(function (pair, idx) {
      if (placements[idx] === pair.item) correctCount++;
    });

    var rawMax = Math.max(1, pairs.length);
    var allCorrect = correctCount === pairs.length;
    if (runtime) runtime.playSfx(activeConfig, allCorrect ? 'correctSfx' : 'wrongSfx');
    renderBoard();

    var durationSeconds = Math.max(1, Math.round((Date.now() - startedAtMs) / 1000));
    if (window.Kabiru && typeof window.Kabiru.complete === 'function') {
      var res = await window.Kabiru.complete({
        rawScore: correctCount,
        rawMax: rawMax,
        unit: 'pairs',
        answers: { placements: placements },
        durationSeconds: durationSeconds,
      });
      var finalScore =
        res && typeof res.finalScore === 'number' ? res.finalScore : Math.round((correctCount / rawMax) * maxScore);
      scoreEl.textContent = 'Skor: ' + String(finalScore);
    } else {
      scoreEl.textContent = 'Skor: ' + String(Math.round((correctCount / rawMax) * maxScore));
    }

    feedbackEl.hidden = false;
    feedbackEl.className =
      'feedback ' + (allCorrect ? 'is-success' : correctCount > 0 ? 'is-partial' : 'is-error');
    feedbackEl.textContent = allCorrect
      ? 'Sempurna! Semua ' + String(pairs.length) + ' pasangan cocok dengan tepat.'
      : String(correctCount) + ' dari ' + String(pairs.length) + ' pasangan sudah tepat.';
  }

  checkBtn.addEventListener('click', handleSubmit);
  if (runtime) {
    runtime.bindLifecycle({ onRender: initGame, onSubmit: handleSubmit });
  } else {
    initGame(activeConfig, maxScore);
  }
})();
