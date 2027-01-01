(function () {
  'use strict';

  var TEXT = {
    it: {
      locale: 'it-IT', skip: 'Vai al contenuto', docs: 'Documentazione', credit: 'Basato su', back: 'Indietro',
      name: { '08': 'Mattina', '12': 'Mezzogiorno', '20': 'Sera' },
      when: { '08': 'di stamattina', '12': 'di mezzogiorno', '20': 'di stasera' }, yesterday: 'di ieri',
      // "del 28", but "del 1º", "dell'8", "dell'11"
      on: function (day, month) { return (day === 1 ? 'del 1º ' : day === 8 || day === 11 ? 'dell\'' + day + ' ' : 'del ' + day + ' ') + month; },
      lead: function (n, when) { return n === 1 ? 'L\'unica notizia ' + when : 'La più importante delle ' + n + ' ' + when; },
      other: function (rank, n, when) { return 'La numero ' + rank + ' per importanza, su ' + n + ' ' + when; },
      news: function (n) { return n === 1 ? '1 notizia' : n + ' notizie'; }, soon: 'in arrivo', missed: 'non uscita', editions: 'Edizioni di oggi',
      past: 'Giorni passati', nothingPast: 'Non ci sono ancora edizioni precedenti.', empty: 'Ancora nessuna edizione',
      open: 'Leggi la fonte', missing: 'Fonti non raggiunte: ', only: 'Questa edizione è disponibile solo in italiano.',
      language: 'Lingua'
    },
    en: {
      locale: 'en-GB', skip: 'Skip to content', docs: 'Documentation', credit: 'Based on', back: 'Back',
      name: { '08': 'Morning', '12': 'Midday', '20': 'Evening' },
      when: { '08': 'this morning\'s ', '12': 'today\'s midday ', '20': 'tonight\'s ' }, yesterday: 'yesterday\'s ',
      on: function (day, month) { return { after: ' of ' + day + ' ' + month }; },
      lead: function (n, when) {
        var before = typeof when === 'string' ? when : 'the ', after = when.after || '';
        if (n > 1) return 'The biggest of ' + before + n + ' stories' + after;
        return before.charAt(0).toUpperCase() + before.slice(1) + 'only story' + after;
      },
      other: function (rank, n, when) {
        return 'No. ' + rank + ' by importance of ' + (typeof when === 'string' ? when : 'the ') + n + ' stories' + (when.after || '');
      },
      news: function (n) { return n === 1 ? '1 story' : n + ' stories'; }, soon: 'coming', missed: 'not out', editions: 'Today\'s editions',
      past: 'Earlier days', nothingPast: 'There are no earlier editions yet.', empty: 'No editions yet',
      open: 'Read the source', missing: 'Sources not reached: ', only: 'This edition is only available in Italian.',
      language: 'Language'
    }
  };
  // the two editions of the day, each with its button
  var SLOTS = ['08', '20'], CLOCK = { '08': '8 am', '20': '8 pm' }, SHAPE = { '08': 'alba', '20': 'luna' };
  // The old 12:00 edition, and those from before there were several a day, are "midday".
  function slotOf(hour) { return SLOTS.indexOf(hour) < 0 ? '12' : hour; }
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var SITES = { hackernews: 'Hacker News', github: 'GitHub' }; // here the name on the source line is a person's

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

  // Names such as "Grok 5", "River-1" or "MiniCPM-o 5.5" stay on one line.
  function keep(node, text) {
    var name = /[A-Z][\w.]*(?:-[\w.]+)* \d[\d.]*\d?|[^\s-]+(?:-[^\s-]+)+/g, from = 0, found;
    node.textContent = '';
    while ((found = name.exec(text))) {
      if (found[0].length > 22) continue;
      node.appendChild(document.createTextNode(text.slice(from, found.index)));
      node.appendChild(el('span', { class: 'whole' }, found[0]));
      from = name.lastIndex;
    }
    node.appendChild(document.createTextNode(text.slice(from)));
    return node;
  }

  function formatDay(day, t, options) {
    return new Intl.DateTimeFormat(t.locale, Object.assign({ timeZone: 'UTC' }, options)).format(new Date(day + 'T12:00:00Z'));
  }
  function italianNow() {
    var parts = {};
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date()).forEach(function (p) { parts[p.type] = p.value; });
    return { day: parts.year + '-' + parts.month + '-' + parts.day, hour: Number(parts.hour) };
  }

  function setLanguage(lang) {
    var t = TEXT[lang];
    document.documentElement.lang = lang;
    document.querySelectorAll('[data-i18n]').forEach(function (node) { node.textContent = t[node.dataset.i18n]; });
  }

  // Highest score first; with the same score, the order of the edition decides.
  function byImportance(items) {
    return items.map(function (item, i) { return [item, i]; })
      .sort(function (a, b) { return (parseFloat(b[0].score) || 0) - (parseFloat(a[0].score) || 0) || a[1] - b[1]; })
      .map(function (pair) { return pair[0]; });
  }

  // ---------------------------------------------------------------- where the drops fall (art units)
  var DROP = 185;
  function dropsFor(seed, count) {
    var h = 7;
    for (var i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) % 2147483647;
    function rnd() { return (h = (h * 48271) % 2147483647) / 2147483647; }
    for (i = 0; i < 5; i++) rnd();
    var drops = [];
    for (i = 0; i < count; i++) {
      var r = DROP * Math.pow(i + 1, -0.72), best = null, room = -Infinity; // each drop smaller than the one before
      for (var k = 0; k < (i ? 30 : 1); k++) {
        var x = i ? 240 + rnd() * 690 : 570 + rnd() * 180, y = i ? 520 + rnd() * 700 : 720 + rnd() * 200;
        var free = drops.reduce(function (min, d) { return Math.min(min, Math.hypot(x - d.x, y - d.y) - d.r - r); }, Infinity);
        if (free > room || !best) { room = free; best = { x: x, y: y }; }
      }
      drops.push({ x: best.x, y: best.y, r: r, fall: Math.max(0.9, 1.6 - i * 0.1) });
    }
    return drops;
  }

  // ---------------------------------------------------------------- home
  var root, posts, ink = null, drawn = '', chosen = ''; // chosen: "day hour" of a tapped button

  // let the text reach the screen before the drawing is prepared
  function afterPaint(work) { requestAnimationFrame(function () { setTimeout(work, 0); }); }

  function dropInk() {
    if (ink) ink.destroy();
    ink = null;
  }

  // days[day][hour] = the post in the chosen language, or the other one when that is all there is
  function byDay(lang) {
    var days = {};
    posts.forEach(function (post) {
      var day = days[post.day] || (days[post.day] = {});
      if (!day[post.hour] || (day[post.hour].lang !== lang && post.lang === lang)) day[post.hour] = post;
    });
    return days;
  }

  function renderHome() {
    var lang = savedLang(), t = TEXT[lang], now = italianNow(), today = now.day, past = location.hash === '#giorni';
    var days = byDay(lang), order = Object.keys(days).sort().reverse();
    var newest = order[0], hours = newest ? Object.keys(days[newest]).sort() : [];
    // an edition without a button opens the home only when it is all there is
    var buttoned = hours.filter(function (h) { return SLOTS.indexOf(h) >= 0; });
    var first = (buttoned.length ? buttoned : hours).pop();
    var hour = hours.filter(function (h) { return newest + ' ' + h === chosen; })[0] || first;
    var latest = newest && days[newest][hour];
    var signature = [lang, today, past, latest && latest.url, root.clientWidth].join(' ');
    if (signature === drawn) { // same story: only the buttons may have changed, with the hour
      var line = root.querySelector('.editions');
      if (line) showEditions(line, t, now, days[today] || {}, latest);
      return;
    }
    drawn = signature;

    setLanguage(lang);
    dropInk();
    root.textContent = '';
    document.body.classList.toggle('past', past);
    // the edition without a button stays listed even when it is the one on the home page
    if (past) renderPast(t, today, days, order, SLOTS.indexOf(hour) < 0 ? null : latest);
    else renderLatest(lang, t, now, newest, hour, latest, days[today] || {});
    window.scrollTo(0, 0);
  }

  // Slots seen empty today, remembered across the reload of a resumed app: true when one has just arrived.
  function arrived(id, out) {
    try {
      if (!out) { sessionStorage.setItem(id, '1'); return false; }
      var was = sessionStorage.getItem(id);
      sessionStorage.removeItem(id);
      return !!was;
    } catch (e) { return false; } // private mode
  }

  // Today's editions: a shape each, filled with ink once it is out, black for the one on screen.
  function showEditions(line, t, now, todays, shown) {
    var built = root.dataset.editions === '1' ? ['08'] : SLOTS; // the EDIZIONI setting
    var list = SLOTS.filter(function (slot) { return todays[slot] || built.indexOf(slot) >= 0; }).map(function (slot) {
      var post = todays[slot];
      return {
        slot: slot, post: post, state: !post ? 'in-arrivo' : post === shown ? 'aperta' : 'uscita',
        // two hours past its time, an edition that is not there did not come out
        said: post ? t.news(post.news) : now.hour < Number(slot) + 2 ? t.soon : t.missed
      };
    });
    var key = list.map(function (item) { return item.state + item.said; }).join();
    if (line.dataset.drawn === key) return;
    line.dataset.drawn = key;
    var focused = line.contains(document.activeElement) && document.activeElement.dataset.slot;
    line.textContent = '';
    list.forEach(function (item) {
      var button = el('button', { type: 'button', 'data-slot': item.slot });
      var shape = el('span', { class: 'shape' }), words = el('span', {});
      function image(state, name) {
        shape.appendChild(el('img', { class: name, src: 'assets/edizioni/' + SHAPE[item.slot] + '-' + state + '.webp', alt: '', width: 112, height: 112 }));
      }
      if (arrived('horizon-empty ' + now.day + ' ' + item.slot, item.post)) {
        button.className = 'fill';
        image('in-arrivo', 'outline');
      }
      image(item.state, 'now');
      words.appendChild(el('b', {}, CLOCK[item.slot]));
      words.appendChild(document.createTextNode(' ')); // heard as two words, not one
      words.appendChild(el('small', {}, item.said));
      button.appendChild(shape);
      button.appendChild(words);
      if (item.post) {
        button.setAttribute('aria-pressed', item.state === 'aperta');
        button.onclick = function () {
          chosen = now.day + ' ' + item.slot;
          renderHome();
          root.querySelector('[data-slot="' + item.slot + '"]').focus();
        };
      } else {
        button.disabled = true;
      }
      line.appendChild(button);
    });
    if (focused) line.querySelector('[data-slot="' + focused + '"]').focus();
  }

  function renderLatest(lang, t, now, newest, hour, latest, todays) {
    var today = now.day;
    var canvas = el('canvas', { class: 'ink', 'aria-hidden': 'true' });
    var top = el('header', { class: 'top' });
    top.appendChild(el('p', {}, 'Horizon, ' + formatDay(today, t, { day: 'numeric', month: 'long' })));
    var languages = el('div', { class: 'lang', role: 'group', 'aria-label': t.language });
    ['it', 'en'].forEach(function (code) {
      var button = el('button', { type: 'button', lang: code, 'data-lang': code, 'aria-label': code === 'it' ? 'Italiano' : 'English', 'aria-pressed': code === lang }, code.toUpperCase());
      button.onclick = function () {
        saveLang(code);
        renderHome();
        root.querySelector('.lang [data-lang="' + code + '"]').focus();
      };
      languages.appendChild(button);
    });
    top.appendChild(languages);

    var picks = el('div', { class: 'picks' });
    var bottom = el('div', { class: 'bottom' });
    var title = el('h1', {}), why = el('p', { class: 'why', 'aria-live': 'polite' });
    [canvas, top, picks, el('div', { class: 'gap' }), bottom].forEach(function (node) { root.appendChild(node); });
    bottom.appendChild(title);

    var items = latest ? byImportance(latest.items || []) : [];
    var n = items.length;
    if (n) bottom.appendChild(why);
    else title.textContent = t.empty;
    var line = el('div', { class: 'editions', role: 'group', 'aria-label': t.editions });
    bottom.appendChild(line);
    showEditions(line, t, now, todays, latest);
    bottom.appendChild(el('a', { class: 'quiet', href: '#giorni' }, t.past));
    if (!n) return;

    var yesterday = new Date(Date.parse(today + 'T12:00:00Z') - 86400000).toISOString().slice(0, 10);
    var when = newest === today ? t.when[slotOf(hour)] : newest === yesterday ? t.yesterday
      : t.on(Number(newest.slice(8)), formatDay(newest, t, { month: 'long' }));
    var text = new DOMParser();
    function plain(html) { return text.parseFromString(html, 'text/html').body.textContent; }

    function pick(rank) {
      // the first story is at the top of the page already: no anchor, so its drop of ink stays in sight
      var item = items[rank], link = el('a', { href: latest.url + (rank && item.id ? '#' + item.id : '') });
      title.textContent = '';
      title.appendChild(keep(link, plain(item.title)));
      why.textContent = rank ? t.other(rank + 1, n, when) : t.lead(n, when);
    }
    pick(0);

    var mine = drawn;
    afterPaint(function () {
      if (mine !== drawn || !canvas.isConnected) return; // another view took its place meanwhile
      // canvas from the top of the screen down to the title
      function limits() {
        var base = root.getBoundingClientRect().top;
        return { top: top.getBoundingClientRect().bottom - base, floor: bottom.getBoundingClientRect().top - base };
      }
      function fade() {
        var l = limits();
        return [l.top - 4, l.top + 60, l.floor - 64, l.floor - 6];
      }
      var edge = limits(), width = root.clientWidth;
      canvas.style.height = Math.round(edge.floor + 30) + 'px';
      var room = edge.floor - edge.top;
      var scale = Math.min(width / 1170, Math.max(room / 1350, width / 1170 * 0.55)); // long title, small screen: smaller drawing
      var seed = newest + ' ' + hour, drops = dropsFor(seed, n);
      ink = window.Ink(canvas, {
        seed: seed, drops: drops, fade: fade(),
        view: { scale: scale, x: 0, y: 0 }, center: [width / 2, edge.top + room / 2],
        tap: pick, restored: function () { drawn = ''; renderHome(); }
      });

      // The same drops for keyboard and screen readers; a finger touches the ink itself.
      drops.forEach(function (drop, rank) {
        var spot = el('button', { type: 'button', class: 'drop', 'aria-label': plain(items[rank].title) });
        spot.style.left = (ink.view.x + drop.x * scale) + 'px';
        spot.style.top = (ink.view.y + drop.y * scale) + 'px';
        spot.onclick = function () { pick(rank); };
        picks.appendChild(spot);
      });
      // a longer title, or the font arriving, moves the edge of the text
      if (window.ResizeObserver) {
        var watch = new ResizeObserver(function () {
          if (!bottom.isConnected) watch.disconnect();
          else if (ink) ink.setFade(fade());
        });
        watch.observe(bottom);
      }
    });
  }

  function renderPast(t, today, days, order, latest) {
    root.appendChild(el('a', { class: 'quiet back', href: '#' }, t.back));
    root.appendChild(el('h1', {}, t.past));
    var any = false;
    order.forEach(function (day) {
      var hours = Object.keys(days[day]).sort().reverse().filter(function (hour) { return days[day][hour] !== latest; });
      if (!hours.length) return;
      any = true;
      var section = el('section', {});
      var name = formatDay(day, t, { weekday: 'long', day: 'numeric', month: 'long' });
      section.appendChild(el('h2', {}, name.charAt(0).toUpperCase() + name.slice(1)));
      hours.forEach(function (hour) {
        var post = days[day][hour];
        section.appendChild(el('a', { href: post.url }, t.name[slotOf(hour)] + ', ' + t.news(post.news)));
      });
      root.appendChild(section);
    });
    if (!any) root.appendChild(el('p', {}, t.nothingPast));
  }

  // ---------------------------------------------------------------- one edition
  function readStory(main, h3) {
    var story = { nodes: [], id: '', text: [], context: [] };
    var before = h3.previousElementSibling;
    var anchor = before && before.querySelector('a[id^="item-"]');
    if (anchor) story.id = anchor.id;
    for (var node = h3.nextElementSibling; node && !/^(H2|H3|HR)$/.test(node.tagName); node = node.nextElementSibling) {
      if (node.querySelector('a[id^="item-"]') || node.classList.contains('repo-day-line')) break;
      if (node.classList.contains('source-line')) story.source = node;
      else if (node.tagName === 'P' && !node.classList.contains('tag-line')) {
        var lead = node.querySelector('strong:first-child');
        if (lead && lead.textContent.charAt(0) === '「') { lead.remove(); story.context.push(node); }
        else story.text.push(node);
      }
    }
    var link = h3.querySelector('a[href]');
    story.url = link && link.href;
    story.score = (h3.textContent.match(/([\d.]+)\/10/) || [])[1];
    story.title = link ? link.textContent : h3.textContent.replace(/\s*⭐️?.*$/, '');
    return story;
  }

  function sourceLine(story, t, day) {
    var line = el('p', { class: 'source' }), said = '';
    if (story.source) {
      var parts = story.source.textContent.trim().split(' · ');
      if (story.source.querySelector('a')) parts.pop(); // the discussion link
      var name = SITES[parts[0]] || parts[1] || parts[0];
      var date = parts.length > 2 ? parts[parts.length - 1] : '';
      var numbers = date.match(/^(\d{1,2})\/(\d{1,2})/), words = date.match(/^([A-Z][a-z]{2}) (\d{1,2})/);
      var month = numbers ? Number(numbers[2]) : words ? MONTHS.indexOf(words[1]) + 1 : 0;
      if (month) {
        var number = numbers ? numbers[1] : words[2];
        var year = Number(day.slice(0, 4)) - (month > Number(day.slice(5, 7)) ? 1 : 0);
        date = formatDay(year + '-' + String(month).padStart(2, '0') + '-' + String(number).padStart(2, '0'), t, { day: 'numeric', month: 'long' });
      }
      said = [name, date].filter(Boolean).join(', ') + '. ';
    }
    line.appendChild(document.createTextNode(said));
    if (story.url) line.appendChild(el('a', { href: story.url }, t.open));
    return line;
  }

  function buildStory(story, rank, count, t, day) {
    var lead = rank === 0;
    var box = el(lead ? 'article' : 'details', { class: 'story' + (lead ? ' lead' : '') });
    if (story.id && !lead) box.id = story.id;
    var title = keep(el(lead ? 'h1' : 'h2', {}), story.title);
    if (lead) {
      box.appendChild(title);
    } else {
      title.style.fontSize = (27 - (count > 2 ? (rank - 1) * 7 / (count - 2) : 0)).toFixed(1) + 'px';
      var summary = el('summary', {});
      summary.appendChild(title);
      box.appendChild(summary);
    }
    story.text.forEach(function (node) { box.appendChild(node); });
    story.context.forEach(function (node) { node.className = 'context'; box.appendChild(node); });
    box.appendChild(sourceLine(story, t, day));
    return box;
  }

  function editionInk(seed) {
    var canvas = document.querySelector('.masthead canvas');
    var width = canvas.clientWidth, height = canvas.clientHeight, scale = Math.min(width / 1170, height / 1080);
    var title = canvas.parentNode.clientHeight; // where the text begins
    dropInk();
    ink = window.Ink(canvas, {
      seed: seed, drops: [{ x: 820, y: 290, r: 175, fall: 0.5 }], // the drop of the first story
      view: { scale: scale, x: width - 1170 * scale, y: 0 },
      fade: [-2, -1, title - 120, title - 4],
      restored: function () { editionInk(seed); }
    });
  }

  function renderEdition() {
    var lang = document.documentElement.lang === 'en' ? 'en' : 'it', t = TEXT[lang];
    var main = document.getElementById('content'), data = document.body.dataset;
    setLanguage(lang);

    var headings = Array.prototype.slice.call(main.querySelectorAll(':scope > h3'));
    if (headings.length) { // an edition without news stays as it was written
      var stories = byImportance(headings.map(function (h3) { return readStory(main, h3); }));
      var boxes = stories.map(function (story, rank) { return buildStory(story, rank, stories.length, t, data.day); });
      var repo = main.querySelector(':scope > .repo-day-line');
      main.textContent = '';
      boxes.forEach(function (box) { main.appendChild(box); });
      if (repo) main.appendChild(repo);
      document.body.classList.add('ready');
      afterPaint(function () { editionInk(data.day + ' ' + data.hour); });

      var target = location.hash && document.getElementById(location.hash.slice(1));
      if (target && target.tagName === 'DETAILS') {
        target.open = true;
        target.scrollIntoView();
      } else {
        window.scrollTo(0, 0);
      }
    }

    if (data.missing) main.appendChild(el('p', { class: 'only' }, t.missing + data.missing));
    var wanted = savedLang();
    if (wanted !== lang && !document.querySelector('link[rel="alternate"][hreflang="' + wanted + '"]')) {
      main.appendChild(el('p', { class: 'only', role: 'status' }, TEXT[wanted].only));
    }
  }

  // Editions arrive while the app stays open: look for them again.
  function look() {
    if (document.hidden) return;
    renderHome(); // the hour alone changes a label
    fetch(location.pathname, { cache: 'no-cache' }).then(function (response) { return response.ok ? response.text() : ''; }).then(function (html) {
      var fresh = new DOMParser().parseFromString(html, 'text/html').getElementById('editions');
      if (fresh) { posts = JSON.parse(fresh.textContent); renderHome(); }
    }).catch(function () { /* offline: what is on screen stays */ });
  }

  document.addEventListener('DOMContentLoaded', function () {
    root = document.getElementById('home');
    var data = document.getElementById('editions');
    if (root && data) {
      posts = JSON.parse(data.textContent);
      renderHome();
      window.addEventListener('hashchange', renderHome);
      window.addEventListener('resize', renderHome); // only a new width redraws
      setInterval(look, 300000);
      document.addEventListener('visibilitychange', look);
      // Back from an edition, the language may have changed there.
      window.addEventListener('pageshow', function (event) { if (event.persisted) renderHome(); });
    } else if (document.body.classList.contains('edition')) {
      renderEdition();
    }
  });
})();
