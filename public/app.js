/* MTG Draft Timer — configuration + timer engine.
   No build step, no dependencies: plain ES2020 served straight off Firebase Hosting. */
(function () {
  'use strict';

  // --------------------------------------------------------------- config

  /* Official pick times: Magic Tournament Rules, Appendix B "Booster Draft Timing"
     (effective November 10, 2025). The table is keyed by cards remaining in the pack:
     15:40s 14:40s 13:35s 12:30s 11:25s 10:25s 9:20s 8:20s 7:15s 6:10s 5:10s 4:5s 3:5s
     2:5s 1:N/A — the last card is taken with no timer, so a 15-card pack has 14 timed
     picks and a 14-card Play Booster has 13.
     Review after the first pack is 60s, and each later review period adds 30s. */
  var MTR_BY_CARDS_LEFT = {
    15: 40, 14: 40, 13: 35, 12: 30, 11: 25, 10: 25, 9: 20,
    8: 20, 7: 15, 6: 10, 5: 10, 4: 5, 3: 5, 2: 5
  };

  function mtrPickTimes(packSize) {
    var out = [];
    for (var left = packSize; left >= 2; left--) out.push(MTR_BY_CARDS_LEFT[left]);
    return out;
  }

  /** MTR review periods: 60s after pack 1, +30s for each pack after that. */
  function mtrReviews(boosters) {
    var out = [];
    for (var i = 0; i < boosters; i++) out.push(60 + i * 30);
    out.push(0); // no extra end phase; MTR allots deck construction separately
    return out;
  }

  var DEFAULT_COLORS = {
    pick: '#1f6feb',
    warn: '#d9822b',
    pass: '#8250df',
    review: '#1a7f52',
    final: '#b3245c',
    done: '#30363d'
  };

  var DEFAULT_AFTER = 60;

  /* Profiles shipped with the app. `afterTimes` has one entry per booster plus a
     final entry for the phase that closes the draft. */
  var BUILTIN_PROFILES = [
    {
      id: 'mtr-15',
      name: 'Official MTR — 15-card booster',
      note: 'Magic Tournament Rules, Appendix B (Nov 10, 2025)',
      config: { boosters: 3, pickTimes: mtrPickTimes(15), passSeconds: 5, afterTimes: mtrReviews(3) }
    },
    {
      id: 'mtr-14',
      name: 'Official MTR — 14-card Play Booster',
      note: 'Same table, starting at 14 cards remaining',
      config: { boosters: 3, pickTimes: mtrPickTimes(14), passSeconds: 5, afterTimes: mtrReviews(3) }
    },
    {
      id: 'sheet',
      name: 'House sheet — 1:55 down to 0:05',
      note: '15 picks, 40s pick lock per booster, 60s at the end',
      config: {
        boosters: 3,
        pickTimes: [115, 110, 105, 100, 95, 90, 85, 80, 50, 45, 40, 30, 20, 10, 5],
        passSeconds: 5,
        afterTimes: [40, 40, 40, 60]
      }
    }
  ];

  function builtin(id) {
    for (var i = 0; i < BUILTIN_PROFILES.length; i++) {
      if (BUILTIN_PROFILES[i].id === id) return BUILTIN_PROFILES[i];
    }
    return BUILTIN_PROFILES[0];
  }

  /** The app opens on the official timings unless the user saved something else. */
  var DEFAULTS = Object.assign({
    sound: true,
    voice: false,
    countIn: 3,
    // Heads-up beeps at these seconds remaining, on phases long enough to reach them.
    milestones: [10, 5],
    volume: 70,
    pulse: true,
    colors: Object.assign({}, DEFAULT_COLORS),
    profileName: builtin('mtr-15').name
  }, deepCopy(builtin('mtr-15').config));

  var STORAGE_KEY = 'mtg-timer.config.v1';
  var PROFILES_KEY = 'mtg-timer.profiles.v1';
  var EXPORT_FORMAT = 'mtg-timer-profile';

  function deepCopy(o) { return JSON.parse(JSON.stringify(o)); }

  function loadConfig() {
    var saved = null;
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) saved = JSON.parse(raw);
    } catch (e) {
      /* corrupted or unavailable storage: fall back to the official defaults */
    }
    return normalizeConfig(saved, DEFAULTS);
  }

  /* Builds a complete, valid config from arbitrary (possibly imported, possibly
     outdated) input, falling back to `base` field by field. */
  function normalizeConfig(input, base) {
    var src = input && typeof input === 'object' ? input : {};
    var fallback = base || DEFAULTS;
    var cfg = deepCopy(fallback);

    Object.keys(DEFAULTS).forEach(function (k) {
      if (src[k] !== undefined && k !== 'colors') cfg[k] = deepCopy(src[k]);
    });
    cfg.colors = Object.assign({}, DEFAULT_COLORS, fallback.colors, src.colors || {});

    if (!Array.isArray(cfg.pickTimes) || !cfg.pickTimes.length) {
      cfg.pickTimes = deepCopy(fallback.pickTimes);
    }
    cfg.pickTimes = cfg.pickTimes.map(function (n) { return clamp(Math.round(+n || 0), 1, 3600); });
    cfg.boosters = clamp(Math.round(+cfg.boosters || 1), 1, 10);
    cfg.passSeconds = clamp(Math.round(+cfg.passSeconds || 0), 0, 3600);
    cfg.countIn = clamp(Math.round(+cfg.countIn || 0), 0, 10);
    cfg.volume = clamp(Math.round(+cfg.volume || 0), 0, 100);
    cfg.sound = !!cfg.sound;
    cfg.voice = !!cfg.voice;
    cfg.pulse = !!cfg.pulse;
    cfg.milestones = parseMilestones(cfg.milestones);
    /* Settings that arrive without a name aren't the official profile just because
       they fall back to its values — don't let them borrow its label. */
    cfg.profileName = src.profileName
      ? String(src.profileName).slice(0, 60)
      : (Object.keys(src).length ? 'Custom' : String(fallback.profileName || 'Custom').slice(0, 60));

    /* Migrate the older shape: a per-booster `reviewTimes` array (or a single
       `reviewSeconds`) plus a separate `finalSeconds` field. */
    var hasLegacy = Array.isArray(src.reviewTimes) ||
      typeof src.reviewSeconds === 'number' || typeof src.finalSeconds === 'number';
    if (!Array.isArray(src.afterTimes) && hasLegacy) {
      var afters = Array.isArray(src.reviewTimes) ? src.reviewTimes.slice() : [];
      if (!afters.length) {
        var legacy = typeof src.reviewSeconds === 'number' ? src.reviewSeconds : DEFAULT_AFTER;
        for (var i = 0; i < cfg.boosters; i++) afters.push(legacy);
      }
      afters.length = cfg.boosters;
      afters.push(typeof src.finalSeconds === 'number' ? src.finalSeconds : 0);
      cfg.afterTimes = afters;
    }
    if (!Array.isArray(cfg.afterTimes)) cfg.afterTimes = deepCopy(fallback.afterTimes || []);
    syncAfterTimes(cfg);
    return cfg;
  }

  /* One "after" phase per booster, plus one closing phase for the end of the draft.
     Resizing the booster count keeps the values the user already set. */
  function syncAfterTimes(cfg) {
    var src = Array.isArray(cfg.afterTimes) ? cfg.afterTimes : [];
    // The last entry is always the closing phase; everything before it is per booster.
    var closing = src.length ? src[src.length - 1] : 0;
    var perBooster = src.slice(0, Math.max(0, src.length - 1));
    var out = [];
    for (var i = 0; i < cfg.boosters; i++) {
      var v = perBooster[i];
      out.push(clamp(Math.round(typeof v === 'number' ? v : DEFAULT_AFTER), 0, 7200));
    }
    out.push(clamp(Math.round(typeof closing === 'number' ? closing : 0), 0, 7200));
    cfg.afterTimes = out;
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

  // -------------------------------------------------------------- profiles

  /* Saved profiles live in their own storage key as { name: config }, so the
     working config can be reset or overwritten without losing them. */
  function loadProfiles() {
    try {
      var raw = localStorage.getItem(PROFILES_KEY);
      var obj = raw ? JSON.parse(raw) : null;
      return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {};
    } catch (e) {
      return {};
    }
  }

  function saveProfiles(map) {
    try {
      localStorage.setItem(PROFILES_KEY, JSON.stringify(map));
      return true;
    } catch (e) {
      return false;
    }
  }

  function storeProfile(name, cfg) {
    var map = loadProfiles();
    map[name] = deepCopy(cfg);
    map[name].profileName = name;
    return saveProfiles(map);
  }

  function deleteProfile(name) {
    var map = loadProfiles();
    delete map[name];
    return saveProfiles(map);
  }

  function exportPayload(cfg) {
    return {
      format: EXPORT_FORMAT,
      version: 1,
      name: cfg.profileName,
      config: deepCopy(cfg)
    };
  }

  /* Accepts an exported payload, an array/bundle of them, or a bare config object,
     so a hand-written or older file still imports. Returns [{name, config}]. */
  function parseImport(text) {
    var data = JSON.parse(text);
    var items = [];

    function take(entry) {
      if (!entry || typeof entry !== 'object') return;
      if (Array.isArray(entry)) { entry.forEach(take); return; }
      if (entry.format === EXPORT_FORMAT || entry.config) {
        items.push({ name: entry.name, config: entry.config || {} });
      } else if (Array.isArray(entry.profiles)) {
        entry.profiles.forEach(take);
      } else {
        items.push({ name: entry.profileName, config: entry });
      }
    }
    take(data);

    return items.map(function (item, i) {
      var name = String(item.name || item.config.profileName || 'Imported profile').slice(0, 60);
      var cfg = normalizeConfig(item.config, DEFAULTS);
      cfg.profileName = name;
      return { name: name, config: cfg, index: i };
    });
  }

  // ---------------------------------------------------------------- utils

  function $(id) { return document.getElementById(id); }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }

  /* "10, 5" or [10, 5] -> [10, 5]: whole seconds, de-duplicated, longest first. */
  function parseMilestones(input) {
    var list = Array.isArray(input) ? input : String(input == null ? '' : input).split(/[^\d]+/);
    var seen = {};
    var out = [];
    list.forEach(function (v) {
      var n = Math.round(+v);
      if (!n || n < 1 || n > 3600 || seen[n]) return;
      seen[n] = true;
      out.push(n);
    });
    return out.sort(function (a, b) { return b - a; });
  }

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
      // "10 seconds left" — two soft low blips, clearly not the final countdown
      warnLong: function () {
        tone(523, 0, 0.13, 'sine', 0.85);
        tone(523, 0.17, 0.13, 'sine', 0.85);
      },
      // a later milestone (5 seconds by default) — one blip, a little higher
      warnShort: function () { tone(698, 0, 0.15, 'sine', 0.85); },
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
    final:  { label: 'End of draft',     color: 'final',  end: 'done' }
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
      var lock = cfg.afterTimes[b - 1] || 0;
      if (lock > 0) {
        segs.push({ type: 'review', duration: lock, booster: b, pick: picks });
      }
    }
    var closing = cfg.afterTimes[cfg.boosters] || 0;
    if (closing > 0) {
      segs.push({ type: 'final', duration: closing, booster: cfg.boosters, pick: picks });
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
    afters: $('afters'),
    profileSelect: $('profile-select'),
    profileName: $('profile-name'),
    profileState: $('profile-state'),
    profileNote: $('profile-note'),
    importFile: $('import-file'),
    sound: $('cfg-sound'),
    voice: $('cfg-voice'),
    countIn: $('cfg-countin'),
    milestones: $('cfg-milestones'),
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
        markCustom();
        commit();
      });

      wrap.appendChild(label);
      wrap.appendChild(input);
      el.picks.appendChild(wrap);
    });
  }

  function renderAfters() {
    syncAfterTimes(config);
    el.afters.innerHTML = '';
    config.afterTimes.forEach(function (secs, i) {
      var closing = i === config.boosters;
      var wrap = document.createElement('div');
      wrap.className = 'pick';

      var label = document.createElement('label');
      label.textContent = closing ? 'End of draft' : 'After booster ' + (i + 1);
      label.htmlFor = 'after-' + i;

      var input = document.createElement('input');
      input.type = 'text';
      input.id = 'after-' + i;
      input.inputMode = 'numeric';
      input.value = fmt(secs);
      input.title = closing
        ? 'Runs once, after the last booster. Set 0 to skip it.'
        : 'Pick lock after booster ' + (i + 1) + '. Set 0 to skip it.';
      input.addEventListener('change', function () {
        config.afterTimes[i] = clamp(parseTime(input.value, secs), 0, 7200);
        input.value = fmt(config.afterTimes[i]);
        markCustom();
        commit();
      });

      wrap.appendChild(label);
      wrap.appendChild(input);
      el.afters.appendChild(wrap);
    });
  }

  function renderSummary() {
    var picks = config.pickTimes.length;
    var picking = config.pickTimes.reduce(function (a, b) { return a + b; }, 0) +
      picks * config.passSeconds;
    var locks = config.afterTimes.slice(0, config.boosters).map(fmt).join(' + ');
    var closing = config.afterTimes[config.boosters];
    el.summary.innerHTML =
      '<strong>' + config.boosters + ' boosters</strong> × <strong>' + picks + ' picks</strong>' +
      ' · ' + fmtLong(picking) + ' of picking per booster' +
      ' · after each booster ' + locks +
      (closing > 0 ? ' · end of draft ' + fmt(closing) : '') +
      ' · total draft time <strong>' + fmtLong(totalSeconds(config)) + '</strong>';
  }

  function renderConfig() {
    el.boosters.value = config.boosters;
    el.pass.value = fmt(config.passSeconds);
    el.sound.checked = config.sound;
    el.voice.checked = config.voice;
    el.countIn.value = config.countIn;
    el.milestones.value = config.milestones.join(', ');
    el.volume.value = config.volume;
    el.volumeOut.textContent = config.volume + '%';
    el.pulse.checked = config.pulse;
    Object.keys(colorInputs).forEach(function (k) { colorInputs[k].value = config.colors[k]; });
    renderPicks();
    renderAfters();
    renderProfiles();
    renderSummary();
  }

  function commit() {
    saveConfig();
    renderSummary();
  }

  /* Any edit detaches the working config from the profile it came from, until it is
     saved again. The name is kept so "Save profile" can overwrite in one click. */
  var dirty = false;

  function markCustom() {
    if (dirty) return;
    dirty = true;
    renderProfileState();
  }

  el.boosters.addEventListener('change', function () {
    config.boosters = clamp(parseInt(el.boosters.value, 10) || 1, 1, 10);
    el.boosters.value = config.boosters;
    renderAfters();
    markCustom();
    commit();
  });

  el.pass.addEventListener('change', function () {
    config.passSeconds = clamp(parseTime(el.pass.value, 5), 0, 3600);
    el.pass.value = fmt(config.passSeconds);
    markCustom();
    commit();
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

  el.milestones.addEventListener('change', function () {
    config.milestones = parseMilestones(el.milestones.value);
    el.milestones.value = config.milestones.join(', ');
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
      markCustom();
      saveConfig();
    });
  });

  $('btn-test-sound').addEventListener('click', function () {
    Audio.unlock();
    // The cues in the order a long pick plays them: 10s, 5s, 3-2-1, draft, pass over.
    var order = ['warnLong', 'warnShort', 'tick', 'tick', 'tick', 'draft', 'go'];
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
    markCustom();
    commit();
  });

  $('btn-remove-pick').addEventListener('click', function () {
    if (config.pickTimes.length <= 1) return;
    config.pickTimes.pop();
    renderPicks();
    markCustom();
    commit();
  });

  $('btn-bulk-apply').addEventListener('click', function () {
    var v = clamp(parseTime($('bulk-value').value, 0), 1, 3600);
    if (!v) return;
    config.pickTimes = config.pickTimes.map(function () { return v; });
    renderPicks();
    markCustom();
    commit();
  });

  $('btn-reset-picks').addEventListener('click', function () {
    config.pickTimes = deepCopy(builtin('mtr-15').config.pickTimes);
    renderPicks();
    markCustom();
    commit();
  });

  $('btn-reset-all').addEventListener('click', function () {
    applyConfig(normalizeConfig(deepCopy(DEFAULTS), DEFAULTS), DEFAULTS.profileName);
  });

  // ------------------------------------------------------------ profiles UI

  /** Replaces the working config wholesale (profile load, import, reset). */
  function applyConfig(next, name) {
    config = next;
    config.profileName = name || next.profileName || 'Custom';
    dirty = false;
    renderConfig();
    saveConfig();
    resetRun();
  }

  function renderProfiles() {
    var saved = loadProfiles();
    var current = config.profileName;
    el.profileSelect.innerHTML = '';

    function addGroup(label, entries) {
      if (!entries.length) return;
      var group = document.createElement('optgroup');
      group.label = label;
      entries.forEach(function (entry) {
        var opt = document.createElement('option');
        opt.value = entry.value;
        opt.textContent = entry.label;
        if (entry.label === current) opt.selected = true;
        group.appendChild(opt);
      });
      el.profileSelect.appendChild(group);
    }

    addGroup('Built in', BUILTIN_PROFILES.map(function (p) {
      return { value: 'builtin:' + p.id, label: p.name };
    }));
    addGroup('Saved', Object.keys(saved).sort().map(function (n) {
      return { value: 'saved:' + n, label: n };
    }));

    el.profileName.value = current;
    renderProfileState();
  }

  function renderProfileState() {
    var b = null;
    for (var i = 0; i < BUILTIN_PROFILES.length; i++) {
      if (BUILTIN_PROFILES[i].name === config.profileName) b = BUILTIN_PROFILES[i];
    }
    el.profileNote.textContent = b ? b.note : '';
    el.profileState.textContent = dirty ? 'modified — save it to keep the changes' : '';
    el.profileState.hidden = !dirty;
  }

  el.profileSelect.addEventListener('change', function () {
    var value = el.profileSelect.value;
    if (value.indexOf('builtin:') === 0) {
      var p = builtin(value.slice(8));
      applyConfig(normalizeConfig(p.config, config), p.name);
    } else {
      var name = value.slice(6);
      var saved = loadProfiles()[name];
      if (saved) applyConfig(normalizeConfig(saved, config), name);
    }
    status('Loaded "' + config.profileName + '"');
  });

  $('btn-profile-save').addEventListener('click', function () {
    var name = (el.profileName.value || '').trim().slice(0, 60);
    if (!name) { status('Give the profile a name first', true); return; }
    if (!storeProfile(name, config)) { status('Could not save — storage is full or blocked', true); return; }
    config.profileName = name;
    dirty = false;
    saveConfig();
    renderProfiles();
    status('Saved "' + name + '"');
  });

  $('btn-profile-delete').addEventListener('click', function () {
    var name = (el.profileName.value || '').trim();
    if (!loadProfiles()[name]) { status('"' + name + '" is not a saved profile', true); return; }
    deleteProfile(name);
    renderProfiles();
    status('Deleted "' + name + '"');
  });

  $('btn-profile-export').addEventListener('click', function () {
    var payload = exportPayload(config);
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = (config.profileName || 'draft-timer').replace(/[^\w.-]+/g, '-').toLowerCase() + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    status('Exported ' + a.download);
  });

  $('btn-profile-import').addEventListener('click', function () { el.importFile.click(); });

  el.importFile.addEventListener('change', function () {
    var file = el.importFile.files && el.importFile.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      importText(String(reader.result), file.name);
      el.importFile.value = '';
    };
    reader.onerror = function () { status('Could not read ' + file.name, true); };
    reader.readAsText(file);
  });

  /** Imports one or more profiles, saves them all, and loads the first. */
  function importText(text, source) {
    var items;
    try {
      items = parseImport(text);
    } catch (e) {
      status('Not a valid profile file' + (source ? ' (' + source + ')' : ''), true);
      return null;
    }
    if (!items.length) { status('No profiles found in that file', true); return null; }

    items.forEach(function (item) { storeProfile(item.name, item.config); });
    applyConfig(items[0].config, items[0].name);
    renderProfiles();
    status(items.length === 1
      ? 'Imported and loaded "' + items[0].name + '"'
      : 'Imported ' + items.length + ' profiles, loaded "' + items[0].name + '"');
    return items;
  }

  var statusTimer = 0;

  function status(message, isError) {
    var node = $('profile-status');
    node.textContent = message;
    node.className = 'profile-status' + (isError ? ' is-error' : '');
    clearTimeout(statusTimer);
    statusTimer = setTimeout(function () { node.textContent = ''; }, 4000);
  }

  // Exposed so the timer can be scripted/tested without a file picker.
  window.draftTimerImport = importText;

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
    fired: {},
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
    run.fired = {};
    run.remaining = run.schedule.length ? run.schedule[0].duration : 0;
    render();
  }

  /* `anchor` is the timestamp the segment starts at. Chaining segments off the
     previous segment's exact end time keeps the whole draft drift-free. */
  function startSegment(i, anchor) {
    run.index = i;
    var seg = currentSegment();
    run.fired = {};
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

  /* Which cue (if any) belongs to `secondsLeft` of this segment.
     - the count-in owns the last `countIn` seconds: 3, 2, 1
     - a milestone only fires if the phase actually runs longer than it, and never
       inside the count-in, so short phases just get their 3-2-1 and nothing else */
  function cueForMark(seg, secondsLeft) {
    if (secondsLeft <= config.countIn) {
      return secondsLeft < seg.duration ? 'tick' : null;
    }
    if (config.milestones.indexOf(secondsLeft) < 0) return null;
    if (seg.duration <= secondsLeft) return null;
    return secondsLeft >= 10 ? 'warnLong' : 'warnShort';
  }

  function tick() {
    run.raf = requestAnimationFrame(tick);
    if (!run.running) return;

    run.remaining = (run.endsAt - performance.now()) / 1000;

    var seg = currentSegment();
    var whole = Math.ceil(run.remaining);
    if (seg && whole > 0 && !run.fired[whole]) {
      var cue = cueForMark(seg, whole);
      if (cue) {
        run.fired[whole] = true;
        Audio.play(cue);
        pulse();
      }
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

  // --------------------------------------------------------------- version

  /* version.json is regenerated from git before every deploy, so the string here
     identifies exactly which commit is being served. */
  function showVersion() {
    var node = $('version');
    fetch('/version.json', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
      .then(function (info) {
        var dirty = /\+dirty$/.test(info.commit);
        var when = info.builtAt ? info.builtAt.replace('T', ' ').slice(0, 16) + ' UTC' : '';
        node.innerHTML = 'v' + info.version + ' · <span class="' + (dirty ? 'is-dirty' : '') + '">' +
          info.commit + '</span>' + (when ? ' · built ' + when : '');
        node.title = 'commit ' + info.commit +
          (info.commitDate ? ', committed ' + info.commitDate : '') +
          (info.builtAt ? ', built ' + info.builtAt : '') +
          (dirty ? ' — built with uncommitted changes' : '');
        window.draftTimerVersion = info;
      })
      .catch(function () {
        node.textContent = 'version unavailable (run npm run stamp)';
        node.title = 'public/version.json is missing';
      });
  }

  // ------------------------------------------------------------- bootstrap

  renderConfig();
  showVersion();
  saveConfig(); // persist the normalized/migrated shape straight away
  resetRun();
  showView(location.hash === '#/timer' ? 'timer' : 'setup');
  run.raf = requestAnimationFrame(tick);
})();
