/* MTG Draft Timer — configuration + timer engine.
   No build step, no dependencies: plain ES2020 served straight off Firebase Hosting. */
(function () {
  'use strict';

  // --------------------------------------------------------------- config

  // Default pick times from the draft sheet, read as m:ss (1.55 -> 1:55 -> 115s).
  var DEFAULT_PICKS = [115, 110, 105, 100, 95, 90, 85, 80, 50, 45, 40, 30, 20, 10, 5];

  var DEFAULT_COLORS = {
    pick: '#1f6feb',
    warn: '#d9822b',
    pass: '#8250df',
    review: '#1a7f52',
    final: '#b3245c',
    done: '#30363d'
  };

  var DEFAULT_REVIEW = 40;

  var DEFAULTS = {
    boosters: 3,
    pickTimes: DEFAULT_PICKS.slice(),
    passSeconds: 5,
    // One pick-lock time per booster — they don't have to be equal.
    reviewTimes: [DEFAULT_REVIEW, DEFAULT_REVIEW, DEFAULT_REVIEW],
    finalSeconds: 60,
    sound: true,
    voice: false,
    countIn: 3,
    volume: 70,
    pulse: true,
    colors: Object.assign({}, DEFAULT_COLORS)
  };

  var STORAGE_KEY = 'mtg-timer.config.v1';

  function loadConfig() {
    var cfg = Object.assign({}, DEFAULTS, { colors: Object.assign({}, DEFAULT_COLORS) });
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var saved = JSON.parse(raw);
        Object.keys(DEFAULTS).forEach(function (k) {
          if (saved[k] !== undefined && k !== 'colors') cfg[k] = saved[k];
        });
        if (saved.colors) Object.assign(cfg.colors, saved.colors);
      }
    } catch (e) {
      /* corrupted or unavailable storage: fall back to defaults */
    }
    if (!Array.isArray(cfg.pickTimes) || !cfg.pickTimes.length) {
      cfg.pickTimes = DEFAULT_PICKS.slice();
    }
    cfg.pickTimes = cfg.pickTimes.map(function (n) { return clamp(Math.round(n), 1, 3600); });
    cfg.boosters = clamp(Math.round(cfg.boosters), 1, 10);

    // Migrate configs saved when the pick lock was a single value for every booster.
    if (!Array.isArray(cfg.reviewTimes)) {
      var legacy = saved && typeof saved.reviewSeconds === 'number' ? saved.reviewSeconds : DEFAULT_REVIEW;
      cfg.reviewTimes = [];
      for (var i = 0; i < cfg.boosters; i++) cfg.reviewTimes.push(legacy);
    }
    syncReviewTimes(cfg);
    return cfg;
  }

  /** Keeps one pick-lock entry per booster, preserving what the user already set. */
  function syncReviewTimes(cfg) {
    var out = [];
    for (var i = 0; i < cfg.boosters; i++) {
      var v = cfg.reviewTimes[i];
      out.push(clamp(Math.round(typeof v === 'number' ? v : DEFAULT_REVIEW), 0, 3600));
    }
    cfg.reviewTimes = out;
    return out;
  }

  function saveConfig() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } catch (e) {
      /* private mode: config just won't persist */
    }
  }

  var config = loadConfig();

  // ---------------------------------------------------------------- utils

  function $(id) { return document.getElementById(id); }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }

  /** Accepts "1:55", "1.55" (m.ss from the draft sheet) or plain seconds. */
  function parseTime(input, fallback) {
    var s = String(input == null ? '' : input).trim();
    if (!s) return fallback;
    var m = s.match(/^(\d+)\s*[:.]\s*(\d{1,2})$/);
    if (m) return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
    var n = parseInt(s.replace(/[^\d]/g, ''), 10);
    return isNaN(n) ? fallback : n;
  }

  function fmt(seconds) {
    var s = Math.max(0, Math.ceil(seconds));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  function fmtLong(seconds) {
    var s = Math.round(seconds);
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var out = [];
    if (h) out.push(h + 'h');
    out.push(m + 'm');
    if (!h) out.push((s % 60) + 's');
    return out.join(' ');
  }

  // ---------------------------------------------------------------- audio

  var Audio = (function () {
    var ctx = null;

    function ac() {
      if (!ctx) {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        ctx = new AC();
      }
      if (ctx.state === 'suspended') ctx.resume();
      return ctx;
    }

    function gain() { return (config.volume / 100) * 0.5; }

    function tone(freq, delay, duration, type, peakScale) {
      var c = ac();
      if (!c) return;
      var t0 = c.currentTime + delay;
      var osc = c.createOscillator();
      var g = c.createGain();
      var peak = gain() * (peakScale || 1);
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
      osc.connect(g);
      g.connect(c.destination);
      osc.start(t0);
      osc.stop(t0 + duration + 0.05);
    }

    function say(text) {
      if (!config.voice || !window.speechSynthesis) return;
      try {
        var u = new SpeechSynthesisUtterance(text);
        u.volume = clamp(config.volume / 100, 0, 1);
        u.rate = 1.1;
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(u);
      } catch (e) { /* speech unsupported */ }
    }

    var cues = {
      // 3, 2, 1 — short dry blips
      tick: function () { tone(880, 0, 0.1, 'triangle'); },
      // 0 — "draft": pick your card and pass the booster
      draft: function () {
        tone(1320, 0, 0.16, 'square', 0.8);
        tone(1320, 0.19, 0.16, 'square', 0.8);
        tone(880, 0.38, 0.5, 'square', 0.9);
        say('Draft');
      },
      // booster passed — start looking at the new cards
      go: function () {
        tone(660, 0, 0.14, 'sine');
        tone(990, 0.13, 0.3, 'sine');
        say('Go');
      },
      // deck review window opens
      review: function () {
        tone(523, 0, 0.22, 'sine');
        tone(659, 0.2, 0.22, 'sine');
        tone(784, 0.4, 0.45, 'sine');
      },
      // whole draft finished
      done: function () {
        tone(784, 0, 0.2, 'sine');
        tone(659, 0.2, 0.2, 'sine');
        tone(523, 0.4, 0.8, 'sine');
        say('Draft complete');
      }
    };

    return {
      play: function (name) {
        if (!config.sound) return;
        var cue = cues[name];
        if (cue) cue();
      },
      unlock: function () { ac(); }
    };
  })();

  // ------------------------------------------------------------- schedule

  var PHASES = {
    pick:   { label: 'Pick a card',      color: 'pick',   end: 'draft' },
    pass:   { label: 'Pass the booster', color: 'pass',   end: 'go' },
    review: { label: 'Pick lock',        color: 'review', end: 'go' },
    final:  { label: 'Final review',     color: 'final',  end: 'done' }
  };

  function buildSchedule(cfg) {
    var segs = [];
    var picks = cfg.pickTimes.length;
    for (var b = 1; b <= cfg.boosters; b++) {
      for (var p = 0; p < picks; p++) {
        segs.push({ type: 'pick', duration: cfg.pickTimes[p], booster: b, pick: p + 1 });
        if (cfg.passSeconds > 0) {
          segs.push({ type: 'pass', duration: cfg.passSeconds, booster: b, pick: p + 1 });
        }
      }
      var lock = cfg.reviewTimes[b - 1] || 0;
      if (lock > 0) {
        segs.push({ type: 'review', duration: lock, booster: b, pick: picks });
      }
    }
    if (cfg.finalSeconds > 0) {
      segs.push({ type: 'final', duration: cfg.finalSeconds, booster: cfg.boosters, pick: picks });
    }
    // The last segment's end cue always announces the end of the draft.
    if (segs.length) segs[segs.length - 1].endCue = 'done';
    return segs;
  }

  function totalSeconds(cfg) {
    return buildSchedule(cfg).reduce(function (sum, s) { return sum + s.duration; }, 0);
  }

  // --------------------------------------------------------------- setup UI

  var el = {
    boosters: $('cfg-boosters'),
    pass: $('cfg-pass'),
    reviews: $('reviews'),
    final: $('cfg-final'),
    sound: $('cfg-sound'),
    voice: $('cfg-voice'),
    countIn: $('cfg-countin'),
    volume: $('cfg-volume'),
    volumeOut: $('cfg-volume-out'),
    pulse: $('cfg-pulse'),
    picks: $('picks'),
    summary: $('summary')
  };

  var colorInputs = {
    pick: $('cfg-color-pick'),
    warn: $('cfg-color-warn'),
    pass: $('cfg-color-pass'),
    review: $('cfg-color-review'),
    final: $('cfg-color-final'),
    done: $('cfg-color-done')
  };

  function renderPicks() {
    el.picks.innerHTML = '';
    config.pickTimes.forEach(function (secs, i) {
      var wrap = document.createElement('div');
      wrap.className = 'pick';

      var label = document.createElement('label');
      label.textContent = 'Pick ' + (i + 1);
      label.htmlFor = 'pick-' + i;

      var input = document.createElement('input');
      input.type = 'text';
      input.id = 'pick-' + i;
      input.inputMode = 'numeric';
      input.value = fmt(secs);
      input.addEventListener('change', function () {
        config.pickTimes[i] = clamp(parseTime(input.value, secs), 1, 3600);
        input.value = fmt(config.pickTimes[i]);
        commit();
      });

      wrap.appendChild(label);
      wrap.appendChild(input);
      el.picks.appendChild(wrap);
    });
  }

  function renderReviews() {
    syncReviewTimes(config);
    el.reviews.innerHTML = '';
    config.reviewTimes.forEach(function (secs, i) {
      var wrap = document.createElement('div');
      wrap.className = 'pick';

      var label = document.createElement('label');
      label.textContent = 'After booster ' + (i + 1);
      label.htmlFor = 'review-' + i;

      var input = document.createElement('input');
      input.type = 'text';
      input.id = 'review-' + i;
      input.inputMode = 'numeric';
      input.value = fmt(secs);
      input.addEventListener('change', function () {
        config.reviewTimes[i] = clamp(parseTime(input.value, secs), 0, 3600);
        input.value = fmt(config.reviewTimes[i]);
        commit();
      });

      wrap.appendChild(label);
      wrap.appendChild(input);
      el.reviews.appendChild(wrap);
    });
  }

  function renderSummary() {
    var picks = config.pickTimes.length;
    var picking = config.pickTimes.reduce(function (a, b) { return a + b; }, 0) +
      picks * config.passSeconds;
    var locks = config.reviewTimes.map(fmt).join(' + ');
    el.summary.innerHTML =
      '<strong>' + config.boosters + ' boosters</strong> × <strong>' + picks + ' picks</strong>' +
      ' · ' + fmtLong(picking) + ' of picking per booster' +
      ' · pick locks ' + locks +
      (config.finalSeconds > 0 ? ' · final ' + fmt(config.finalSeconds) : '') +
      ' · total draft time <strong>' + fmtLong(totalSeconds(config)) + '</strong>';
  }

  function renderConfig() {
    el.boosters.value = config.boosters;
    el.pass.value = fmt(config.passSeconds);
    el.final.value = fmt(config.finalSeconds);
    el.sound.checked = config.sound;
    el.voice.checked = config.voice;
    el.countIn.value = config.countIn;
    el.volume.value = config.volume;
    el.volumeOut.textContent = config.volume + '%';
    el.pulse.checked = config.pulse;
    Object.keys(colorInputs).forEach(function (k) { colorInputs[k].value = config.colors[k]; });
    renderPicks();
    renderReviews();
    renderSummary();
  }

  function commit() {
    saveConfig();
    renderSummary();
  }

  el.boosters.addEventListener('change', function () {
    config.boosters = clamp(parseInt(el.boosters.value, 10) || 1, 1, 10);
    el.boosters.value = config.boosters;
    renderReviews();
    commit();
  });

  [['pass', 'passSeconds', 5], ['final', 'finalSeconds', 60]]
    .forEach(function (pair) {
      var input = el[pair[0]];
      input.addEventListener('change', function () {
        config[pair[1]] = clamp(parseTime(input.value, pair[2]), 0, 3600);
        input.value = fmt(config[pair[1]]);
        commit();
      });
    });

  el.sound.addEventListener('change', function () {
    config.sound = el.sound.checked;
    if (config.sound) Audio.unlock();
    commit();
  });

  el.voice.addEventListener('change', function () { config.voice = el.voice.checked; commit(); });

  el.countIn.addEventListener('change', function () {
    config.countIn = clamp(parseInt(el.countIn.value, 10) || 0, 0, 10);
    el.countIn.value = config.countIn;
    commit();
  });

  el.volume.addEventListener('input', function () {
    config.volume = parseInt(el.volume.value, 10);
    el.volumeOut.textContent = config.volume + '%';
    saveConfig();
  });

  el.pulse.addEventListener('change', function () { config.pulse = el.pulse.checked; commit(); });

  Object.keys(colorInputs).forEach(function (k) {
    colorInputs[k].addEventListener('input', function () {
      config.colors[k] = colorInputs[k].value;
      saveConfig();
    });
  });

  $('btn-test-sound').addEventListener('click', function () {
    Audio.unlock();
    var order = ['tick', 'tick', 'tick', 'draft', 'go'];
    order.forEach(function (cue, i) {
      setTimeout(function () { Audio.play(cue); }, i * 700);
    });
  });

  $('btn-reset-colors').addEventListener('click', function () {
    config.colors = Object.assign({}, DEFAULT_COLORS);
    renderConfig();
    saveConfig();
  });

  $('btn-add-pick').addEventListener('click', function () {
    var last = config.pickTimes[config.pickTimes.length - 1] || 30;
    config.pickTimes.push(last);
    renderPicks();
    commit();
  });

  $('btn-remove-pick').addEventListener('click', function () {
    if (config.pickTimes.length <= 1) return;
    config.pickTimes.pop();
    renderPicks();
    commit();
  });

  $('btn-bulk-apply').addEventListener('click', function () {
    var v = clamp(parseTime($('bulk-value').value, 0), 1, 3600);
    if (!v) return;
    config.pickTimes = config.pickTimes.map(function () { return v; });
    renderPicks();
    commit();
  });

  $('btn-reset-picks').addEventListener('click', function () {
    config.pickTimes = DEFAULT_PICKS.slice();
    renderPicks();
    commit();
  });

  $('btn-reset-all').addEventListener('click', function () {
    config = Object.assign({}, DEFAULTS, {
      pickTimes: DEFAULT_PICKS.slice(),
      reviewTimes: DEFAULTS.reviewTimes.slice(),
      colors: Object.assign({}, DEFAULT_COLORS)
    });
    renderConfig();
    saveConfig();
  });

  // --------------------------------------------------------------- engine

  var stage = $('stage');
  var ui = {
    booster: $('t-booster'),
    pick: $('t-pick'),
    phase: $('t-phase'),
    clock: $('t-clock'),
    next: $('t-next'),
    bar: $('t-bar'),
    play: $('btn-play')
  };

  var run = {
    schedule: [],
    index: 0,
    remaining: 0,
    running: false,
    endsAt: 0,
    finished: false,
    firedTicks: 0,
    raf: 0
  };

  var wakeLock = null;

  function requestWakeLock() {
    if (!navigator.wakeLock || wakeLock) return;
    navigator.wakeLock.request('screen').then(function (lock) {
      wakeLock = lock;
      lock.addEventListener('release', function () { wakeLock = null; });
    }).catch(function () { /* not available / denied */ });
  }

  function releaseWakeLock() {
    if (wakeLock) {
      wakeLock.release().catch(function () {});
      wakeLock = null;
    }
  }

  function currentSegment() { return run.schedule[run.index] || null; }

  function resetRun() {
    run.schedule = buildSchedule(config);
    run.index = 0;
    run.finished = false;
    run.running = false;
    run.firedTicks = 0;
    run.remaining = run.schedule.length ? run.schedule[0].duration : 0;
    render();
  }

  /* `anchor` is the timestamp the segment starts at. Chaining segments off the
     previous segment's exact end time keeps the whole draft drift-free. */
  function startSegment(i, anchor) {
    run.index = i;
    var seg = currentSegment();
    run.firedTicks = 0;
    run.remaining = seg ? seg.duration : 0;
    if (run.running && seg) {
      run.endsAt = (anchor == null ? performance.now() : anchor) + seg.duration * 1000;
    }
    render();
  }

  function advance() {
    var seg = currentSegment();
    if (seg) Audio.play(seg.endCue || PHASES[seg.type].end);

    if (run.index >= run.schedule.length - 1) {
      run.finished = true;
      run.running = false;
      run.remaining = 0;
      releaseWakeLock();
      render();
      return;
    }

    /* Small overshoot (a frame or two): chain exactly off the previous end.
       Large overshoot means the tab was suspended — resync to now instead of
       silently burning through the phases the sleeping page missed. */
    var overshoot = performance.now() - run.endsAt;
    startSegment(run.index + 1, overshoot < 1000 ? run.endsAt : null);
  }

  function tick() {
    run.raf = requestAnimationFrame(tick);
    if (!run.running) return;

    run.remaining = (run.endsAt - performance.now()) / 1000;

    /* Count-in beeps on whole seconds: ...3, 2, 1. `whole < seg.duration` keeps a
       phase shorter than the count-in from beeping on top of the previous
       phase's end cue. */
    var seg = currentSegment();
    var whole = Math.ceil(run.remaining);
    if (seg && whole > 0 && whole <= config.countIn && whole < seg.duration &&
        run.firedTicks < config.countIn - whole + 1) {
      run.firedTicks = config.countIn - whole + 1;
      Audio.play('tick');
      pulse();
    }

    if (run.remaining <= 0) {
      advance();
      return;
    }
    render();
  }

  var pulseTimer = 0;

  function pulse() {
    if (!config.pulse) return;
    stage.classList.add('pulse');
    stage.style.filter = 'brightness(1.45)';
    clearTimeout(pulseTimer);
    pulseTimer = setTimeout(function () {
      stage.style.filter = '';
      stage.classList.remove('pulse');
    }, 130);
  }

  function segLabel(seg) {
    if (!seg) return '';
    var phase = PHASES[seg.type];
    if (seg.type === 'pick') return 'Pick ' + seg.pick + ' — ' + phase.label;
    if (seg.type === 'review') return phase.label + ' — Booster ' + seg.booster;
    return phase.label;
  }

  function render() {
    var seg = currentSegment();

    if (run.finished || !seg) {
      ui.phase.textContent = 'Draft complete';
      ui.clock.textContent = '0:00';
      ui.next.textContent = 'Build your deck. Good luck!';
      ui.bar.style.width = '100%';
      stage.style.backgroundColor = config.colors.done;
      ui.play.textContent = 'Restart';
      ui.booster.textContent = 'Booster ' + config.boosters + ' / ' + config.boosters;
      ui.pick.textContent = 'Done';
      return;
    }

    var picks = config.pickTimes.length;
    var remaining = clamp(run.remaining, 0, seg.duration);

    ui.booster.textContent = 'Booster ' + seg.booster + ' / ' + config.boosters;
    ui.pick.textContent = seg.type === 'pick' || seg.type === 'pass'
      ? 'Pick ' + seg.pick + ' / ' + picks
      : PHASES[seg.type].label;

    ui.phase.textContent = seg.type === 'pick' ? 'Pick ' + seg.pick + ' / ' + picks : PHASES[seg.type].label;
    ui.clock.textContent = fmt(remaining);

    var next = run.schedule[run.index + 1];
    ui.next.textContent = run.running
      ? (next ? 'Next: ' + segLabel(next) : 'Last phase')
      : (run.index === 0 && remaining === seg.duration ? 'Press start when everyone is ready' : 'Paused');

    var warn = seg.type === 'pick' && remaining <= config.countIn && remaining > 0;
    stage.style.backgroundColor = warn ? config.colors.warn : config.colors[PHASES[seg.type].color];

    ui.bar.style.width = (100 * (1 - remaining / seg.duration)).toFixed(2) + '%';
    ui.play.textContent = run.running ? 'Pause' : 'Start';
  }

  function play() {
    if (run.finished) { resetRun(); }
    if (!run.schedule.length) return;
    Audio.unlock();
    run.running = true;
    run.endsAt = performance.now() + run.remaining * 1000;
    requestWakeLock();
    render();
  }

  function pause() {
    run.running = false;
    run.remaining = clamp((run.endsAt - performance.now()) / 1000, 0, Infinity);
    releaseWakeLock();
    render();
  }

  function toggle() { run.running ? pause() : play(); }

  function skip(delta) {
    var i = clamp(run.index + delta, 0, run.schedule.length - 1);
    run.finished = false;
    startSegment(i);
  }

  ui.play.addEventListener('click', toggle);
  $('btn-next').addEventListener('click', function () { skip(1); });
  $('btn-prev').addEventListener('click', function () { skip(-1); });
  $('btn-restart').addEventListener('click', function () {
    pause();
    resetRun();
  });
  $('btn-fullscreen').addEventListener('click', toggleFullscreen);

  function toggleFullscreen() {
    if (document.fullscreenElement) {
      document.exitFullscreen();
    } else if (document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(function () {});
    }
  }

  // Re-acquire the screen lock when the tab comes back to the foreground.
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && run.running) requestWakeLock();
  });

  document.addEventListener('keydown', function (e) {
    if (currentView !== 'timer') return;
    var tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') return;

    if (e.code === 'Space' || e.key === 'k') { e.preventDefault(); toggle(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); skip(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); skip(-1); }
    else if (e.key === 'r' || e.key === 'R') { pause(); resetRun(); }
    else if (e.key === 'f' || e.key === 'F') { toggleFullscreen(); }
    else if (e.key === 'Escape' && !document.fullscreenElement) { showView('setup'); }
  });

  // ---------------------------------------------------------------- views

  var currentView = 'setup';

  function showView(name) {
    currentView = name;
    $('view-setup').hidden = name !== 'setup';
    $('view-timer').hidden = name !== 'timer';
    document.body.style.overflow = name === 'timer' ? 'hidden' : '';
    if (location.hash !== '#/' + name) location.hash = '#/' + name;

    if (name === 'timer') {
      if (!run.schedule.length || run.finished) resetRun();
      render();
    } else {
      pause();
      releaseWakeLock();
      renderSummary();
    }
  }

  $('btn-start').addEventListener('click', function () {
    Audio.unlock();
    resetRun();
    showView('timer');
  });

  $('btn-back').addEventListener('click', function () { showView('setup'); });

  window.addEventListener('hashchange', function () {
    var name = location.hash === '#/timer' ? 'timer' : 'setup';
    if (name !== currentView) showView(name);
  });

  // ------------------------------------------------------------- bootstrap

  renderConfig();
  resetRun();
  showView(location.hash === '#/timer' ? 'timer' : 'setup');
  run.raf = requestAnimationFrame(tick);
})();
