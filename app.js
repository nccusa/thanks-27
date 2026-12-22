(async () => {
  'use strict';

  const SITE = window.SITE;
  const quiet = { init: () => false, resume() {}, suspend() {}, startMusic() {}, play() {}, duck() {}, isOn: () => false, setOn() {} };
  const Sound = window.Sound || quiet;
  const $ = (s) => document.querySelector(s);
  const stage = $('#stage');
  const deck = $('#deck');
  const barsEl = $('#bars');
  const prevBtn = $('#prevBtn');
  const nextBtn = $('#nextBtn');
  const toastEl = $('#toast');

  const W = 360;      // 設計寬度，每一頁都以 360px 寬排版再等比例縮放
  const CARD_H = 640; // 存成圖片時固定 9:16
  const touch = matchMedia('(pointer: coarse)').matches;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ua = navigator.userAgent;
  const isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isWebKit = isIOS || (/AppleWebKit/.test(ua) && !/Chrome\/|Chromium|Edg\/|OPR\//.test(ua));

  /* ---------- 小工具 ---------- */
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
  const br = (s) => esc(s).replace(/\n/g, '<br>');
  const fmt = (v) => (typeof v === 'number' ? v.toLocaleString('zh-TW') : esc(v));
  // 估算一行字的寬度（以 em 計）：中文 1em，英數約 0.55em
  const ems = (line, latin = 0.55) => [...String(line)].reduce((w, c) => w + (c.codePointAt(0) < 0x2e80 ? latin : 1), 0);
  const widest = (text, latin) => Math.max(1, ...String(text).split('\n').map((l) => ems(l, latin)));
  // 依最長那一行縮小字級，讓長名稱也放得下
  const fit = (text, max, room, latin) => Math.min(max, Math.floor((room / widest(text, latin)) * 10) / 10);
  // 會自動換行的一段字：從大往小試，直到行數 × 行高放得進這個框
  const fitBlock = (text, max, min, w, h, lh) => {
    const lines = String(text).split('\n');
    for (let fs = max; fs > min; fs -= 1) {
      const n = lines.reduce((s, l) => s + Math.max(1, Math.ceil((ems(l) * fs) / w)), 0);
      if (n * fs * lh <= h) return fs;
    }
    return min;
  };
  // Barlow Condensed 的數字約 0.46em 寬，逗號約 0.2em
  const numEms = (v) => [...fmt(v)].reduce((w, c) => w + (c === ',' ? 0.2 : 0.46), 0);
  const fitNum = (v, max, room) => Math.min(max, Math.floor(room / numEms(v)));
  // 兩色疊印：上面一層字，下面一層換色、錯開幾 px，像孔版印刷沒對準
  const ov = (html) => `<span class="ov"><span class="f">${html}</span><span class="b" aria-hidden="true">${html}</span></span>`;
  // 每個元素什麼時候出場（毫秒），寫在 style 的 --t
  const at = (t, more) => `style="--t:${Math.round(t)}ms${more ? `;${more}` : ''}"`;
  // 會從 0 往上跳的數字
  const cnt = (v) => `<span class="cnt">${fmt(v)}</span>`;
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

  /* ---------- 顆粒：大部分透明、少數半透明黑白點的雜訊圖，正常疊上去（存圖也穩） ---------- */
  (() => {
    const size = 160;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(size, size);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const r = Math.random();
      if (r < 0.2) { d[i] = d[i + 1] = d[i + 2] = 0; d[i + 3] = 16 + Math.random() * 20; }
      else if (r < 0.36) { d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = 16 + Math.random() * 22; }
    }
    ctx.putImageData(img, 0, 0);
    document.documentElement.style.setProperty('--grain', `url(${c.toDataURL('image/png')})`);
  })();

  /* ---------- 讀資料：用連結裡的代碼找到加密檔，再用同一個代碼解開 ---------- */
  // 後台的預覽會直接把資料放在 PREVIEW_DATA，不用解密
  const injected = window.PREVIEW_DATA || null;
  const params = new URLSearchParams(location.search);
  // 有些信件程式會把連結後面的標點一起吃進去，先去掉
  const code = (params.get('to') || '').trim().toLowerCase().replace(/[^a-z0-9-]+$/, '');
  const slug = injected ? String(injected._slug || 'card') : code.split('-')[0] || 'card';

  const enc = new TextEncoder();
  const sha = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
  const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const unb64 = (s) => {
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  };
  // 加密檔放在 Google（後台按「產生連結」就會更新）；連不上時再找網站上的備份
  async function fetchSealed(id) {
    let missing = false;
    if (SITE.api) {
      for (let i = 0; i < 3; i++) {
        if (i) await wait(900 * i);
        try {
          const r = await fetch(`${SITE.api}?f=${id}`, { cache: 'no-store', credentials: 'omit' });
          const j = await r.json();
          if (j && j.d) return unb64(j.d);
          if (j && j.error === 'none') { missing = true; break; }
        } catch (e) { /* 再試一次 */ }
      }
    }
    let r;
    try {
      r = await fetch(`data/${id}.bin`, { cache: 'no-cache' });
    } catch (e) {
      throw new Error(missing ? 'broken' : 'network');
    }
    if (r.status === 404) throw new Error(missing || SITE.api ? 'broken' : 'broken');
    if (!r.ok) throw new Error('network');
    return r.arrayBuffer();
  }
  async function open(c) {
    const id = hex(await sha(`nccusa-thanks/id/${c}`)).slice(0, 20);
    const buf = await fetchSealed(id);
    const key = await crypto.subtle.importKey('raw', await sha(`nccusa-thanks/key/${c}`), 'AES-GCM', false, ['decrypt']);
    let plain;
    try {
      plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, key, buf.slice(12));
    } catch (e) {
      throw new Error('broken');
    }
    return JSON.parse(new TextDecoder().decode(plain));
  }

  let U = null;
  let problem = null;
  if (injected) U = injected;
  else if (!/^[a-z0-9]{2,12}-[a-z0-9]{12}$/.test(code)) problem = 'broken';
  else if (!(window.crypto && crypto.subtle)) problem = 'browser';
  else {
    try {
      U = await open(code);
    } catch (e) {
      problem = e.message === 'network' ? 'network' : 'broken';
    }
  }
  if (U && !(Array.isArray(U.pages) && U.pages.length)) { U = null; problem = 'broken'; }
  const loading = document.getElementById('loading');
  if (loading) loading.remove();

  document.title = U && U.title
    ? `寫給${U.title}｜${SITE.org}${SITE.term}`
    : `${SITE.org}${SITE.term}｜這一學期的感謝`;

  /* ---------- 一封信 = 一串頁面 ----------
   * U.pages：[{ id, type, layout, tone, ...欄位 }]，後台（partners/gas/admin.html）排好順序
   *   cover 封面、number 大數字、quote 一句話、photo 照片、list 清單、card 稱號卡、text 文字、letter 信
   * tone 是底色：paper 米色、bulb 黃、hot 橘、ink 黑
   */
  const P = U ? U.pages.filter((p) => p && p.type) : [];
  const listPage = P.find((p) => p.type === 'list');
  const chip = injected ? '<span class="chip">預覽</span>' : SITE.sample && U ? '<span class="chip">範例資料</span>' : '';
  // 大 27：先印第一色，再印第二色、錯開幾 px
  const big27 = (t, rt) => `<div class="big n u" style="--t:${t}ms;--rt:${rt}ms">${ov(esc(SITE.termNo))}</div>`;
  const toNum = (v) => {
    if (typeof v === 'number') return v;
    const t = String(v ?? '').replace(/[,\s]/g, '');
    return /^\d+(\.\d+)?$/.test(t) ? Number(t) : String(v ?? '').trim();
  };
  const has = (v) => v !== undefined && v !== null && String(v).trim() !== '';
  const arr = (v) => (Array.isArray(v) ? v : []);
  const pair = (x) => (x && (has(x.date) || has(x.text)) ? x : null);
  const hint = (t) => `<p class="hint a no-export" ${at(t)}>${touch ? '會自動翻頁<br>按住畫面可以暫停' : '會自動翻頁<br>按 → 跳下一頁'}</p>`;
  // 自己上傳的照片存在 Google 試算表裡，src 是 photo:<id>，畫面做好之後再去拿（見 photoUrl）
  const imgAttr = (src) => (/^photo:[0-9a-f]{10}$/.test(src) ? `data-photo="${src.slice(6)}"` : `src="${esc(src)}" crossorigin="anonymous"`);
  const pic = (src, alt, mono, cls = 'ph') => (src
    ? `<img class="${cls}${mono === true ? ' mono' : mono ? ` ${mono}` : ''}" ${imgAttr(src)} alt="${esc(alt || '')}" decoding="async">`
    : '<i class="ph empty"></i>');
  // 一個字一個字印上去
  const inkLines = (lines, t0, cues, step = 120) => {
    let t = t0;
    const html = lines.map((line) => [...line].map((ch) => {
      const h = `<span class="ch" ${at(t)}>${esc(ch)}</span>`;
      cues.push([t + 40, 'ink']);
      t += step;
      return h;
    }).join('')).join('<br>');
    return { html, t };
  };

  /* 0 開場：拆信後先一張片頭 */
  const intro = (p) => {
    const lines = String(p.title || '這一學期的感謝').split('\n').filter(Boolean).slice(0, 3);
    const to = String(p.to || U.title || '').trim();
    const cues = [[300, 'pen', { len: 0.9 }]];
    const { html, t } = inkLines(lines, 900, cues, 150);
    const fs = fit(lines.join('\n'), 52, 282);
    const tSub = t + 350;
    const t27 = tSub + 900;
    cues.push([tSub, 'chime'], [t27 + 380, 'stamp', { big: true }], [t27 + 380, 'shake', 0.9], [t27 + 380, 'burst', '.big', ['var(--fg)', 'var(--hi)']], [t27 + 700, 'sparkle']);
    return {
      cues,
      end: t27 + 1300,
      dur: t27 + 4200,
      html: `
      <div class="pad">
        <i class="rule r1" ${at(300)}></i>
        ${to ? `<p class="dedi a" data-f="to" ${at(500)}>獻給 ${esc(to)}</p>` : ''}
        <h1 class="ttl" data-f="title" style="font-size:${fs}px" aria-label="${esc(lines.join(' '))}">${html}</h1>
        <p class="sub a" ${at(tSub)}><span class="d">${esc(SITE.semester)}</span>${esc(SITE.org)}${esc(SITE.term)}</p>
        <i class="rule r2" ${at(tSub + 200)}></i>
        ${big27(t27, t27 + 520)}
        <p class="foot a" ${at(t27 + 900)}>${esc(SITE.year)}.12</p>
      </div>`,
    };
  };

  /* 1 封面 */
  const cover = (p) => {
    const lines = arr(p.lines).map((x) => String(x).trim()).filter(Boolean).slice(0, 3);
    if (!lines.length) lines.push(U.title || SITE.org);
    const cues = [];
    const lay = p.layout || 'stamp';
    const sem = `<div class="sem a" ${at(200)}><span class="n">${esc(SITE.semester)}</span><small>這學期，給</small></div>`;
    const top = '<div class="top a"><span>' + esc(SITE.org) + `</span><span class="d">${esc(SITE.year)}</span></div>`;
    if (lay === 'type') {
      const { html, t } = inkLines(lines, 500, cues, 110);
      const fs = fit(lines.join('\n'), 66, 300);
      const tBar = t + 200;
      const t27 = tBar + 500;
      const tStk = t27 + 900;
      cues.push([tBar, 'pen', { len: 0.5 }], [t27 + 380, 'stamp', { big: true }], [t27 + 380, 'shake', 0.8],
        [t27 + 380, 'burst', '.big', ['var(--fg)', 'var(--hi)']], [tStk + 160, 'stamp', { soft: true }]);
      return {
        cues,
        end: tStk + 900,
        dur: tStk + 5200,
        html: `
        <div class="pad">
          ${top}${sem}
          <h1 class="hz" data-f="lines" style="font-size:${fs}px" aria-label="${esc(lines.join(' '))}">${html}</h1>
          <i class="bar wipe" ${at(tBar, '--d:.6s')}></i>
          ${hint(tStk + 700)}
          ${big27(t27, t27 + 520)}
          <div class="sticker s-ink" style="--r:10deg;--t:${tStk}ms">${esc(SITE.term)}<br>學生會</div>
        </div>`,
      };
    }
    if (lay === 'photo') {
      const mono = p.color === 'color' ? '' : p.color === 'riso' ? 'riso' : 'mono';
      const { html, t } = inkLines(lines, 1300, cues, 110);
      const fs = fit(lines.join('\n'), 46, 300);
      const tStk = t + 400;
      cues.unshift([0, 'shutter']);
      cues.push([tStk + 160, 'stamp'], [tStk + 160, 'shake', 0.5]);
      return {
        cues,
        end: tStk + 900,
        dur: tStk + 5600,
        html: `
        <div class="cphw" data-f="img">${pic(p.src, p.alt, mono)}${mono === 'mono' ? '<i class="dots"></i>' : ''}<i class="shade"></i></div>
        <div class="ctop a"><span>${esc(SITE.org)}</span><span class="d">${esc(SITE.year)}</span></div>
        <div class="cbody">
          ${sem.replace('class="sem a"', 'class="sem a"')}
          <h1 class="hz" data-f="lines" style="font-size:${fs}px" aria-label="${esc(lines.join(' '))}">${html}</h1>
        </div>
        ${hint(tStk + 700).replace('class="hint', 'class="hint ph-hint')}
        <div class="sticker s-hot" style="--r:-10deg;--t:${tStk}ms">${esc(SITE.term)}<br>學生會</div>`,
      };
    }
    const { html, t } = inkLines(lines, 450, cues);
    const t27 = t + 250;
    const tReg = t27 + 900;
    const tStk = t27 + 1450;
    cues.push(
      [t27 + 380, 'stamp', { big: true }], [t27 + 380, 'shake', 1], [t27 + 380, 'burst', '.big', ['var(--fg)', 'var(--hi)']],
      [tReg + 240, 'stamp'], [tReg + 240, 'shake', 0.5],
      [tStk + 160, 'stamp', { soft: true }], [tStk + 160, 'shake', 0.4],
    );
    const maxLen = Math.max(1, ...lines.map((l) => ems(l, 0.55)));
    return {
      cues,
      end: tStk + 900,
      dur: tStk + 5200,
      html: `
      <div class="pad">
        ${top}${sem}
        <h1 class="vert" data-f="lines" data-n="${lines.length}" data-w="${maxLen}" aria-label="${esc(lines.join(' '))}">${html}</h1>
        ${hint(tStk + 700)}
        ${big27(t27, tReg)}
        <div class="sticker s-hot" style="--r:-12deg;--t:${tStk}ms">${esc(SITE.term)}<br>學生會</div>
      </div>`,
    };
  };

  /* 2 大數字 */
  const number = (s) => {
    const value = toNum(s.value);
    const from = pair(s.from);
    const to = pair(s.to);
    const lay = s.layout || 'steps';
    const arrow = lay === 'arrow' && !!(from && to);
    const max = arrow ? 280 : 236;
    const unitW = ems(s.unit || '') * 54 + 6;
    // 位數多的時候，單位放到數字下面，數字才不會被擠得太小
    const inline = fitNum(value, max, 300 - unitW);
    const full = fitNum(value, max, 300);
    const stack = full > inline * 1.25;
    const fs = stack ? full : inline;
    const num = isNum(value);
    const cues = [];
    const tN = arrow ? 1000 : 500;
    const run = arrow ? 1700 : 1400;
    const tLand = tN + run;
    if (num) cues.push([tN, 'count', '.big .n', run]);
    cues.push([tLand, 'stamp', { big: true }], [tLand, 'shake', 1], [tLand, 'burst', '.big .n', ['var(--fg)', 'var(--hi)']]);
    // 「畫個圈」：數字落地之後，用筆在數字外面畫一圈
    const ring = lay === 'ring';
    if (ring) cues.push([tLand + 300, 'pen', { len: 0.9 }]);
    const ringSvg = ring
      ? `<svg class="ring wipe" viewBox="0 0 100 100" preserveAspectRatio="none" style="--t:${tLand + 300}ms;--d:900ms;width:${Math.round(fs * numEms(value)) + 48}px;height:${Math.round(fs * 0.8) + 44}px" aria-hidden="true"><path vector-effect="non-scaling-stroke" d="M58 7 C 16 3, 3 38, 10 62 C 19 92, 84 98, 96 60 C 104 30, 82 6, 44 11"/></svg>`
      : '';
    const big = `
      <div class="big${stack ? ' stack' : ''}" data-f="value">
        ${ringSvg}
        <span class="n u" style="--t:${tN}ms;--rt:${tLand}ms;font-size:${fs}px"${num ? ` data-to="${value}"` : ''}>${ov(num ? cnt(value) : fmt(value))}</span>
        <span class="unit sp" ${at(tLand)}>${esc(s.unit)}</span>
      </div>`;
    if (arrow) {
      cues.push([500, 'ink'], [tN + 50, 'pen', { len: run / 1000 }]);
      return {
        cues,
        end: tLand + 900,
        dur: tLand + 5800,
        html: `
        <div class="pad is-arrow">
          <p class="t a" data-f="title">${br(s.title)}</p>
          ${big}
          <div class="from a" data-f="from" ${at(500)}><span class="d">${esc(from.date)}</span>${esc(from.text)}</div>
          <svg class="scrib wipe" ${at(tN + 50, `--d:${run}ms`)} viewBox="0 0 200 110" aria-hidden="true"><path d="M6 14 C 40 70, 110 96, 178 88"/><path d="M162 74 L 180 88 L 160 100"/></svg>
          <div class="to a" data-f="to" ${at(tLand + 150)}><span class="d">${esc(to.date)}</span>${esc(to.text)}</div>
        </div>`,
      };
    }
    const steps = lay === 'steps' ? arr(s.steps).map(pair).filter(Boolean).slice(0, 4) : [];
    let t = tLand + (s.text ? 500 : 300);
    const rows = steps.map((x) => {
      const h = `<li class="a" ${at(t)}><span class="d">${esc(x.date)}</span><span>${esc(x.text)}</span></li>`;
      cues.push([t + 30, 'ink']);
      t += 280;
      return h;
    }).join('');
    return {
      cues,
      end: t + 800,
      dur: t + 5600,
      html: `
      <div class="pad is-steps">
        <p class="t a" data-f="title">${br(s.title)}</p>
        ${big}
        ${s.text ? `<p class="sub a" data-f="text" ${at(tLand + 250)}>${br(s.text)}</p>` : ''}
        <ul class="rows" data-f="steps">${rows}</ul>
      </div>`,
    };
  };

  /* 3 一句話 */
  const quote = (m) => {
    const text = String(m.text || '');
    const lines = text.split('\n');
    const flat = lines.join('');
    // 12 個字以內、而且沒有英數字（例如 21:30、IKEA）才直排；英數字直排會整個躺倒，很難讀
    const vertical = m.dir !== 'h' && [...flat].length <= 12 && !/[\x21-\x7e]/.test(flat);
    const maxLen = Math.max(1, ...lines.map((l) => [...l].length));
    const size = vertical
      ? Math.min(58, Math.floor(370 / (maxLen * 1.04)), Math.floor(196 / (lines.length * 1.12)))
      : fitBlock(text, 40, 20, 300, 220, 1.32);
    const sticker = (m.layout || 'quote') !== 'detail';
    const cues = sticker ? [[560, 'stamp', { soft: true }]] : [];
    let t = 900;
    cues.push([t, 'chime']);
    // 一行一行慢慢寫出來
    const lns = lines.map((l) => {
      const h = `<span class="ln" ${at(t, `--d:${vertical ? 1100 : 900}ms`)}>${esc(l) || '&nbsp;'}</span>`;
      t += vertical ? 850 : 750;
      return h;
    }).join('');
    const who = String(m.who || '').split(/｜|，/).filter(Boolean);
    const after = pair(m.after);
    const tWho = t + 350;
    const tAfter = tWho + 700;
    const end = (after ? tAfter : tWho) + 900;
    return {
      cues,
      end,
      dur: end + Math.max(4200, [...flat].length * 160),
      html: `
      <div class="pad ${vertical ? 'is-vert' : 'is-hor'}">
        ${sticker ? `<div class="sticker s-hot" style="--r:10deg;--t:400ms">${esc(m.sticker || '原話')}</div>` : ''}
        <blockquote class="q ${vertical ? 'vert' : 'hor'}" data-f="text" style="font-size:${size}px">${lns}</blockquote>
        <div class="foot">
          ${who.length ? `<p class="who a" data-f="who" ${at(tWho)}>${who.map((x) => `<span>${esc(x)}</span>`).join('')}</p>` : ''}
          ${after ? `<div class="after a" data-f="after" ${at(tAfter)}><span class="d">${esc(after.date)}</span><p>${br(after.text)}</p></div>` : ''}
        </div>
      </div>`,
    };
  };

  /* 4 照片 */
  const photo = (p) => {
    const lay = p.layout || 'top';
    const mono = p.color === 'color' ? '' : p.color === 'riso' ? 'riso' : 'mono';
    const dots = mono === 'mono';
    const imgs = arr(p.imgs).filter((x) => x && x.src);
    const value = has(p.value) ? toNum(p.value) : null;
    const num = isNum(value);
    const framed = lay === 'frame' || lay === 'duo';
    const cues = [[0, 'shutter']];
    const tN = framed ? 1500 : 1100;
    const run = 1500;
    let tText = framed ? 1300 : 900;
    if (framed) cues.push([420, 'stamp', { soft: true }]);
    if (lay === 'duo') cues.push([980, 'shutter'], [1160, 'stamp', { soft: true }]);
    if (value !== null) {
      tText = tN + run + 150;
      if (num) cues.push([tN, 'count', '.k .n', run]);
      cues.push([tN + run, 'stamp']);
    }
    const end = tText + 1500;
    const kRoom = lay === 'full' ? 300 : 300;
    const k = value !== null
      ? `<div class="k a" data-f="value" ${at(tN)}><span class="n" style="font-size:${fitNum(value, framed ? 84 : 104, kRoom - ems(p.unit || '') * 15 - 8)}px"${num ? ` data-to="${value}"` : ''}>${num ? cnt(value) : fmt(value)}</span>${p.unit ? `<span class="unit">${esc(p.unit)}</span>` : ''}</div>`
      : '';
    const body = `
      <div class="body">
        ${k}
        ${p.title ? `<h3 class="a" data-f="title" ${at(tText)}>${br(p.title)}</h3>` : ''}
        ${p.date ? `<p class="d a" data-f="date" ${at(tText + 200)}>${esc(p.date)}</p>` : ''}
      </div>`;
    const cap = p.caption ? `<figcaption class="a" data-f="caption" ${at(tText + 500)}>${esc(p.caption)}</figcaption>` : '';
    const one = imgs[0] || {};
    let html;
    if (lay === 'full') {
      html = `<div class="phw" data-f="img">${pic(one.src, one.alt, mono)}${dots ? '<i class="dots"></i>' : ''}<i class="shade"></i></div>${body}${cap}`;
    } else if (lay === 'frame') {
      html = `
        <div class="frame pf" data-f="img" style="--r:-2.5deg;--t:200ms"><i class="tape"></i><div class="fw">${pic(one.src, one.alt, mono)}</div></div>
        ${body}${cap}`;
    } else if (lay === 'duo') {
      const two = imgs[1] || {};
      html = `
        <div class="frame f1 pf" data-f="img" style="--r:-5deg;--t:200ms"><div class="fw">${pic(one.src, one.alt, mono)}</div></div>
        <div class="frame f2 pf" data-f="img" style="--r:4deg;--t:760ms"><i class="tape"></i><div class="fw">${pic(two.src, two.alt, mono)}</div></div>
        ${body}${cap}`;
    } else {
      html = `<div class="phw" data-f="img">${pic(one.src, one.alt, mono)}${dots ? '<i class="dots"></i>' : ''}</div>${body}${cap}`;
    }
    return { cues, end, dur: end + 4500, html };
  };

  /* 5 清單 */
  const list = (p) => {
    const items = arr(p.items).filter((x) => x && has(x.text));
    const shown = items.slice(0, 7);
    const done = items.filter((x) => x.status === '已完成' || x.done).length;
    const hasSum = has(p.sumValue);
    const total = hasSum ? toNum(p.sumValue) : items.length;
    let note = p.sumText;
    if (!note) {
      if (done === items.length) note = '件事\n都已完成';
      else if (done > 0) note = `件事\n已完成 ${done} 件`;
      else note = '件事\n都還在進行';
    }
    // 只有一兩件事時，底下的大數字會顯得很空，就不放
    const showSum = p.sum !== false && (hasSum || items.length >= 3);
    const cues = [];
    let t = 500;
    const rows = shown.map((x) => {
      const ok = x.status === '已完成' || x.done;
      cues.push([t + 30, 'ink']);
      if (x.status) cues.push([t + 330, 'stamp', { soft: !ok }]);
      const h = `
        <li class="a" ${at(t)}>
          <span class="d">${esc(x.date)}</span>
          <span>${esc(x.text)}</span>
          ${x.status ? `<span class="st${ok ? ' done' : ''}" ${at(t + 280)}>${esc(x.status)}</span>` : '<span></span>'}
        </li>`;
      t += 420;
      return h;
    }).join('');
    const tSum = t + 350;
    const num = isNum(total);
    if (showSum) {
      if (num) cues.push([tSum + 200, 'count', '.sum .n', 900]);
      cues.push([tSum + 1100, 'stamp'], [tSum + 1100, 'shake', 0.5], [tSum + 1100, 'burst', '.sum .n', ['var(--hi)', 'var(--fg)']]);
    }
    const end = (showSum ? tSum + 1100 : t) + 900;
    return {
      cues,
      end,
      dur: end + 5000,
      html: `
      <div class="pad">
        <div class="h2 a" data-f="title">${esc(p.title || '這學期一起做的事')}</div>
        <ul class="rows" data-f="items">${rows}</ul>
        ${showSum ? `<div class="sum a" data-f="sum" ${at(tSum)}><span class="n"${num ? ` data-to="${total}"` : ''}>${num ? cnt(total) : fmt(total)}</span><p>${br(note)}</p></div>` : ''}
      </div>`,
    };
  };

  /* 6 稱號卡 */
  const card = (c) => {
    let stats = arr(c.stats).filter((s) => s && has(s.value)).slice(0, 3).map((s) => ({ value: toNum(s.value), label: s.label || '' }));
    const li = listPage ? arr(listPage.items).filter((x) => x && has(x.text)) : [];
    if (!stats.length && li.length && c.autoStats !== false) {
      const done = li.filter((x) => x.status === '已完成' || x.done).length;
      stats = [{ value: li.length, label: '件事\n這學期一起做的' }];
      if (done) stats.push({ value: done, label: '件\n已完成' });
    }
    const colW = stats.length ? 306 / stats.length - 16 : 0;
    const people = arr(c.people).filter(Boolean);
    const title = c.title || U.title || SITE.org;
    const sticker = c.sticker ?? `${SITE.semester}\n一起做的`;
    const cues = [];
    // 稱號一行一行出來，再用螢光筆畫過去
    let t = 450;
    const ttl = String(title).split('\n').map((l) => {
      const h = `<span class="hl a" ${at(t)}><i class="mk" ${at(t + 320)}></i>${esc(l)}</span>`;
      cues.push([t + 320, 'marker', { len: 0.45 }]);
      t += 520;
      return h;
    }).join('<br>');
    const tPeople = t + 100;
    const tStats = tPeople + (people.length ? 450 : 0);
    const statHtml = stats.map((s, k) => {
      const fs = fitNum(s.value, 52, colW);
      const num = isNum(s.value);
      if (num) cues.push([tStats + 300, 'count', `.stats > div:nth-child(${k + 1}) .n`, 900]);
      // 第一個數字用手畫的圈圈起來；位數多時自動拉成橢圓
      const ring = k === 0
        ? `<svg class="ring wipe" viewBox="0 0 100 100" preserveAspectRatio="none" style="--t:${tStats + 500}ms;--d:900ms;width:${Math.round(fs * numEms(s.value)) + 30}px;height:${Math.round(fs * 0.9) + 30}px" aria-hidden="true"><path vector-effect="non-scaling-stroke" d="M58 7 C 16 3, 3 38, 10 62 C 19 92, 84 98, 96 60 C 104 30, 82 6, 44 11"/></svg>`
        : '';
      return `<div>${ring}<span class="n" style="font-size:${fs}px"${num ? ` data-to="${s.value}"` : ''}>${num ? cnt(s.value) : fmt(s.value)}</span><small>${br(s.label)}</small></div>`;
    }).join('');
    if (stats.length) cues.push([tStats + 500, 'pen', { len: 0.9 }]);
    const tStk = tStats + (stats.length ? 1500 : 200);
    if (sticker) cues.push([tStk + 160, 'stamp'], [tStk + 160, 'shake', 0.6]);
    cues.push([tStk + 120, 'confetti', 'rain']);
    const end = tStk + 1200;
    return {
      cues,
      end,
      dur: end + 6000,
      html: `
      <div class="pad">
        <div class="k a" data-f="lead">${esc(c.lead || `${SITE.org} × ${U.title || ''}`)}</div>
        ${sticker ? `<div class="sticker s-hot" data-f="sticker" style="--r:12deg;--t:${tStk}ms">${br(sticker)}</div>` : ''}
        <h2 class="ttl" data-f="title" style="font-size:${fit(title, 56, 286)}px">${ttl}</h2>
        ${people.length ? `
          <p class="people a" data-f="people" ${at(tPeople)}>${people.map((x, k) => `<span>${esc(x)}${k < people.length - 1 ? '、' : ''}</span>`).join('')}</p>` : ''}
        ${stats.length ? `<div class="stats a" data-f="stats" style="--t:${tStats}ms;--cols:${stats.length}">${statHtml}</div>` : ''}
        <div class="brand a" ${at(tStk + 500)}><span>${esc(SITE.org)} ${esc(SITE.term)}｜<span class="d">${esc(SITE.semester)}</span></span><button class="save no-export" data-act="share">存成圖片</button></div>
      </div>`,
    };
  };

  /* 7 文字：自由寫一段 */
  const textPage = (p) => {
    const lay = p.layout || 'big';
    const title = String(p.title || '');
    const text = String(p.text || '');
    const cues = [];
    const kick = p.kicker ? `<div class="kk a" data-f="kicker" ${at(250)}><span>${esc(p.kicker)}</span></div>` : '';
    if (lay === 'note') {
      const tNote = 450;
      cues.push([tNote + 200, 'paper']);
      let t = tNote + 700;
      const paras = text.split(/\n{2,}/).filter(Boolean);
      const fs = fitBlock(`${title}\n${text}`, 19, 13.5, 252, 360, 1.85);
      const body = paras.map((x) => { const h = `<p class="a" ${at(t)}>${br(x)}</p>`; t += 450; cues.push([t - 400, 'pen', { len: 0.5 }]); return h; }).join('');
      return {
        cues,
        end: t + 700,
        dur: t + 5200,
        html: `
        <div class="pad">
          ${kick}
          <div class="note pf" style="--r:-1.6deg;--t:${tNote}ms;--nf:${fs}px"><i class="tape"></i>
            ${title ? `<h3 class="a" data-f="title" ${at(tNote + 400)}>${br(title)}</h3>` : ''}
            <div class="nb" data-f="text">${body}</div>
          </div>
        </div>`,
      };
    }
    if (lay === 'poster') {
      // 直排海報：標題直排在右邊，一行一行落下來；內文小小的在左下
      const lines = title.split('\n').filter(Boolean).slice(0, 3);
      if (!lines.length) lines.push(' ');
      const maxLen = Math.max(1, ...lines.map((l) => [...l].length));
      const fs = Math.max(22, Math.min(62, Math.floor(420 / (maxLen * 1.06)), Math.floor(236 / (lines.length * 1.15))));
      let t = 500;
      const lns = lines.map((l) => { const h = `<span class="ln" ${at(t, '--d:1100ms')}>${esc(l) || '&nbsp;'}</span>`; cues.push([t + 80, 'ink']); t += 850; return h; }).join('');
      cues.push([450, 'chime']);
      const tText = t + 300;
      cues.push([tText - 100, 'pen', { len: 0.4 }]);
      return {
        cues,
        end: tText + 1200,
        dur: tText + Math.max(5200, [...title, ...text].length * 120),
        html: `
        <div class="pad">
          ${kick}
          <h2 class="vp" data-f="title" style="font-size:${fs}px">${lns}</h2>
          <i class="bar vbar wipe" ${at(tText - 150, '--d:.5s')}></i>
          ${text ? `<p class="vtx a" data-f="text" ${at(tText)}>${br(text)}</p>` : ''}
        </div>`,
      };
    }
    if (lay === 'center') {
      const fs = fitBlock(title, 44, 22, 300, 260, 1.34);
      let t = 600;
      const lns = title.split('\n').map((l) => { const h = `<span class="ln" ${at(t, '--d:900ms')}>${esc(l) || '&nbsp;'}</span>`; t += 700; return h; }).join('');
      cues.push([600, 'chime']);
      const tText = t + 300;
      return {
        cues,
        end: tText + 1200,
        dur: tText + Math.max(5200, [...title, ...text].length * 120),
        html: `
        <div class="pad">
          ${kick}
          <div class="mid">
            <h2 class="cq" data-f="title" style="font-size:${fs}px">${lns}</h2>
            ${text ? `<p class="tx a" data-f="text" ${at(tText)}>${br(text)}</p>` : ''}
          </div>
        </div>`,
      };
    }
    const fs = fit(title || ' ', 46, 300);
    let t = 450;
    const ttl = title.split('\n').map((l) => { const h = `<span class="tl a" ${at(t)}>${esc(l) || '&nbsp;'}</span>`; cues.push([t + 60, 'ink']); t += 380; return h; }).join('');
    const tText = t + 300;
    const room = 470 - (p.kicker ? 40 : 0) - title.split('\n').length * fs * 1.2;
    const tfs = fitBlock(text, 17, 13, 306, Math.max(120, room), 1.8);
    cues.push([tText - 120, 'pen', { len: 0.4 }]);
    return {
      cues,
      end: tText + 1300,
      dur: tText + Math.max(5000, [...text].length * 90),
      html: `
      <div class="pad">
        ${kick}
        <h2 class="tt" data-f="title" style="font-size:${fs}px">${ttl}</h2>
        <i class="bar wipe" ${at(tText - 150, '--d:.5s')}></i>
        ${text ? `<p class="tx a" data-f="text" style="font-size:${tfs}px" ${at(tText)}>${br(text)}</p>` : ''}
      </div>`,
    };
  };

  /* 9 收據：像便利商店的熱感紙，一條一條印出來 */
  const receipt = (p) => {
    const items = arr(p.items).filter((x) => x && has(x.text)).slice(0, 8);
    const qtys = items.map((x) => toNum(x.date));
    const allNum = items.length > 0 && qtys.every(isNum);
    const total = allNum ? qtys.reduce((a, b) => a + b, 0) : items.length;
    const cues = [[250, 'paper']];
    let t = 700;
    const rows = items.map((x, k) => {
      cues.push([t, 'tick', { soft: true }]);
      const h = `<li class="a" ${at(t, '--d:.35s')}><span class="no">${String(k + 1).padStart(2, '0')}</span><span class="it">${esc(x.text)}</span><i></i><b>${has(x.date) ? esc(x.date) : '✓'}</b></li>`;
      t += 300;
      return h;
    }).join('');
    const tSum = t + 200;
    cues.push([tSum + 150, 'count', '.rc-sum .n', 700], [tSum + 900, 'pen', { len: 0.5 }]);
    const tStamp = tSum + 1500;
    cues.push([tStamp + 160, 'stamp', { big: true }], [tStamp + 160, 'shake', 0.7]);
    // 下緣撕成鋸齒
    const teeth = 22;
    const zig = Array.from({ length: teeth * 2 + 1 }, (_, i) => `${(100 - (i / (teeth * 2)) * 100).toFixed(2)}% ${i % 2 ? 'calc(100% - 7px)' : '100%'}`).join(',');
    return {
      cues,
      end: tStamp + 1200,
      dur: tStamp + 5600,
      html: `
      <div class="pad">
        <div class="rc pf" data-f="title" style="--r:-1.4deg;--t:300ms;clip-path:polygon(0 0,100% 0,${zig})">
          <div class="rc-h a" ${at(450)}><b>${esc(SITE.org)} ${esc(SITE.term)}</b><span><span class="d">${esc(SITE.semester)}</span> 收據</span></div>
          <p class="rc-t a" ${at(550)}>${br(p.title || `這學期跟${U.title || '您'}一起`)}</p>
          <ul class="rc-rows" data-f="items">${rows}</ul>
          <div class="rc-sum a" data-f="sumText" ${at(tSum)}><span>${esc(p.sumText || (allNum ? '合計' : '合計'))}</span><b><span class="n" data-to="${total}">${cnt(total)}</span>${esc(allNum ? (p.unit || '次') : '件')}</b></div>
          <div class="rc-pay a" ${at(tSum + 700)}><span>備註</span><b>${esc(p.pay || '這些我們都記著')}</b></div>
          <i class="rc-bar wipe" ${at(tSum + 900, '--d:.6s')}></i>
          <p class="rc-f a" data-f="foot" ${at(tSum + 1100)}>${br(p.foot || `${esc(SITE.year)}.12　謝謝，下學期見`)}</p>
          <div class="sticker s-hot rc-stamp" data-f="stamp" style="--r:-14deg;--t:${tStamp}ms">${br(p.stamp || '已收到\n心意')}</div>
        </div>
      </div>`,
    };
  };

  /* 10 票根：一張入場券，打個洞就算入場 */
  const ticket = (p) => {
    const event = String(p.title || '這一學期').trim();
    const lines = event.split('\n').filter(Boolean).slice(0, 2);
    const fs = fit(lines.join('\n'), 36, 196);
    const cues = [[300, 'slide']];
    let t = 700;
    const ttl = lines.map((l) => { const h = `<span class="a" ${at(t)}>${esc(l)}</span>`; cues.push([t + 60, 'ink']); t += 300; return h; }).join('<br>');
    const tMeta = t + 150;
    const tPunch = tMeta + 1100;
    cues.push([tPunch, 'stamp', { big: true }], [tPunch, 'shake', 0.8], [tPunch + 500, 'peel'], [tPunch + 900, 'sparkle']);
    const tNote = tPunch + 1200;
    return {
      cues,
      end: tNote + 900,
      dur: tNote + 5200,
      html: `
      <div class="pad">
        <div class="kk a" ${at(250)}><span>${esc(p.kicker || '入場券')}</span></div>
        <div class="tk pf" style="--r:-3deg;--t:300ms">
          <div class="tk-main">
            <p class="tk-org a" ${at(600)}>${esc(SITE.org)} ${esc(SITE.term)}　<span class="d">${esc(SITE.semester)}</span></p>
            <h2 class="tk-t" data-f="title" style="font-size:${fs}px">${ttl}</h2>
            <div class="tk-meta a" data-f="date" ${at(tMeta)}>
              ${has(p.date) ? `<div><small>日期</small><span class="d">${esc(p.date)}</span></div>` : ''}
              ${has(p.place) ? `<div><small>地點</small><span>${esc(p.place)}</span></div>` : ''}
              <div><small>座位</small><span class="d">${esc(p.seat || '永久保留')}</span></div>
            </div>
          </div>
          <div class="tk-stub">
            <span class="tk-no d">NO.${esc(String(p.no || '27'))}</span>
            <span class="tk-one">${esc(p.stub || '一位')}</span>
            <i class="tk-hole" ${at(tPunch)}></i>
          </div>
          <div class="sticker s-hot tk-in" data-f="stamp" style="--r:-16deg;--t:${tPunch + 500}ms">${br(p.stamp || '已入場')}</div>
        </div>
        ${has(p.note) ? `<p class="tk-note a" data-f="note" ${at(tNote)}>${br(p.note)}</p>` : ''}
      </div>`,
    };
  };

  /* 11 集章卡：一起做過的事，一件蓋一個章 */
  const stamps = (p) => {
    const items = arr(p.items).filter((x) => x && has(x.text)).slice(0, 9);
    const slots = Math.min(9, Math.max(toNum(p.slots) || 0, items.length, 6, Math.ceil(items.length / 3) * 3));
    const full = items.length >= slots;
    const cues = [];
    let t = 800;
    const cells = Array.from({ length: slots }, (_, k) => {
      const x = items[k];
      if (!x) return `<div class="sp"><span class="d">${k + 1}</span></div>`;
      const text = String(x.text).trim();
      const fsz = Math.min(17, Math.floor(62 / Math.max(2, [...text].length > 4 ? Math.ceil([...text].length / 2) : [...text].length)));
      cues.push([t + 120, 'stamp', { soft: k % 3 !== 2 }], [t + 120, 'shake', 0.35]);
      const h = `<div class="sp on" ${at(t, `--r:${((k * 7) % 11) - 5}deg`)}><b style="font-size:${fsz}px">${esc(text)}</b>${has(x.date) ? `<small class="d">${esc(x.date)}</small>` : ''}</div>`;
      t += 430;
      return h;
    }).join('');
    const tSum = t + 200;
    cues.push([tSum + 100, 'count', '.sc-n .n', 600]);
    const tStk = tSum + 900;
    if (full) cues.push([tStk + 160, 'stamp', { big: true }], [tStk + 160, 'shake', 0.8], [tStk + 200, 'confetti', 'pop']);
    else cues.push([tStk, 'chime']);
    return {
      cues,
      end: tStk + 1100,
      dur: tStk + 5400,
      html: `
      <div class="pad">
        <div class="kk a" ${at(250)}><span>${esc(p.kicker || '集章卡')}</span></div>
        <h2 class="sc-t a" data-f="title" ${at(400)}>${br(p.title || `${SITE.semester} 跟${U.title || '您'}一起的`)}</h2>
        <div class="sc-grid" data-f="items">${cells}</div>
        <div class="sc-foot">
          <div class="sc-n a" ${at(tSum)}><span class="n" data-to="${items.length}">${cnt(items.length)}</span><span class="of d">／${slots}</span></div>
          <p class="a" data-f="foot" ${at(tSum + 300)}>${br(p.foot || (full ? '集滿了。下學期再開一張。' : '還有空格，下學期繼續。'))}</p>
        </div>
        ${full ? `<div class="sticker s-hot sc-full" style="--r:14deg;--t:${tStk}ms">集滿</div>` : ''}
      </div>`,
    };
  };

  /* 12 月曆：這學期哪幾天有一起做事，一天一個圈 */
  const calendar = (p) => {
    const year = Number(SITE.year) || new Date().getFullYear();
    const raw = String(p.dates || '').split(/[\n,，、;；\s]+/).map((s) => s.trim()).filter(Boolean);
    const marks = new Map();
    for (const s of raw) {
      const m = s.match(/^(\d{1,2})\s*[./月]\s*(\d{1,2})\s*日?$/);
      if (!m) continue;
      const mo = Number(m[1]); const d = Number(m[2]);
      if (mo < 1 || mo > 12 || d < 1 || d > 31) continue;
      if (!marks.has(mo)) marks.set(mo, new Set());
      marks.get(mo).add(d);
    }
    const months = arr(p.months).map(Number).filter((m) => m >= 1 && m <= 12).slice(0, 4);
    const show = months.length ? months : [9, 10, 11, 12];
    const cues = [];
    let t = 1000;
    let n = 0;
    const grids = show.map((mo, k) => {
      const y = mo < 8 ? year + 1 : year; // 下學期的月份算隔年
      const first = new Date(y, mo - 1, 1).getDay();
      const days = new Date(y, mo, 0).getDate();
      const set = marks.get(mo) || new Set();
      const cells = [];
      for (let i = 0; i < first; i++) cells.push('<i></i>');
      for (let d = 1; d <= days; d++) {
        if (set.has(d)) { n++; cues.push([t + 80, 'ink']); cells.push(`<i class="on" ${at(t)}>${d}</i>`); t += 170; }
        else cells.push(`<i>${d}</i>`);
      }
      return `<div class="cm a" ${at(450 + k * 120)}><b class="d">${mo}<small>月</small></b><div class="cg">${cells.join('')}</div></div>`;
    }).join('');
    const tSum = t + 300;
    cues.push([tSum + 150, 'count', '.cl-sum .n', 800], [tSum + 950, 'stamp'], [tSum + 950, 'shake', 0.5], [tSum + 950, 'burst', '.cl-sum .n', ['var(--fg)', 'var(--hi)']]);
    return {
      cues,
      end: tSum + 1500,
      dur: tSum + 5400,
      html: `
      <div class="pad">
        <div class="kk a" ${at(250)}><span>${esc(p.kicker || `${SITE.semester} 行事曆`)}</span></div>
        <h2 class="cl-t a" data-f="title" ${at(380)}>${br(p.title || '有一起做事的日子')}</h2>
        <div class="cl-grid" data-f="dates">${grids}</div>
        <div class="cl-sum a" ${at(tSum)}><span class="n" data-to="${n}">${cnt(n)}</span><p data-f="note">${br(p.note || '天\n圈起來的都是')}</p></div>
      </div>`,
    };
  };

  /* 13 關鍵字：幾個詞散著蓋上去，像傳單 */
  const words = (p) => {
    const ws = String(p.words || '').split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 9);
    // 九個固定位置（左、上、角度、最大字級），依序填
    const SLOTS = [[0, 30, -4, 58], [118, 128, 3, 40], [8, 206, -2, 50], [146, 292, 5, 36], [0, 352, -6, 54], [126, 436, 2, 40], [18, 506, -3, 34], [176, 22, 7, 30], [186, 384, -9, 30]];
    const cues = [];
    let t = 600;
    const html = ws.map((w, k) => {
      const [x, y, r, max] = SLOTS[k];
      const fs = Math.min(max, Math.floor(300 / Math.max(1, ems(w) * 1.08)));
      const alt = k % 3 === 1;
      cues.push([t + 120, 'stamp', { soft: alt }], [t + 120, 'shake', alt ? 0.25 : 0.45]);
      const h = `<span class="wd${alt ? ' alt' : ''}" ${at(t, `left:${x}px;top:${y}px;--r:${r}deg;font-size:${fs}px`)}>${alt ? esc(w) : ov(esc(w))}</span>`;
      t += 520;
      return h;
    }).join('');
    const tEnd = t + 300;
    cues.push([tEnd, 'chime']);
    return {
      cues,
      end: tEnd + 900,
      dur: tEnd + 5200,
      html: `
      <div class="pad">
        <div class="kk a" ${at(250)}><span>${esc(p.kicker || `${SITE.semester}，${U.title || '您'}的關鍵字`)}</span></div>
        <div class="wd-box" data-f="words">${html}</div>
        ${has(p.note) ? `<p class="wd-note a" data-f="note" ${at(tEnd)}>${br(p.note)}</p>` : ''}
      </div>`,
    };
  };

  /* 14 刮刮樂：一句只給這位老師的話，蓋著，用手指刮開 */
  const scratch = (p) => {
    const hidden = String(p.text || '');
    const fs = Math.max(17, Math.min(fitBlock(hidden || ' ', 30, 17, 236, 200, 1.45), fit(hidden || ' ', 30, 236)));
    const cues = [[300, 'paper']];
    return {
      cues,
      end: 1300,
      dur: 16000,
      ix: 'scratch',
      html: `
      <div class="pad">
        <div class="kk a" ${at(250)}><span>${esc(p.kicker || '只給您的')}</span></div>
        <h2 class="sr-t a" data-f="title" ${at(380)}>${br(p.title || '刮開有一句話')}</h2>
        <div class="sr pf ix" data-f="text" style="--r:-2deg;--t:450ms">
          <div class="sr-in"><p style="font-size:${fs}px">${br(hidden) || '<span class="dim">（還沒寫）</span>'}</p>${has(p.who) ? `<small data-f="who">${esc(p.who)}</small>` : ''}</div>
          <canvas class="sr-cv" aria-hidden="true"></canvas>
          <div class="sr-hint"><b>${esc(p.cover || '刮開看看')}</b><small>用手指或滑鼠刮</small></div>
        </div>
        ${has(p.note) ? `<p class="sr-note a" data-f="note" ${at(900)}>${br(p.note)}</p>` : ''}
      </div>`,
    };
  };

  /* 15 翻牌：一張卡，點一下翻到背面 */
  const flip = (p) => {
    const back = String(p.text || '');
    const fs = Math.max(15, Math.min(fitBlock(back || ' ', 26, 15, 218, 230, 1.55), fit(back || ' ', 26, 218)));
    const front = String(p.front || '翻過來');
    const cues = [[300, 'paper']];
    return {
      cues,
      end: 1300,
      dur: 15000,
      ix: 'flip',
      html: `
      <div class="pad">
        <div class="kk a" ${at(250)}><span>${esc(p.kicker || `${SITE.semester}`)}</span></div>
        <h2 class="fl-t a" data-f="title" ${at(380)}>${br(p.title || '背面有話')}</h2>
        <div class="fl pf ix" data-f="text" style="--t:450ms">
          <div class="fl-in">
            <div class="fl-f"><span class="q d">?</span><b>${esc(front)}</b><small>點一下</small></div>
            <div class="fl-b"><p style="font-size:${fs}px">${br(back) || '<span class="dim">（還沒寫）</span>'}</p>${has(p.who) ? `<small data-f="who">${esc(p.who)}</small>` : ''}</div>
          </div>
        </div>
        ${has(p.note) ? `<p class="fl-note a" data-f="note" ${at(900)}>${br(p.note)}</p>` : ''}
      </div>`,
    };
  };

  /* 8 信 */
  const letter = (p) => {
    const paras = arr(p.paras).filter(Boolean);
    let t = 700;
    const body = paras.length
      ? `<div class="text" data-f="paras">
           ${paras.map((x) => { const h = `<p class="a" ${at(t, '--d:1s')}>${br(x)}</p>`; t += 650; return h; }).join('')}
           ${p.ps ? `<p class="ps a" data-f="ps" ${at(t)}>${br(p.ps)}</p>` : ''}
         </div>`
      : `<div class="lines a" ${at(t)}>${'<i></i>'.repeat(8)}</div>
         <p class="note a no-export" ${at(t + 300)}>這段等會長親筆寫好再放上來。感謝的話要由本人寫，不用 AI 代寫。</p>`;
    if (!paras.length) t += 650;
    const tSign = t + 300;
    const sig = U.signature;
    const tSeal = tSign + (sig ? 2300 : 900);
    const cues = sig ? [[tSign + 600, 'pen', { len: 1.6 }]] : [];
    // 最後蓋上學生會的章
    cues.push([tSeal + 150, 'stamp', { big: true }], [tSeal + 150, 'shake', 0.8], [tSeal + 200, 'confetti', 'pop'], [tSeal + 300, 'sparkle']);
    const mail = SITE.email
      ? `<a class="btn fill" href="mailto:${esc(SITE.email)}?subject=${encodeURIComponent(`回覆：${SITE.org}${SITE.term}`)}">回信給我們</a>`
      : '';
    return {
      cues,
      end: tSeal + 1200,
      dur: tSeal + 1200,
      auto: false,
      html: `
      <div class="pad">
        <div class="lt">
          <p class="to a" data-f="greeting" ${at(200)}>${esc(p.greeting || '您')}：</p>
          ${body}
        </div>
        <div class="sign a" ${at(tSign)}>
          <p>${esc(SITE.org)}${esc(SITE.term)}<br>會長 ${esc(SITE.president)}</p>
          ${sig ? `<img class="wipe" ${imgAttr(sig)} alt="會長簽名" style="--t:${tSign + 600}ms;--d:1600ms">` : '<div class="hand">手寫簽名</div>'}
        </div>
        <div class="sticker s-hot l-seal" style="--r:-14deg;--t:${tSeal}ms">${esc(SITE.term)}<br>學生會</div>
        <div class="acts no-export a" ${at(tSeal + 700)}>${mail}<button class="btn" data-act="restart">重看一次</button></div>
      </div>`,
    };
  };

  // 連結不完整、瀏覽器太舊、網路斷掉：只顯示一頁說明，不顯示任何內容
  const NOTICE = {
    broken: ['連結好像\n不完整', '請回到信裡，再點一次連結。'],
    browser: ['這個瀏覽器\n打不開這一頁', '請改用 Chrome 或 Safari，打開信裡的連結。'],
    network: ['內容沒有\n載入成功', '請確認網路，再重新整理一次。'],
  };
  const notice = (kind) => {
    const [h, p] = NOTICE[kind];
    return {
      cues: [],
      end: 2400,
      dur: 0,
      auto: false,
      html: `
      <div class="pad">
        <div class="top a"><span>${esc(SITE.org)}</span><span class="d">${esc(SITE.year)}</span></div>
        <h1 class="a" ${at(200)}>${br(h)}</h1>
        <p class="msg a" ${at(400)}>${esc(p)}</p>
        <a class="btn a" ${at(600)} href="${esc(SITE.home)}">政大學生會官網</a>
        ${big27(700, 1500)}
      </div>`,
    };
  };

  const BUILD = { intro, cover, number, quote, photo, list, card, text: textPage, letter, receipt, ticket, stamps, calendar, words, scratch, flip };
  const CLS = { intro: 'intro', cover: 'cover', number: 'story', quote: 'moment', photo: 'photo', list: 'list', card: 'card', text: 'txt', letter: 'letter', receipt: 'receipt', ticket: 'ticket', stamps: 'stamps', calendar: 'cal', words: 'words', scratch: 'scratch', flip: 'flip' };
  const DEF_TONE = { intro: 'ink', cover: 'paper', number: 'hot', quote: 'ink', photo: 'bulb', list: 'ink', card: 'paper', text: 'paper', letter: 'paper', receipt: 'ink', ticket: 'bulb', stamps: 'paper', calendar: 'paper', words: 'hot', scratch: 'ink', flip: 'paper' };
  const TONES = ['paper', 'bulb', 'hot', 'ink'];
  const pages = problem
    ? [{ id: 'notice', type: 'notice', cls: 'cover notice t-paper', tone: 'light', ...notice(problem) }]
    : P.filter((p) => BUILD[p.type]).map((p, k) => {
      const tone = TONES.includes(p.tone) ? p.tone : DEF_TONE[p.type];
      const lay = p.layout || '';
      const photoish = (p.type === 'photo' && lay === 'full') || (p.type === 'cover' && lay === 'photo');
      return {
        id: String(p.id || `p${k}`),
        type: p.type,
        cls: `${CLS[p.type]} t-${tone}${lay ? ` l-${lay}` : ''}`,
        tone: photoish ? 'photo' : tone === 'ink' ? 'dark' : 'light',
        ...BUILD[p.type](p),
      };
    });

  const slides = pages.map((p, k) => {
    const el = document.createElement('section');
    el.className = `slide ${p.cls}`;
    el.dataset.id = p.id;
    el.setAttribute('aria-label', `第 ${k + 1} 頁，共 ${pages.length} 頁`);
    el.innerHTML = p.html + chip + '<i class="grain" aria-hidden="true"></i>';
    deck.appendChild(el);
    return el;
  });
  barsEl.innerHTML = pages.length > 1 ? pages.map(() => '<i><b></b></i>').join('') : '';
  const bars = [...barsEl.children];

  /* ---------- 上傳的照片：從 Google 拿回來（跟密文一樣，沒有金鑰也拿得到，但 id 猜不到） ---------- */
  const photoCache = new Map();
  const photoUrl = (id) => {
    if (!photoCache.has(id)) photoCache.set(id, (async () => {
      for (let i = 0; i < 3; i++) {
        try {
          const r = await fetch(`${SITE.api}?p=${id}`, { credentials: 'omit' });
          const j = await r.json();
          return j && j.d ? `data:${j.mime || 'image/jpeg'};base64,${j.d}` : '';
        } catch (e) { await new Promise((ok) => setTimeout(ok, 700 * (i + 1))); }
      }
      return '';
    })());
    return photoCache.get(id);
  };
  if (SITE.api) {
    deck.querySelectorAll('img[data-photo]').forEach(async (img) => {
      const url = await photoUrl(img.dataset.photo);
      if (url) img.src = url;
      else img.classList.add('missing');
    });
  }

  /* ---------- 右上角：暫停、聲音 ---------- */
  const ICON = {
    pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 5v14M15.5 5v14"/></svg>',
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="fill" d="M8 5.5l11 6.5-11 6.5z"/></svg>',
    on: '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="fill" d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18.3 6.5a8 8 0 0 1 0 11"/></svg>',
    off: '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="fill" d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/></svg>',
  };
  let ctl = null;
  if (pages.length > 1) {
    ctl = document.createElement('div');
    ctl.className = 'ctl';
    ctl.innerHTML = '<button type="button" data-act="pause"></button><button type="button" data-act="sound"></button>';
    deck.appendChild(ctl);
  }

  /* ---------- 信封：第一次打開先看到信封，點一下拆開 ---------- */
  let gate = null;
  if (U) {
    const coverPage = P.find((p) => p.type === 'cover');
    const to = String(U.envelope || (coverPage ? arr(coverPage.lines).join(' ') : U.title) || '').trim();
    const toLines = to.split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 2);
    const notes = Array.isArray(U._notes) ? U._notes.filter(Boolean) : [];
    gate = document.createElement('div');
    gate.className = 'gate';
    gate.tabIndex = 0;
    gate.setAttribute('role', 'button');
    gate.setAttribute('aria-label', '拆開信封');
    gate.innerHTML = `
      <i class="g-glow"></i>
      <div class="g-top"><span>${esc(SITE.org)}</span><span class="d">${esc(SITE.year)}</span></div>
      <div class="g-sem"><span class="n">${esc(SITE.semester)}</span><small>這學期，給</small></div>
      <div class="env">
        <div class="e-letter"><i class="grain"></i></div>
        <div class="e-pocket">
          <svg class="e-fold" viewBox="0 0 300 196" preserveAspectRatio="none" aria-hidden="true"><path d="M0 196 L150 100 L300 196"/></svg>
          <div class="e-label"><b data-f="envelope" style="font-size:${fit(toLines.join('\n'), toLines.length > 1 ? 20 : 22, 178)}px">${toLines.map(esc).join('<br>')}</b><span>${esc(SITE.org)} ${esc(SITE.term)}</span></div>
        </div>
        <div class="e-flap"></div>
        <div class="sticker e-seal" style="--r:-8deg">${esc(SITE.term)}<br>學生會</div>
      </div>
      <p class="g-hint"><i></i>點一下，拆信</p>
      <button type="button" class="g-sound" data-act="sound"></button>
      ${notes.length ? `<p class="g-note">${notes.map(esc).join('<br>')}</p>` : ''}
      <i class="grain" aria-hidden="true"></i>`;
    deck.appendChild(gate);
    deck.classList.add('sealed');
  }
  const sealed = () => !!gate;

  function syncCtl() {
    const p = deck.classList.contains('paused') && userPaused;
    const s = Sound.isOn();
    if (ctl) {
      const [pb, sb] = ctl.children;
      pb.innerHTML = p ? ICON.play : ICON.pause;
      pb.setAttribute('aria-label', p ? '繼續播放' : '暫停');
      sb.innerHTML = s ? ICON.on : ICON.off;
      sb.setAttribute('aria-label', s ? '關掉聲音' : '打開聲音');
    }
    const gs = gate && gate.querySelector('.g-sound');
    if (gs) {
      gs.innerHTML = `${s ? ICON.on : ICON.off}<span>${s ? '有聲音' : '靜音'}</span>`;
      gs.setAttribute('aria-pressed', String(s));
    }
  }

  const later = (ms, fn) => setTimeout(fn, ms);
  function openGate() {
    if (!gate || gate.classList.contains('opening')) return;
    Sound.init();
    Sound.resume();
    gate.classList.add('opening');
    const done = () => {
      const g = gate;
      gate = null; // 先標成已拆開，go() 才會真的翻到封面
      deck.classList.remove('sealed');
      go(0);
      g.remove();
    };
    if (reduced) {
      Sound.startMusic();
      return done();
    }
    const seal = gate.querySelector('.e-seal');
    const flap = gate.querySelector('.e-flap');
    const letterEl = gate.querySelector('.e-letter');
    const pocket = gate.querySelector('.e-pocket');
    const env = gate.querySelector('.env');
    // 先按下去（信封縮一下、後面亮起來），章才撕開
    env.classList.add('press');
    Sound.play('tick', { soft: true });
    later(260, () => { Sound.play('peel'); seal.classList.add('off'); });
    later(520, () => { flap.classList.add('open'); Sound.play('whoosh', { len: 0.5, vel: 0.15 }); });
    later(800, () => { flap.style.zIndex = '1'; }); // 掀過一半，蓋子換到信紙後面
    later(1060, () => { letterEl.classList.add('out'); Sound.play('slide'); });
    later(1560, () => { letterEl.classList.add('shine'); Sound.play('chime'); }); // 一道光掃過信紙
    later(2000, () => {
      // 信紙放大到整個畫面，接著就是封面（同樣的米色紙）
      const d = deck.getBoundingClientRect();
      const r = letterEl.getBoundingClientRect();
      const k = d.width / W;
      const cx = (r.left + r.width / 2 - d.left) / k;
      const cy = (r.top + r.height / 2 - d.top) / k;
      const s = Math.max(W / (r.width / k), H / (r.height / k)) * 1.06;
      letterEl.classList.add('zoom');
      letterEl.style.transform = `translate(${W / 2 - cx}px, ${H / 2 - cy - 118}px) scale(${s})`;
      pocket.classList.add('drop');
      flap.classList.add('drop');
      Sound.play('stamp', { big: true });
      shake(0.8);
      Sound.play('sparkle');
      Sound.startMusic();
      confetti('pop');
    });
    later(2800, done);
  }

  /* ---------- 縮放：每頁以 360px 寬排版，高度跟著螢幕比例 ---------- */
  let H = CARD_H;
  function layout() {
    const k = stage.clientWidth / W;
    H = Math.max(560, stage.clientHeight / k);
    deck.style.height = `${H}px`;
    deck.style.transform = `scale(${k})`;
    fitCover();
    fitLetter();
  }
  // 封面直排的單位名稱：不能碰到底下的大 27，字多就縮小
  function fitCover() {
    const v = deck.querySelector('.cover .vert');
    if (!v) return;
    const n = Number(v.dataset.n) || 1;
    const maxLen = Number(v.dataset.w) || 1;
    const padH = H - 69;
    const room = padH - 229 - 56 - 18; // 大 27 的頂端約在 padH - 229，名稱從 56 開始往下排
    const fs = Math.max(20, Math.min(50, Math.floor(room / (maxLen * 1.06)), Math.floor(200 / (n * 1.08))));
    v.style.fontSize = `${fs}px`;
  }
  // 信太長時縮小字級，最小 13px
  function fitLetter() {
    const box = deck.querySelector('.letter .lt');
    const text = box && box.querySelector('.text');
    if (!text) return;
    const el = box.closest('.slide');
    const was = el.classList.contains('active');
    if (!was) el.classList.add('active', 'still');
    let size = 16;
    box.style.setProperty('--lf', `${size}px`);
    while (box.scrollHeight > box.clientHeight + 1 && size > 13) {
      size -= 0.5;
      box.style.setProperty('--lf', `${size}px`);
    }
    if (!was) el.classList.remove('active', 'still');
  }

  /* ---------- 數字從 0 往上跳 ---------- */
  const counting = new Set();
  let lastTick = 0;
  function countUp(el, ms) {
    if (!el || !el.dataset.to) return;
    const to = Number(el.dataset.to);
    const spans = el.querySelectorAll('.cnt');
    const job = { el, raf: 0 };
    counting.add(job);
    const t0 = performance.now();
    let shown = -1;
    const step = (now) => {
      const p = Math.min(1, (now - t0) / ms);
      const v = Math.round(to * (1 - (1 - p) ** 3));
      if (v !== shown) {
        shown = v;
        const s = v.toLocaleString('zh-TW');
        spans.forEach((x) => { x.textContent = s; });
        if (now - lastTick > 55) {
          lastTick = now;
          Sound.play('tick', { p });
        }
      }
      if (p < 1) job.raf = requestAnimationFrame(step);
      else counting.delete(job);
    };
    job.raf = requestAnimationFrame(step);
  }
  // 進到這一頁時：數字先歸零，寬度先撐好，跳的時候旁邊的字才不會跟著動
  function prepare(el) {
    if (reduced) return;
    el.querySelectorAll('[data-to]').forEach((n) => {
      n.style.minWidth = `${n.offsetWidth}px`;
      n.querySelectorAll('.cnt').forEach((x) => { x.textContent = '0'; });
    });
  }
  // 離開、存圖、跳過時：直接停在最後的數字
  function finish(el) {
    for (const j of [...counting]) {
      if (el.contains(j.el)) {
        cancelAnimationFrame(j.raf);
        counting.delete(j);
      }
    }
    el.querySelectorAll('[data-to]').forEach((n) => {
      const s = Number(n.dataset.to).toLocaleString('zh-TW');
      n.querySelectorAll('.cnt').forEach((x) => { x.textContent = s; });
      n.style.minWidth = '';
    });
  }

  /* ---------- 隆重一點：蓋章的震動、噴出來的墨點、撒紙片 ---------- */
  function shake(amp = 1) {
    if (reduced) return;
    stage.style.setProperty('--amp', amp);
    stage.classList.remove('thud');
    void stage.offsetWidth;
    stage.classList.add('thud');
    later(450, () => stage.classList.remove('thud'));
  }
  function burst(el, sel, colors = ['var(--ink)']) {
    const target = el.querySelector(sel);
    if (!target || reduced) return;
    const d = deck.getBoundingClientRect();
    const k = d.width / W;
    const r = target.getBoundingClientRect();
    const cx = (r.left + r.width / 2 - d.left) / k;
    const cy = (r.top + r.height / 2 - d.top) / k;
    const rx = r.width / k / 2;
    const ry = r.height / k / 2;
    const made = [];
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * Math.PI * 2;
      const dist = 24 + Math.random() * 64;
      const s = document.createElement('i');
      s.className = 'speck';
      s.style.cssText = `left:${cx + Math.cos(a) * rx * 0.85}px;top:${cy + Math.sin(a) * ry * 0.85}px;--dx:${Math.cos(a) * dist}px;--dy:${Math.sin(a) * dist}px;--s:${2 + Math.random() * 5}px;--c:${colors[i % colors.length]}`;
      el.appendChild(s);
      made.push(s);
    }
    later(1100, () => made.forEach((x) => x.remove()));
  }
  // 紙片：pop 從中間往上噴再落下，rain 從上面飄下來
  /* ---------- 會互動的頁：刮刮樂、翻牌 ---------- */
  let ixTimer = 0;
  function initIx(el, page) {
    clearTimeout(ixTimer);
    if (!page.ix || el.dataset.ixDone) return;
    if (page.ix === 'scratch') initScratch(el);
    if (page.ix === 'flip') initFlip(el);
  }
  function initScratch(el) {
    const box = el.querySelector('.sr');
    const cv = el.querySelector('.sr-cv');
    const hint = el.querySelector('.sr-hint');
    if (!box || !cv || cv.dataset.ready) return;
    cv.dataset.ready = '1';
    const w = box.offsetWidth; const h = box.offsetHeight;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    const g = cv.getContext('2d');
    g.scale(dpr, dpr);
    // 刮刮樂的銀漆：黃底、斜紋、一排排的小字
    g.fillStyle = '#FFD23F';
    g.fillRect(0, 0, w, h);
    g.save();
    g.globalAlpha = 0.16;
    g.strokeStyle = '#14171C';
    g.lineWidth = 7;
    for (let x = -h; x < w + h; x += 22) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x + h, h); g.stroke(); }
    g.restore();
    g.save();
    g.globalAlpha = 0.22;
    g.fillStyle = '#14171C';
    g.font = `900 12px ${getComputedStyle(document.body).fontFamily}`;
    for (let y = 18; y < h; y += 26) for (let x = ((y / 26) % 2) * 20 - 10; x < w; x += 54) g.fillText('刮開', x, y);
    g.restore();
    let scratched = 0;
    let moves = 0;
    let lastT = 0;
    let done = false;
    const total = w * h;
    const reveal = (auto) => {
      if (done) return;
      done = true;
      el.dataset.ixDone = '1';
      clearTimeout(ixTimer);
      box.classList.add('done');
      if (!auto) restartBar(7000); // 自己刮開的，給 7 秒慢慢看
      if (auto) Sound.play('peel');
      Sound.play('stamp', { big: true });
      shake(0.6);
      Sound.play('sparkle');
      confetti('pop');
    };
    const measure = () => {
      const d = g.getImageData(0, 0, cv.width, cv.height).data;
      let clear = 0; let n = 0;
      for (let i = 3; i < d.length; i += 4 * 9) { n++; if (d[i] < 40) clear++; }
      scratched = clear / n;
      if (scratched > 0.45) reveal(false);
    };
    const rub = (e) => {
      const r = cv.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * w;
      const y = ((e.clientY - r.top) / r.height) * h;
      g.save();
      g.globalCompositeOperation = 'destination-out';
      g.beginPath();
      g.arc(x, y, 20, 0, 6.3);
      g.fill();
      g.restore();
      moves++;
      const now = performance.now();
      if (now - lastT > 140) { lastT = now; Sound.play('pen', { len: 0.14 }); }
      if (moves % 10 === 0) measure();
    };
    let on = false;
    cv.addEventListener('pointerdown', (e) => {
      if (done) return;
      on = true;
      hint.classList.add('off');
      clearTimeout(ixTimer);
      try { cv.setPointerCapture(e.pointerId); } catch (x) { /* 無所謂 */ }
      rub(e);
      e.stopPropagation();
      holding = true; // 刮的時候進度條停著，不會刮到一半被翻頁
      syncPause();
    });
    cv.addEventListener('pointermove', (e) => { if (on && !done) rub(e); });
    cv.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
    const up = () => {
      if (!on) return;
      on = false;
      if (holding) { holding = false; syncPause(); }
      measure();
    };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    // 沒人刮，7 秒後自己揭開（自動翻頁才不會卡住）
    ixTimer = setTimeout(() => { if (!done) { hint.classList.add('off'); reveal(true); } }, reduced ? 1200 : 7000);
  }
  function initFlip(el) {
    const card = el.querySelector('.fl');
    if (!card || card.dataset.ready) return;
    card.dataset.ready = '1';
    const turn = (auto) => {
      if (card.classList.contains('flipped')) return;
      card.classList.add('flipped');
      el.dataset.ixDone = '1';
      clearTimeout(ixTimer);
      if (!auto) restartBar(7000);
      Sound.play('whoosh', { len: 0.5, vel: 0.2 });
      later(520, () => { Sound.play('chime'); if (!auto) Sound.play('sparkle'); });
    };
    card.addEventListener('click', () => turn(false));
    ixTimer = setTimeout(() => turn(true), reduced ? 1200 : 5000);
  }

  function confetti(mode = 'pop') {
    if (reduced) return;
    const k = deck.getBoundingClientRect().width / W;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cv = document.createElement('canvas');
    cv.className = 'confetti';
    cv.setAttribute('aria-hidden', 'true');
    cv.width = Math.round(W * k * dpr);
    cv.height = Math.round(H * k * dpr);
    cv.style.width = `${W}px`;
    cv.style.height = `${H}px`;
    deck.appendChild(cv);
    const g = cv.getContext('2d');
    g.scale(k * dpr, k * dpr);
    const COLORS = ['#FFD23F', '#F4512C', '#14171C', '#FFD23F', '#F4512C', '#F1ECDF'];
    const rain = mode === 'rain';
    const ps = Array.from({ length: rain ? 60 : 90 }, (_, i) => ({
      x: rain ? Math.random() * W : W / 2 + (Math.random() - 0.5) * 140,
      y: rain ? -20 - Math.random() * H * 0.6 : H * 0.6,
      vx: rain ? (Math.random() - 0.5) * 40 : (Math.random() - 0.5) * 560,
      vy: rain ? 50 + Math.random() * 80 : -(380 + Math.random() * 560),
      w: 5 + Math.random() * 7,
      h: 3 + Math.random() * 6,
      r: Math.random() * 6.3,
      vr: (Math.random() - 0.5) * 12,
      sw: Math.random() * 6.3,
      c: COLORS[i % COLORS.length],
    }));
    const LIFE = rain ? 4600 : 3600;
    const t0 = performance.now();
    let last = t0;
    const step = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const age = now - t0;
      g.clearRect(0, 0, W, H);
      g.globalAlpha = Math.max(0, Math.min(1, (LIFE - age) / 700));
      for (const p of ps) {
        p.vy += (rain ? 40 : 700) * dt;
        if (p.vy > 150) p.vy -= (p.vy - 150) * 3 * dt; // 紙很輕，掉到一個速度就不會再快
        p.vx *= 1 - 1.8 * dt;
        p.sw += dt * 4;
        p.x += (p.vx + Math.sin(p.sw) * 28) * dt;
        p.y += p.vy * dt;
        p.r += p.vr * dt;
        g.save();
        g.translate(p.x, p.y);
        g.rotate(p.r);
        g.scale(1, Math.cos(p.sw * 1.3));
        g.fillStyle = p.c;
        g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        g.restore();
      }
      if (age < LIFE) requestAnimationFrame(step);
      else cv.remove();
    };
    requestAnimationFrame(step);
  }

  /* ---------- 翻頁 ---------- */
  let cur = -1;
  let settleTimer = 0;
  let cueTimers = [];
  function runCues(page, el) {
    cueTimers.forEach(clearTimeout);
    cueTimers = [];
    if (reduced) return finish(el);
    for (const [t, what, a, b] of page.cues || []) {
      cueTimers.push(setTimeout(() => {
        if (what === 'count') countUp(el.querySelector(a), b);
        else if (what === 'shake') shake(a);
        else if (what === 'burst') burst(el, a, b);
        else if (what === 'confetti') confetti(a);
        else Sound.play(what, a);
      }, t));
    }
  }

  // 上方進度條：跑滿就自動翻下一頁
  function startBar(k) {
    bars.forEach((b, j) => {
      b.classList.toggle('done', j < k);
      b.classList.remove('now');
    });
    const b = bars[k];
    if (!b) return;
    b.style.setProperty('--dur', `${pages[k].dur || 4000}ms`);
    void b.offsetWidth; // 重新開始動畫
    b.classList.add('now');
  }
  // 互動頁揭開之後：進度條重頭跑一段，讓人把字看完
  function restartBar(ms) {
    const b = bars[cur];
    if (!b || sealed()) return;
    b.style.setProperty('--dur', `${reduced ? Math.min(ms, 3000) : ms}ms`);
    b.classList.remove('now');
    void b.offsetWidth;
    b.classList.add('now');
  }
  barsEl.addEventListener('animationend', (e) => {
    const b = e.target.parentElement;
    if (!b || !b.classList.contains('now') || sealed()) return;
    if (pages[cur].auto === false || cur >= pages.length - 1) return;
    go(cur + 1);
  });

  function go(k) {
    if (sealed()) return openGate();
    k = Math.max(0, Math.min(pages.length - 1, k));
    if (k === cur) return;
    const back = k < cur;
    const first = cur < 0;
    slides.forEach((s) => s.classList.remove('leaving'));
    if (cur >= 0) {
      const old = slides[cur];
      finish(old);
      old.classList.remove('active', 'still', 'enter', 'enter-back');
      if (!reduced) {
        old.classList.add('leaving'); // 舊的那張先留著，新的一張從旁邊蓋上來
        later(800, () => old.classList.remove('leaving'));
      }
    }
    cur = k;
    const el = slides[k];
    el.classList.remove('leaving', 'enter', 'enter-back');
    el.classList.add('active'); // display 由 none 變 block，動畫會自動重跑
    if (!first && !reduced) {
      el.classList.add(back ? 'enter-back' : 'enter');
      Sound.play('paper');
    }
    prepare(el);
    runCues(pages[k], el);
    initIx(el, pages[k]);
    // 保險：動畫跑完就定格；萬一瀏覽器暫停了動畫（例如分頁在背景），內容也不會一直是透明的
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      finish(el);
      el.classList.add('still');
    }, reduced ? 0 : (pages[k].end || 2000) + 700);
    deck.dataset.tone = pages[k].tone;
    startBar(k);
    Sound.duck(pages[k].type === 'letter' ? 0.55 : 1);
    prevBtn.disabled = k === 0;
    nextBtn.disabled = k === pages.length - 1;
  }
  const next = () => go(cur + 1);
  const prev = () => go(cur - 1);

  /* ---------- 暫停：按住畫面、按暫停鍵、切到別的分頁 ---------- */
  let userPaused = false;
  let holding = false;
  function syncPause() {
    deck.classList.toggle('paused', userPaused || holding || busy || !!sheet || document.hidden);
    syncCtl();
  }

  let down = null;
  let holdTimer = 0;
  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button, a, .ix:not(.done):not(.flipped)') || sealed()) return;
    down = { x: e.clientX, y: e.clientY };
    clearTimeout(holdTimer);
    holdTimer = setTimeout(() => { holding = true; syncPause(); }, 260);
  });
  window.addEventListener('pointerup', (e) => {
    clearTimeout(holdTimer);
    if (holding) {
      holding = false;
      down = null;
      return syncPause();
    }
    if (!down) return;
    const dx = e.clientX - down.x;
    const dy = e.clientY - down.y;
    down = null;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) return dx < 0 ? next() : prev();
    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) return;
    const r = stage.getBoundingClientRect();
    if (e.clientX - r.left < r.width * 0.3) prev();
    else next();
  });
  window.addEventListener('pointercancel', () => {
    clearTimeout(holdTimer);
    down = null;
    if (holding) { holding = false; syncPause(); }
  });

  if (gate) {
    gate.addEventListener('click', (e) => {
      if (!e.target.closest('[data-act]')) openGate();
    });
  }
  stage.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]');
    if (!act) return;
    const a = act.dataset.act;
    if (a === 'share') share();
    else if (a === 'restart') go(0);
    else if (a === 'pause') { userPaused = !userPaused; syncPause(); }
    else if (a === 'sound') {
      const v = !Sound.isOn();
      Sound.setOn(v);
      if (v && !gate) { Sound.init(); Sound.resume(); Sound.startMusic(); }
      syncCtl();
    }
  });
  prevBtn.addEventListener('click', prev);
  nextBtn.addEventListener('click', next);
  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (sheet) { if (e.key === 'Escape') closeSheet(); return; }
    const onControl = e.target.closest && e.target.closest('button, a');
    if (sealed()) {
      if (!onControl && ['Enter', ' ', 'ArrowRight'].includes(e.key)) { e.preventDefault(); openGate(); }
      return;
    }
    if (e.key === 'ArrowRight' || e.key === 'PageDown') next();
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') prev();
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(pages.length - 1);
    else if (e.key === ' ' && !onControl) { e.preventDefault(); next(); }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) Sound.suspend();
    else Sound.resume();
    syncPause();
  });

  /* ---------- 提示 ---------- */
  let toastTimer = 0;
  function toast(msg, ms = 2200) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    if (ms) toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms);
  }

  /* ---------- 存成圖片（只有稱號卡有這個按鈕） ---------- */
  let busy = false;
  let sheet = null;
  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  // 手機上不能直接分享檔案時（例如 Gmail、Outlook App 裡的瀏覽器），下載常常沒反應，
  // 改成把圖片放大顯示，請對方長按儲存
  function showSheet(blob) {
    const fr = new FileReader();
    fr.onload = () => {
      sheet = document.createElement('div');
      sheet.className = 'sheet';
      sheet.setAttribute('role', 'dialog');
      sheet.setAttribute('aria-label', '存成圖片');
      sheet.innerHTML = `
        <img src="${fr.result}" alt="稱號卡圖片">
        <p>長按圖片，選「加入照片」或「下載圖片」</p>
        <button type="button">關閉</button>`;
      sheet.querySelector('button').addEventListener('click', closeSheet);
      document.body.appendChild(sheet);
      toastEl.classList.remove('show');
      syncPause();
    };
    fr.readAsDataURL(blob);
  }
  function closeSheet() {
    if (sheet) sheet.remove();
    sheet = null;
    syncPause();
  }

  // 只嵌入卡片上真的用到的字型切片。Google Fonts 的中文字型切成上百個小檔，
  // 全部嵌進去要十幾秒；挑出用到的字所在的切片，一兩秒就好
  const fontData = new Map();
  const asDataUrl = (url) => {
    if (!fontData.has(url)) {
      fontData.set(url, fetch(url).then((r) => r.blob()).then((b) => new Promise((ok, no) => {
        const fr = new FileReader();
        fr.onload = () => ok(fr.result);
        fr.onerror = no;
        fr.readAsDataURL(b);
      })));
    }
    return fontData.get(url);
  };
  const parseRange = (s) => s.split(',').map((p) => {
    const m = p.trim().replace(/^U\+/i, '');
    if (m.includes('?')) return [parseInt(m.replace(/\?/g, '0'), 16), parseInt(m.replace(/\?/g, 'F'), 16)];
    const [a, b] = m.split('-');
    return [parseInt(a, 16), parseInt(b || a, 16)];
  });
  const clean = (f) => f.trim().replace(/^['"]|['"]$/g, '');
  async function fontCSS(el) {
    const faces = [];
    for (const sheetObj of document.styleSheets) {
      let rules;
      try { rules = sheetObj.cssRules; } catch (e) { continue; }
      for (const r of rules) {
        if (!(r instanceof CSSFontFaceRule)) continue;
        const url = (r.style.getPropertyValue('src').match(/url\(["']?([^"')]+)["']?\)/) || [])[1];
        if (!url) continue;
        const ur = r.style.getPropertyValue('unicode-range');
        faces.push({
          fam: clean(r.style.getPropertyValue('font-family')),
          w: Number(r.style.getPropertyValue('font-weight')) || 400,
          style: r.style.getPropertyValue('font-style') || 'normal',
          ur,
          ranges: ur ? parseRange(ur) : [[0, 0x10ffff]],
          url,
        });
      }
    }
    // 每個字體家族、每種粗細用到哪些字（粗細沒有完全一樣的，就找最接近的）
    const need = new Map();
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const p = n.parentElement;
      if (!p || p.closest('.no-export') || !n.textContent.trim()) continue;
      const cs = getComputedStyle(p);
      const want = Number(cs.fontWeight) || 400;
      for (const fam of cs.fontFamily.split(',').map(clean).slice(0, 2)) {
        const ws = [...new Set(faces.filter((f) => f.fam === fam).map((f) => f.w))];
        if (!ws.length) continue;
        const w = ws.reduce((x, y) => (Math.abs(y - want) < Math.abs(x - want) ? y : x));
        const k = `${fam}|${w}`;
        if (!need.has(k)) need.set(k, new Set());
        for (const ch of n.textContent) need.get(k).add(ch.codePointAt(0));
      }
    }
    const picked = faces.filter((f) => {
      const chars = need.get(`${f.fam}|${f.w}`);
      return chars && [...chars].some((c) => f.ranges.some(([a, b]) => c >= a && c <= b));
    });
    const css = await Promise.all(picked.map(async (f) =>
      `@font-face{font-family:'${f.fam}';font-style:${f.style};font-weight:${f.w};src:url(${await asDataUrl(f.url)}) format('woff2');${f.ur ? `unicode-range:${f.ur};` : ''}}`));
    return css.join('\n');
  }

  // 另外做一份 360×640 的複本來轉圖：手機上每頁比 640 高，直接轉會把底下的數字切掉
  function exportCopy(el) {
    const box = document.createElement('div');
    box.setAttribute('aria-hidden', 'true');
    box.style.cssText = `position:fixed;left:-10000px;top:0;width:${W}px;height:${CARD_H}px;overflow:hidden;pointer-events:none;`;
    const copy = el.cloneNode(true);
    copy.classList.remove('enter', 'enter-back', 'leaving');
    copy.classList.add('active', 'still');
    box.appendChild(copy);
    document.body.appendChild(box);
    return { box, copy };
  }

  async function render(el, opts) {
    const lib = window.htmlToImage;
    const { box, copy } = exportCopy(el);
    try {
      let css = null;
      try { css = await fontCSS(copy); } catch (e) { css = null; } // 失敗就交給 html-to-image 自己抓
      const o = css ? { ...opts, fontEmbedCSS: css } : opts;
      // Safari 第一次轉圖常常漏掉網路字型，先用很小的解析度跑一次暖身，第二次才是正式的
      if (isWebKit) {
        try { await lib.toBlob(copy, { ...o, pixelRatio: 0.2 }); } catch (e) { /* 暖身失敗沒關係 */ }
      }
      try {
        return await lib.toBlob(copy, o);
      } catch (fontErr) {
        // 網路字型抓不到時，退回系統字型再試一次
        return lib.toBlob(copy, { ...opts, skipFonts: true });
      }
    } finally {
      box.remove();
    }
  }

  async function share() {
    if (busy) return;
    if (!window.htmlToImage) return toast('存圖功能沒有載入，可以直接截圖');
    const el = slides[cur];
    busy = true;
    syncPause(); // 存圖時不要自動翻頁
    finish(el);
    el.classList.add('still'); // 動畫直接停在最後畫面，留到翻頁才拿掉，避免存完圖又重播一次
    toast('圖片產生中…', 0);
    try {
      const blob = await render(el, {
        width: W,
        height: CARD_H,
        pixelRatio: 1080 / W,
        filter: (n) => !(n.classList && n.classList.contains('no-export')),
      });
      // 檔名只用英文簡稱，不放完整代碼（代碼就是鑰匙）
      const name = `nccusa27-${slug}.png`;
      const file = new File([blob], name, { type: 'image/png' });
      if (touch && navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file] });
          toastEl.classList.remove('show');
        } catch (err) {
          if (err.name === 'AbortError') toastEl.classList.remove('show');
          else showSheet(blob);
        }
      } else if (touch) {
        showSheet(blob);
      } else {
        download(blob, name);
        toast('已存成圖片');
      }
    } catch (err) {
      console.error(err);
      toast('存圖失敗，可以直接截圖');
    } finally {
      busy = false;
      syncPause();
    }
  }

  addEventListener('resize', layout);
  if (document.fonts) document.fonts.ready.then(() => { fitCover(); fitLetter(); });
  layout();
  syncCtl();
  // 後台編輯時的即時預覽：直接跳到正在改的那一頁，不自動翻頁
  if (gate && injected && injected._start && injected._start !== 'gate') {
    gate.remove();
    gate = null;
    deck.classList.remove('sealed');
    if (injected._hold) userPaused = true;
    go(Math.max(0, pages.findIndex((p) => p.id === injected._start)));
    syncPause();
  } else if (gate) {
    nextBtn.disabled = false;
    gate.focus({ preventScroll: true });
  } else {
    go(0);
  }
})();
