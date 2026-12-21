/*
 * 聲音：配樂和音效都用 Web Audio 當場合成，不需要任何音檔。
 *   配樂：電鋼琴和弦、音樂盒旋律、很輕的鼓和黑膠雜音，8 小節一輪（約 25 秒）
 *   音效：撕貼紙、信封、紙張、蓋章、數字跳動、筆畫、螢光筆、鈴聲、快門
 * 想換成真人錄的配樂（例如社員彈的鋼琴）：檔案放在網站資料夾，site.js 設 music: '檔名.mp3'
 * 瀏覽器規定要先點一下才能出聲，所以第一個聲音在「拆信」那一下。
 * iPhone 開了靜音模式就不會出聲，這是刻意的：在辦公室打開不會突然響。
 */
window.Sound = (() => {
  'use strict';

  const KEY = 'nccusa-thanks-sound';
  const AC = window.AudioContext || window.webkitAudioContext;
  let on = true;
  try { on = localStorage.getItem(KEY) !== 'off'; } catch (e) { /* 預覽環境不能用 localStorage 就算了 */ }

  let ctx = null;
  let master = null;
  let music = null;
  let sfx = null;
  let verb = null;
  let sfxWet = null;
  let noise = null;
  const LEVEL = 0.5; // 配樂音量
  let duckLevel = 1;
  let started = false;
  let timer = 0;
  let barAt = 0;
  let bar = 0;
  let loop = 0;

  const mtof = (m) => 440 * 2 ** ((m - 69) / 12);

  function build(c) {
    ctx = c;
    master = c.createGain();
    master.gain.value = on ? 1 : 0;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 10;
    comp.ratio.value = 3;
    comp.attack.value = 0.005;
    comp.release.value = 0.2;
    master.connect(comp);
    comp.connect(c.destination);

    // 殘響：用衰減的雜訊模擬房間的回音
    const conv = c.createConvolver();
    const len = Math.floor(c.sampleRate * 2.4);
    const ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
    }
    conv.buffer = ir;
    verb = c.createGain();
    const wet = c.createGain();
    wet.gain.value = 0.3;
    verb.connect(conv);
    conv.connect(wet);
    wet.connect(master);

    // 配樂：整體收掉一點高頻，聽起來比較暖
    const warm = c.createBiquadFilter();
    warm.type = 'lowpass';
    warm.frequency.value = 5000;
    warm.Q.value = 0.4;
    warm.connect(master);
    music = c.createGain();
    music.gain.value = 0;
    music.connect(warm);
    const mWet = c.createGain();
    mWet.gain.value = 0.32;
    music.connect(mWet);
    mWet.connect(verb);

    sfx = c.createGain();
    sfx.gain.value = 0.7;
    sfx.connect(master);
    sfxWet = c.createGain();
    sfxWet.gain.value = 0.5;
    sfxWet.connect(verb);

    noise = c.createBuffer(1, c.sampleRate * 3, c.sampleRate);
    const nd = noise.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  }

  /* ---------- 樂器 ---------- */
  // 電鋼琴：FM 合成，敲下去亮，很快變柔
  function ep(m, t, dur, vel) {
    const f = mtof(m);
    const end = t + dur + 1.4;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vel, t + 0.01);
    g.gain.setTargetAtTime(vel * 0.35, t + 0.012, 0.35);
    g.gain.setTargetAtTime(0.0001, t + dur, 0.22);
    g.connect(music);
    const car = ctx.createOscillator();
    car.frequency.value = f;
    const mod = ctx.createOscillator();
    mod.frequency.value = f;
    const idx = ctx.createGain();
    idx.gain.setValueAtTime(f * 1.1, t);
    idx.gain.setTargetAtTime(f * 0.1, t, 0.28);
    mod.connect(idx);
    idx.connect(car.frequency);
    car.connect(g);
    car.start(t);
    mod.start(t);
    car.stop(end);
    mod.stop(end);
  }

  // 音樂盒：基音加兩個很快消失的泛音
  function bell(m, t, vel, len, to) {
    const f = mtof(m);
    for (const [k, a, d] of [[1, 1, len], [2, 0.2, len * 0.32], [3.01, 0.07, len * 0.16]]) {
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vel * a, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      for (const dest of to) g.connect(dest);
      const o = ctx.createOscillator();
      o.frequency.value = f * k;
      o.connect(g);
      o.start(t);
      o.stop(t + d + 0.05);
    }
  }

  function bass(m, t, dur, vel) {
    const f = mtof(m);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vel, t + 0.02);
    g.gain.setTargetAtTime(vel * 0.6, t + 0.03, 0.25);
    g.gain.setTargetAtTime(0.0001, t + dur, 0.08);
    g.connect(music);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 380;
    lp.Q.value = 0.5;
    lp.connect(g);
    for (const type of ['triangle', 'sine']) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = f;
      o.connect(lp);
      o.start(t);
      o.stop(t + dur + 0.6);
    }
  }

  // 濾過的雜訊：紙張、貼紙、鼓的沙沙聲都是它
  function nz(t, len, o) {
    const { type = 'bandpass', f = 1000, f2 = 0, q = 1, vel = 0.2, a = 0.003, to = sfx, wet = 0 } = o;
    const s = ctx.createBufferSource();
    s.buffer = noise;
    const fl = ctx.createBiquadFilter();
    fl.type = type;
    fl.Q.value = q;
    fl.frequency.setValueAtTime(f, t);
    if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t + len);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vel, t + Math.min(a, len * 0.9));
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    s.connect(fl);
    fl.connect(g);
    g.connect(to);
    if (wet) {
      const w = ctx.createGain();
      w.gain.value = wet;
      g.connect(w);
      w.connect(verb);
    }
    s.start(t, Math.random() * 0.8);
    s.stop(t + len + 0.03);
  }

  // 往下掉音的短促低音：蓋章、大鼓
  function thump(t, f, vel, len, to = sfx) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vel, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    g.connect(to);
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 0.4, t + len * 0.7);
    o.connect(g);
    o.start(t);
    o.stop(t + len + 0.02);
  }

  function tone(t, f, vel, len, to = sfx) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vel, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    g.connect(to);
    const o = ctx.createOscillator();
    o.frequency.value = f;
    o.connect(g);
    o.start(t);
    o.stop(t + len + 0.02);
  }

  // 筆在紙上畫：音量一段一段忽大忽小
  function scribble(t, len, f, vel, smooth) {
    const s = ctx.createBufferSource();
    s.buffer = noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = f;
    bp.Q.value = smooth ? 0.8 : 1.4;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    for (let x = t; x < t + len - 0.06;) {
      g.gain.setTargetAtTime(vel * (smooth ? 0.75 + Math.random() * 0.25 : 0.25 + Math.random() * 0.75), x, 0.015);
      bp.frequency.setTargetAtTime(f * (0.8 + Math.random() * 0.4), x, 0.03);
      x += smooth ? 0.12 : 0.05 + Math.random() * 0.06;
    }
    g.gain.setTargetAtTime(0.0001, t + len - 0.05, 0.03);
    s.connect(bp);
    bp.connect(g);
    g.connect(sfx);
    s.start(t, Math.random() * 0.5);
    s.stop(t + Math.min(len + 0.2, 2.4));
  }

  // 黑膠唱片的沙沙聲，和畫面的顆粒是同一個意思
  function vinyl() {
    const sr = ctx.sampleRate;
    const b = ctx.createBuffer(1, sr * 5, sr);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * 0.015;
    for (let p = 0; p < 45; p++) {
      const at = Math.floor(Math.random() * (d.length - 80));
      const amp = 0.2 + Math.random() * 0.6;
      for (let j = 0; j < 60; j++) d[at + j] += amp * Math.exp(-j / 8) * (j % 2 ? -1 : 1);
    }
    const s = ctx.createBufferSource();
    s.buffer = b;
    s.loop = true;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 700;
    const g = ctx.createGain();
    g.gain.value = 0.05;
    s.connect(hp);
    hp.connect(g);
    g.connect(music);
    s.start();
  }

  /* ---------- 配樂：F 大調，76 拍 ---------- */
  const BEAT = 60 / 76;
  const BAR = BEAT * 4;
  // 每小節的和弦：[第幾拍, 組成音, 低音]
  // Fmaj7 | Em7 A7 | Dm9 | Gm7 C7 | B♭maj7 | Am7 | Gm7 | C7sus4 C7
  const CHORDS = [
    [[0, [53, 57, 60, 64], 41]],
    [[0, [52, 55, 59, 62], 40], [2, [55, 57, 61, 64], 45]],
    [[0, [53, 60, 64, 69], 38]],
    [[0, [53, 55, 58, 62], 43], [2, [52, 55, 58, 60], 36]],
    [[0, [53, 57, 58, 62], 46]],
    [[0, [52, 55, 57, 60], 45]],
    [[0, [53, 55, 58, 62], 43]],
    [[0, [53, 55, 58, 60], 36], [2, [52, 55, 58, 60], 36]],
  ];
  // 音樂盒旋律：[第幾拍, 音高, 幾拍]
  const MELODY = [
    [[0, 81, 1], [1, 84, 0.5], [1.5, 81, 0.5], [2, 79, 2]],
    [[0, 79, 1.5], [1.5, 76, 0.5], [2, 76, 1], [3, 79, 1]],
    [[0, 77, 1], [1, 81, 1], [2, 76, 2]],
    [[0, 74, 1], [1, 77, 1], [2, 76, 1], [3, 79, 1]],
    [[0, 77, 1.5], [1.5, 81, 0.5], [2, 84, 2]],
    [[0, 84, 1], [1, 81, 1], [2, 79, 1], [3, 76, 1]],
    [[0, 77, 1.5], [1.5, 74, 0.5], [2, 81, 2]],
    [[0, 79, 2], [2, 76, 2]],
  ];
  const ARP = [0, 1, 2, 3, 2, 1, 3, 2];

  function scheduleBar(t, i, n) {
    const chords = CHORDS[i];
    chords.forEach(([beat, notes, root], k) => {
      const beats = (chords[k + 1] ? chords[k + 1][0] : 4) - beat;
      const at = t + beat * BEAT;
      notes.forEach((m, j) => ep(m, at + j * 0.014, beats * BEAT * 0.92, 0.045));
      bass(root, at, Math.min(beats, 1.5) * BEAT, 0.2);
      if (beats === 4) {
        notes.forEach((m, j) => ep(m, t + 2.5 * BEAT + j * 0.01, 1.3 * BEAT, 0.026));
        bass(root, t + 2.5 * BEAT, BEAT, 0.13);
      }
    });
    // 前兩小節只有琴，第三小節鼓才進來
    if (n > 0 || i >= 2) {
      thump(t, 130, 0.3, 0.36, music);
      thump(t + 2.5 * BEAT, 130, 0.2, 0.32, music);
      for (const b of [1, 3]) {
        nz(t + b * BEAT, 0.14, { f: 1800, q: 0.9, vel: 0.07, to: music });
        tone(t + b * BEAT, 200, 0.03, 0.05, music);
      }
      for (let e = 0; e < 8; e++) {
        nz(t + (Math.floor(e / 2) + (e % 2) * 0.58) * BEAT, 0.045, { type: 'highpass', f: 7000, q: 0.5, vel: e % 2 ? 0.012 : 0.02, to: music });
      }
    }
    if (n % 2 === 0) {
      for (const [b, m, d] of MELODY[i]) bell(m, t + b * BEAT, 0.065, Math.min(2.6, d * BEAT + 0.9), [music]);
    } else {
      // 第二輪：音樂盒改彈分解和弦
      for (let e = 0; e < 8; e++) {
        const beat = e / 2;
        const notes = chords.filter(([b]) => b <= beat).pop()[1];
        bell(notes[ARP[e]] + 12, t + beat * BEAT, 0.035, 1.2, [music]);
      }
    }
  }

  function pump() {
    if (!ctx) return;
    while (barAt < ctx.currentTime + 0.6) {
      scheduleBar(barAt, bar, loop);
      barAt += BAR;
      bar = (bar + 1) % CHORDS.length;
      if (bar === 0) loop++;
    }
  }

  function synth() {
    vinyl();
    barAt = ctx.currentTime + 0.05;
    bar = 0;
    loop = 0;
    pump();
    timer = setInterval(pump, 150);
  }

  async function custom(url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error('music');
    const data = await r.arrayBuffer();
    const buf = await new Promise((ok, no) => {
      const p = ctx.decodeAudioData(data, ok, no);
      if (p && p.then) p.then(ok, no);
    });
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    s.connect(music);
    s.start();
  }

  /* ---------- 音效 ---------- */
  const FX = {
    // 撕開封口貼紙
    peel(t) {
      nz(t, 0.3, { f: 700, f2: 4800, q: 1.6, vel: 0.2, a: 0.03 });
      nz(t + 0.06, 0.14, { type: 'highpass', f: 3500, vel: 0.06, a: 0.01 });
    },
    // 信封蓋掀開
    whoosh(t, o) {
      const len = o.len || 0.5;
      nz(t, len, { type: 'lowpass', f: 300, f2: 2200, q: 0.4, vel: o.vel || 0.18, a: len * 0.55 });
    },
    // 信紙從信封滑出來
    slide(t) {
      nz(t, 0.75, { f: 600, f2: 2600, q: 0.6, vel: 0.16, a: 0.4 });
      nz(t + 0.05, 0.6, { type: 'highpass', f: 5000, vel: 0.025, a: 0.3 });
    },
    // 換下一張紙
    paper(t) {
      nz(t, 0.2, { f: 1500, f2: 3800, q: 0.9, vel: 0.16, a: 0.02 });
      nz(t + 0.09, 0.18, { f: 3000, f2: 1300, q: 0.8, vel: 0.11, a: 0.01 });
      thump(t + 0.12, 90, 0.12, 0.12);
    },
    // 大字印上去、蓋章、貼紙貼上去
    stamp(t, o) {
      const k = o.big ? 1 : o.soft ? 0.45 : 0.7;
      thump(t, 120, 0.75 * k, 0.2);
      nz(t, 0.09, { type: 'lowpass', f: 900, q: 0.7, vel: 0.32 * k, a: 0.002 });
      nz(t, 0.025, { type: 'highpass', f: 2800, vel: 0.1 * k, a: 0.001 });
      if (o.big) nz(t, 0.5, { type: 'lowpass', f: 400, vel: 0.08, a: 0.004, wet: 0.6 });
    },
    // 直排名字一個字一個字印出來
    ink(t) {
      thump(t, 240, 0.12, 0.07);
      nz(t, 0.05, { type: 'lowpass', f: 1600, vel: 0.06, a: 0.002 });
    },
    // 數字往上跳
    tick(t, o) {
      const f = 1250 * (1 + (o.p || 0) * 0.55);
      tone(t, f, 0.06, 0.045);
      tone(t, f * 2.7, 0.015, 0.02);
    },
    // 筆畫的線、圈圈、簽名
    pen(t, o) { scribble(t, o.len || 0.8, 2700, 0.09, false); },
    // 螢光筆
    marker(t, o) { scribble(t, o.len || 0.45, 1300, 0.1, true); },
    // 原話出現
    chime(t) {
      bell(81, t, 0.05, 2.8, [sfx, sfxWet]);
      bell(88, t + 0.11, 0.035, 2.6, [sfx, sfxWet]);
    },
    // 信紙展開成封面
    sparkle(t) {
      [77, 81, 84, 88].forEach((m, k) => bell(m, t + k * 0.075, 0.045, 2.4, [sfx, sfxWet]));
    },
    // 相機快門
    shutter(t) {
      nz(t, 0.03, { type: 'highpass', f: 2400, vel: 0.22, a: 0.001 });
      thump(t + 0.005, 340, 0.12, 0.05);
      nz(t + 0.08, 0.035, { type: 'highpass', f: 2000, vel: 0.18, a: 0.001 });
    },
  };

  return {
    // 第一次點擊時呼叫：建立聲音環境
    init() {
      if (!ctx && AC) {
        try { build(new AC()); } catch (e) { ctx = null; }
      }
      return !!ctx;
    },
    resume() { if (ctx && ctx.state === 'suspended') ctx.resume(); },
    suspend() { if (ctx && ctx.state === 'running') ctx.suspend(); },
    startMusic() {
      if (!ctx || started) return;
      started = true;
      music.gain.setValueAtTime(LEVEL * duckLevel, ctx.currentTime);
      const url = window.SITE && window.SITE.music;
      if (url) custom(url).catch(() => synth());
      else synth();
    },
    play(name, o) {
      if (!ctx || !on || document.hidden || ctx.state === 'closed' || !FX[name]) return;
      try { FX[name](ctx.currentTime + 0.01, o || {}); } catch (e) { /* 聲音出錯不影響畫面 */ }
    },
    // 讀信的時候把配樂調小
    duck(level) {
      duckLevel = level;
      if (ctx && started) music.gain.setTargetAtTime(LEVEL * level, ctx.currentTime, 0.6);
    },
    isOn: () => on,
    setOn(v) {
      on = v;
      try { localStorage.setItem(KEY, v ? 'on' : 'off'); } catch (e) { /* 同上 */ }
      if (!ctx) return;
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setTargetAtTime(v ? 1 : 0, ctx.currentTime, 0.05);
      if (v) ctx.resume();
    },
    // 測試用：離線算出一段聲音，回傳音量統計（不會出聲）
    async _render(sec = 30) {
      const OC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      const keep = { ctx, master, music, sfx, verb, sfxWet, noise, on };
      const oc = new OC(2, Math.ceil(44100 * sec), 44100);
      on = true;
      build(oc);
      music.gain.value = LEVEL;
      vinyl();
      let at = 0.05;
      for (let b = 0, n = 0; at < sec; b = (b + 1) % 8, n += b === 0 ? 1 : 0, at += BAR) scheduleBar(at, b, n);
      const names = Object.keys(FX);
      names.forEach((k, j) => FX[k](1 + j * 0.9, { big: true, len: 0.6 }));
      const out = await oc.startRendering();
      ({ ctx, master, music, sfx, verb, sfxWet, noise, on } = keep);
      const d = out.getChannelData(0);
      let peak = 0;
      let bad = 0;
      const rms = [];
      for (let s = 0; s < sec; s++) {
        let sum = 0;
        for (let i = s * 44100; i < (s + 1) * 44100 && i < d.length; i++) {
          const v = d[i];
          if (!Number.isFinite(v)) bad++;
          sum += v * v;
          peak = Math.max(peak, Math.abs(v));
        }
        rms.push(Math.round(Math.sqrt(sum / 44100) * 1000) / 1000);
      }
      return { peak: Math.round(peak * 1000) / 1000, bad, rms, sfx: names };
    },
  };
})();
