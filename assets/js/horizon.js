(function () {
  'use strict';

  var TEXT = {
    it: {
      locale: 'it-IT', skip: 'Vai al contenuto', docs: 'Documentazione', credit: 'Basato su',
      name: { '08': 'Mattina', '12': 'Mezzogiorno', '20': 'Sera' },
      ready: { '08': 'L\'edizione del mattino è pronta', '12': 'L\'edizione di mezzogiorno è pronta', '20': 'L\'edizione della sera è pronta' },
      last: 'Ultima edizione', news: function (n) { return n === 1 ? '1 notizia' : n + ' notizie'; },
      read: function (n) { return n + ' notizie lette'; }, soon: 'in arrivo', yesterday: 'Ieri',
      editions: 'Edizioni di oggi', past: 'Giorni passati', empty: 'Ancora nessuna edizione',
      open: 'Apri la fonte', score: 'voto', missing: 'Fonti non raggiunte: ', only: 'Questa edizione è disponibile solo in italiano.'
    },
    en: {
      locale: 'en-GB', skip: 'Skip to content', docs: 'Documentation', credit: 'Based on',
      name: { '08': 'Morning', '12': 'Midday', '20': 'Evening' },
      ready: { '08': 'The morning edition is ready', '12': 'The midday edition is ready', '20': 'The evening edition is ready' },
      last: 'Latest edition', news: function (n) { return n === 1 ? '1 story' : n + ' stories'; },
      read: function (n) { return n + ' stories read'; }, soon: 'coming', yesterday: 'Yesterday',
      editions: 'Today\'s editions', past: 'Earlier days', empty: 'No editions yet',
      open: 'Open source', score: 'score', missing: 'Sources not reached: ', only: 'This edition is only available in Italian.'
    }
  };
  var SLOTS = ['08', '12', '20'];
  // which of them are built, by the EDIZIONI setting
  var BUILT = { 1: ['08'], 2: ['08', '20'], 3: SLOTS };

  function savedLang() {
    try { return localStorage.getItem('horizon-lang') === 'en' ? 'en' : 'it'; } catch (e) { return 'it'; }
  }
  function saveLang(code) {
    try { localStorage.setItem('horizon-lang', code); } catch (e) { /* private mode */ }
  }

  function el(tag, attrs, text) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (key) { node.setAttribute(key, attrs[key]); });
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // Editions published before there were several a day carry no hour.
  function slotOf(hour) { return SLOTS.indexOf(hour) < 0 ? '12' : hour; }

  function formatDay(day, t, options) {
    var s = new Intl.DateTimeFormat(t.locale, Object.assign({ timeZone: 'UTC' }, options)).format(new Date(day + 'T12:00:00Z'));
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  function italianNow() {
    var parts = {};
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date()).forEach(function (p) { parts[p.type] = p.value; });
    return { day: parts.year + '-' + parts.month + '-' + parts.day, hour: Number(parts.hour) };
  }

  // ---------------------------------------------------------------- particle clouds (drawn once, no animation)
  function cloud(canvas, count, cx, cy, radius, hues, twist, seed) {
    if (!canvas) return;
    var w = canvas.clientWidth, h = canvas.clientHeight, ratio = Math.min(window.devicePixelRatio || 1, 3);
    var x = canvas.getContext('2d');
    if (!x || !w || !h) return;
    canvas.width = w * ratio; canvas.height = h * ratio; x.scale(ratio, ratio);
    function rnd() { return (seed = (seed * 16807) % 2147483647) / 2147483647; }
    function gauss() { return Math.sqrt(-2 * Math.log(rnd())) * Math.cos(6.283 * rnd()); }
    var R = radius * Math.min(document.documentElement.clientWidth, 480) / 390, i; // sized by the screen, not the canvas
    x.globalCompositeOperation = 'lighter';
    for (i = 0; i < count; i++) {
      var u = rnd(), a = rnd() * 6.283, ring = Math.sqrt(rnd());
      var rad = ring * R * (1 + 0.28 * Math.sin(3 * a + twist) + 0.14 * Math.sin(7 * a)) + gauss() * R * 0.07;
      var turn = a + (1 - ring) * twist * 1.9;
      var px = cx * w + Math.cos(turn) * rad * 1.25, py = cy * h + Math.sin(turn) * rad * 0.72 + Math.sin(turn * 2) * R * 0.16;
      var hue = hues[Math.floor(u * hues.length)], alpha = 0.16 + 0.55 * rnd() * (ring > 0.55 ? 1 : 0.6);
      x.fillStyle = 'hsla(' + (hue + gauss() * 8) + ',92%,' + (58 + rnd() * 30) + '%,' + alpha + ')';
      var size = rnd() < 0.004 ? 2.6 : 0.9;
      x.fillRect(px, py, size, size);
    }
    for (i = 0; i < 170; i++) { x.fillStyle = 'rgba(255,255,255,' + rnd() * 0.5 + ')'; x.fillRect(rnd() * w, rnd() * h, 0.8, 0.8); }
    var glow = x.createRadialGradient(cx * w, cy * h, 0, cx * w, cy * h, R * 1.3);
    glow.addColorStop(0, 'hsla(' + hues[0] + ',90%,60%,.16)'); glow.addColorStop(1, 'transparent');
    x.fillStyle = glow; x.fillRect(0, 0, w, h);
  }

  // ---------------------------------------------------------------- shared chrome
  function setChrome(lang, onPick) {
    var t = TEXT[lang];
    document.documentElement.lang = lang;
    document.querySelectorAll('[data-i18n]').forEach(function (node) { node.textContent = t[node.dataset.i18n]; });
    document.querySelectorAll('.lang button').forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.dataset.lang === lang));
      button.onclick = function () { saveLang(button.dataset.lang); onPick(button.dataset.lang); };
    });
  }

  // ---------------------------------------------------------------- home
  function renderHome(root, posts) {
    var lang = savedLang(), t = TEXT[lang], now = italianNow();
    setChrome(lang, function () { renderHome(root, posts); });
    root.textContent = '';

    // days[day][slot] = the post in the chosen language, or the other one when that is all there is
    var days = {};
    posts.forEach(function (post) {
      var day = days[post.day] || (days[post.day] = {}), slot = slotOf(post.hour);
      // newest first: a later post of the same slot only wins on language
      if (!day[slot] || (day[slot].lang !== lang && post.lang === lang)) day[slot] = post;
    });
    var order = Object.keys(days).sort().reverse();

    var canvas = el('canvas', { id: 'cloud', 'aria-hidden': 'true' });
    var head = el('header', { class: 'hero' });
    head.appendChild(canvas);
    head.appendChild(el('span', { class: 'hud' }, formatDay(now.day, t, { weekday: 'long', day: 'numeric', month: 'long' })));
    head.appendChild(el('h1', {}, 'Horizon'));
    root.appendChild(head);

    if (!order.length) {
      head.appendChild(el('p', {}, t.empty));
    } else {
      var newest = order[0], today = days[newest];
      var latest = SLOTS.filter(function (slot) { return today[slot]; }).pop();
      head.appendChild(el('p', {}, newest === now.day ? t.ready[latest]
        : t.last + ': ' + formatDay(newest, t, { day: 'numeric', month: 'long' }) + ', ' + t.name[latest].toLowerCase()));
      var total = (today[latest].quote.match(/\d+/) || [])[0];
      if (total) head.appendChild(el('p', { class: 'small' }, t.read(total)));

      var orbs = el('nav', { class: 'orbs', 'aria-label': t.editions });
      var built = BUILT[root.dataset.editions] || SLOTS;
      SLOTS.filter(function (slot) { return today[slot] || built.indexOf(slot) >= 0; }).forEach(function (slot) {
        var post = today[slot];
        var coming = !post && newest === now.day && now.hour < Number(slot);
        var orb = post ? el('a', { href: post.url, class: 'orb' + (slot === latest ? ' on' : '') }) : el('span', { class: 'orb off' });
        orb.appendChild(el('b', {}, String(Number(slot))));
        orb.appendChild(el('small', {}, post ? t.news(post.news) : coming ? t.soon : '—'));
        orbs.appendChild(orb);
      });
      root.appendChild(orbs);

      if (order.length > 1) {
        var list = el('section', { class: 'days' });
        list.appendChild(el('h2', {}, t.past));
        var yesterday = new Date(Date.parse(now.day + 'T12:00:00Z') - 86400000).toISOString().slice(0, 10);
        order.slice(1, 21).forEach(function (day) {
          var slots = SLOTS.filter(function (slot) { return days[day][slot]; });
          var row = el('div', {});
          var name = day === yesterday ? t.yesterday : formatDay(day, t, { weekday: 'long', day: 'numeric', month: 'short' });
          row.appendChild(el('a', { class: 'day', href: days[day][slots[slots.length - 1]].url }, name));
          var dots = el('span', {});
          slots.forEach(function (slot) {
            dots.appendChild(el('a', { class: 'dot s' + slot, href: days[day][slot].url, 'aria-label': name + ', ' + t.name[slot] }));
          });
          row.appendChild(dots);
          list.appendChild(row);
        });
        root.appendChild(list);
      }
    }
    cloud(canvas, 24000, 0.5, 0.42, 128, [262, 278, 215, 315], 2.4, 7);
  }

  // ---------------------------------------------------------------- one edition
  function buildArticles(main, t) {
    var headings = Array.prototype.slice.call(main.querySelectorAll(':scope > h3'));
    if (!headings.length) return; // an edition without news stays as it was written
    var palettes = [[12, 340, 30], [190, 215, 262], [45, 55, 30], [280, 300, 262]];
    var articles = headings.map(function (h3) {
      var article = el('article', {});
      var before = h3.previousElementSibling;
      var anchor = before && before.querySelector('a[id^="item-"]');
      if (anchor) article.id = anchor.id;
      var nodes = [];
      for (var node = h3; node && node.tagName !== 'HR' && node.tagName !== 'H2'; node = node.nextElementSibling) {
        if (node.querySelector('a[id^="item-"]')) break;
        nodes.push(node);
      }
      main.insertBefore(article, h3);
      article.appendChild(el('canvas', { 'aria-hidden': 'true' }));
      nodes.forEach(function (n) { article.appendChild(n); });

      var link = h3.querySelector('a[href]');
      var score = (h3.textContent.match(/([\d.]+)\/10/) || [])[1];
      if (link) h3.replaceChildren(link);

      var source = article.querySelector('.source-line');
      if (source) {
        var discussion = source.querySelector('a');
        var parts = source.textContent.split(' · ');
        if (discussion) parts.pop();
        var meta = el('p', { class: 'meta' });
        parts.slice(1).forEach(function (part) { meta.appendChild(el('span', {}, part)); });
        if (score) meta.appendChild(el('span', {}, t.score + ' ' + score));
        if (discussion) meta.appendChild(discussion);
        source.remove();
        h3.after(meta);
      }
      article.querySelectorAll('p > strong:first-child').forEach(function (strong) {
        if (strong.textContent.charAt(0) !== '「') return;
        strong.textContent = strong.textContent.replace(/[「」]/g, '');
        strong.parentNode.classList.add('background');
      });
      if (link) article.appendChild(el('a', { class: 'open', href: link.href }, t.open));
      return article;
    });

    var repo = main.querySelector(':scope > .repo-day-line');
    if (repo) main.appendChild(repo);
    // Drop the counter and the table of contents; keep section names only if there are several.
    var sections = main.querySelectorAll(':scope > h2').length;
    Array.prototype.slice.call(main.children).forEach(function (node) {
      if (node !== repo && node.tagName !== 'ARTICLE' && !(node.tagName === 'H2' && sections > 1)) node.remove();
    });
    articles.forEach(function (article, i) {
      cloud(article.querySelector('canvas'), 1500, 0.4, 0.5, 24, palettes[i % palettes.length], 2.2, 31 + i * 22);
    });
    var target = location.hash && document.getElementById(location.hash.slice(1));
    if (target) target.scrollIntoView();
  }

  function renderEdition() {
    var lang = document.documentElement.lang === 'en' ? 'en' : 'it', t = TEXT[lang];
    var main = document.getElementById('content'), data = document.body.dataset, slot = slotOf(data.hour);
    function twinOf(code) { return document.querySelector('link[rel="alternate"][hreflang="' + code + '"]'); }
    function noteMissing(code) {
      if (code !== lang && !twinOf(code) && !main.querySelector('.only')) main.prepend(el('p', { class: 'only', role: 'status' }, TEXT[code].only));
    }
    setChrome(lang, function (picked) {
      var twin = twinOf(picked);
      if (picked === lang) return;
      if (twin) location.replace(twin.getAttribute('href'));
      else noteMissing(picked);
    });
    document.getElementById('edition-name').textContent = t.name[slot];
    document.getElementById('edition-date').textContent = formatDay(data.day, t, { weekday: 'long', day: 'numeric', month: 'long' });
    buildArticles(main, t);
    noteMissing(savedLang()); // after the rebuild, which keeps only the articles
    if (data.missing) main.appendChild(el('p', { class: 'only' }, t.missing + data.missing));
    cloud(document.getElementById('cloud'), 9000, 0.5, 0.36, 96, [262, 278, 215], 1.8, 7);
  }

  document.addEventListener('DOMContentLoaded', function () {
    var home = document.getElementById('home');
    var data = document.getElementById('editions');
    if (home && data) {
      var posts = JSON.parse(data.textContent);
      renderHome(home, posts);
      // Back from an edition, the language may have changed there.
      window.addEventListener('pageshow', function (event) { if (event.persisted) renderHome(home, posts); });
    } else if (document.body.classList.contains('edition')) {
      renderEdition();
    }
  });
})();
