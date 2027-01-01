/* Ink: drops of black points carried by a still current, one drop per news story.
   Real-time version of the recipe used to draw the design: same current, same particles.
   WebGL2 moves the points on the graphics card; without it the same drawing is made once, still.
   Everything is measured in "art units": 1170 of them are the width of the reference phone. */
(function () {
  'use strict';

  var GRID = 512, PERIOD = 1700, STEPS = 70;
  var DENSITY = 18;       // particles per art unit² of drop area
  var PAPER_DOTS = 95;    // the recipe's density, which its tone values are tuned for, a touch darker

  // Same text, same numbers: an edition always draws the same picture.
  function random(text) {
    var h = 2166136261;
    for (var i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return function () {
      h = (h + 0x6D2B79F5) | 0;
      var t = Math.imul(h ^ (h >>> 15), 1 | h);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------------------------------------------------------------- the current: curl of periodic noise
  function addNoise(rand, cells, out, weight) {
    var gx = new Float32Array(cells * cells), gy = new Float32Array(cells * cells), i;
    for (i = 0; i < gx.length; i++) { var a = rand() * 6.2832; gx[i] = Math.cos(a); gy[i] = Math.sin(a); }
    // columns repeat on every row: work them out once
    var left = new Int32Array(GRID), right = new Int32Array(GRID), part = new Float32Array(GRID), ease = new Float32Array(GRID);
    for (var x = 0; x < GRID; x++) {
      var u = x * cells / GRID, x0 = u | 0, t = u - x0;
      left[x] = x0; right[x] = (x0 + 1) % cells; part[x] = t; ease[x] = t * t * t * (t * (t * 6 - 15) + 10);
    }
    for (var y = 0, n = 0; y < GRID; y++) {
      var v = y * cells / GRID, y0 = v | 0, ty = v - y0, sy = ty * ty * ty * (ty * (ty * 6 - 15) + 10);
      var above = y0 * cells, below = (y0 + 1) % cells * cells;
      for (x = 0; x < GRID; x++, n++) {
        var p = above + left[x], q = above + right[x], r = below + left[x], w = below + right[x], tx = part[x], sx = ease[x];
        var top = (gx[p] * tx + gy[p] * ty) * (1 - sx) + (gx[q] * (tx - 1) + gy[q] * ty) * sx;
        var low = (gx[r] * tx + gy[r] * (ty - 1)) * (1 - sx) + (gx[w] * (tx - 1) + gy[w] * (ty - 1)) * sx;
        out[n] += weight * (top * (1 - sy) + low * sy);
      }
    }
  }

  function current(rand) {
    var field = new Float32Array(GRID * GRID * 2);
    // wide swirls, medium ones, fine filaments
    [[[4, 8, 16], 1.1], [[9, 18, 36], 0.8], [[26, 52, 104], 0.5]].forEach(function (layer) {
      var psi = new Float32Array(GRID * GRID), dx = new Float32Array(GRID * GRID), dy = new Float32Array(GRID * GRID);
      layer[0].forEach(function (cells, k) { addNoise(rand, cells, psi, Math.pow(1.9, -k)); });
      var sum = 0, x, y, i;
      for (y = 0; y < GRID; y++) {
        for (x = 0; x < GRID; x++) {
          i = y * GRID + x;
          dx[i] = psi[y * GRID + (x + 1) % GRID] - psi[y * GRID + (x + GRID - 1) % GRID];
          dy[i] = psi[(y + 1) % GRID * GRID + x] - psi[(y + GRID - 1) % GRID * GRID + x];
          sum += dx[i] * dx[i] + dy[i] * dy[i];
        }
      }
      var scale = 1.11 * layer[1] / Math.sqrt(sum / (2 * GRID * GRID)); // the recipe's speed
      for (i = 0; i < psi.length; i++) { field[2 * i] += dy[i] * scale; field[2 * i + 1] -= dx[i] * scale; }
    });
    return field;
  }

  // Bilinear and wrapping, as the graphics card samples it.
  function advect(field, particles, from, to, steps) {
    var pos = particles.pos, move = particles.move;
    for (var n = from; n < to; n++) {
      var x = pos[2 * n], y = pos[2 * n + 1], a = move[2 * n], fall = move[2 * n + 1];
      for (var s = 0; s < steps; s++) {
        var u = x / PERIOD * GRID - 0.5, v = y / PERIOD * GRID - 0.5, u0 = Math.floor(u), v0 = Math.floor(v);
        var tx = u - u0, ty = v - v0;
        var c0 = u0 & (GRID - 1), c1 = (u0 + 1) & (GRID - 1), r0 = (v0 & (GRID - 1)) * GRID, r1 = ((v0 + 1) & (GRID - 1)) * GRID;
        var i = 2 * (r0 + c0), j = 2 * (r0 + c1), k = 2 * (r1 + c0), l = 2 * (r1 + c1);
        x += a * ((field[i] * (1 - tx) + field[j] * tx) * (1 - ty) + (field[k] * (1 - tx) + field[l] * tx) * ty);
        y += a * ((field[i + 1] * (1 - tx) + field[j + 1] * tx) * (1 - ty) + (field[k + 1] * (1 - tx) + field[l + 1] * tx) * ty) + fall;
      }
      pos[2 * n] = x; pos[2 * n + 1] = y;
    }
  }

  function particles(rand, drops, density) {
    var counts = drops.map(function (d) { return Math.round(density * d.r * d.r); });
    var total = counts.reduce(function (a, b) { return a + b; }, 0);
    var pos = new Float32Array(total * 2), move = new Float32Array(total * 2), home = new Float32Array(total * 3), n = 0;
    // a million points: a generator and a table written out here are several times faster than calls
    var seed = (rand() * 4294967296) | 1, STEP = 4096, unit = 1 / 4294967296;
    var circle = new Float32Array(STEP * 2), spread = new Float32Array(STEP);
    for (var k = 0; k < STEP; k++) {
      circle[2 * k] = Math.cos(k * 6.2832 / STEP); circle[2 * k + 1] = Math.sin(k * 6.2832 / STEP);
      spread[k] = Math.pow((k + 0.5) / STEP, 1.1);
    }
    drops.forEach(function (d, index) {
      for (var i = 0; i < counts[index]; i++, n++) {
        seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
        var at = 2 * (seed >>> 20);
        seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
        var q = Math.sqrt((seed >>> 0) * unit);
        seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
        var age = spread[seed >>> 20];
        pos[2 * n] = d.x + circle[at] * q * d.r;
        pos[2 * n + 1] = d.y + circle[at + 1] * q * d.r * 0.8;
        move[2 * n] = age * d.r / 24; move[2 * n + 1] = d.fall * age;
        home[3 * n] = d.x; home[3 * n + 1] = d.y; home[3 * n + 2] = index;
      }
    });
    return { pos: pos, move: move, home: home, count: total, counts: counts };
  }

  // A few hundred points per drop, followed to the end: where each story's ink ends up, for tapping.
  function landings(field, set) {
    var picked = [], owner = [], start = 0;
    set.counts.forEach(function (count, index) {
      var stride = Math.max(1, Math.floor(count / 300));
      for (var i = start; i < start + count; i += stride) { picked.push(i); owner.push(index); }
      start += count;
    });
    var some = { pos: new Float32Array(picked.length * 2), move: new Float32Array(picked.length * 2) };
    picked.forEach(function (i, k) {
      some.pos.set([set.pos[2 * i], set.pos[2 * i + 1]], 2 * k);
      some.move.set([set.move[2 * i], set.move[2 * i + 1]], 2 * k);
    });
    advect(field, some, 0, picked.length, STEPS);
    return { pos: some.pos, owner: owner };
  }

  // ---------------------------------------------------------------- shaders
  var HEAD = '#version 300 es\nprecision highp float;\n';
  var MOVE = HEAD + 'layout(location=0) in vec2 pos; layout(location=1) in vec2 move;' +
    'uniform sampler2D field; uniform int steps; out vec2 next;' +
    'void main(){ vec2 p=pos; for(int i=0;i<steps;i++){ p+=texture(field,p/1700.).rg*move.x; p.y+=move.y; } next=p; }';
  var NOTHING = HEAD + 'out vec4 color; void main(){ color=vec4(0.); }';
  // The drop falls into place, then the current opens it.
  var DOT = HEAD + 'layout(location=0) in vec2 pos; layout(location=2) in vec3 home;' +
    'uniform vec3 view; uniform vec2 size; uniform float time; out float weight;' +
    'void main(){ float g=clamp((time-home.z*.12)/.55,0.,1.); g=1.-pow(1.-g,3.);' +
    ' vec2 p=mix(home.xy,pos,g); p.y-=(1.-g)*220.;' +
    ' float h=fract(sin(float(gl_VertexID%9973)*12.9898)*43758.5453);' +
    ' weight=(.6+.8*h)*step(.001,g);' +
    ' gl_Position=vec4((p*view.x+view.yz)/size*2.-1.,0.,1.); gl_PointSize=1.; }';
  var ADD = HEAD + 'in float weight; out vec4 color; void main(){ color=vec4(weight,0.,0.,1.); }';
  var FULL = HEAD + 'void main(){ gl_Position=vec4(vec2(gl_VertexID==1?3.:-1., gl_VertexID==2?3.:-1.),0.,1.); }';
  var SHOW = HEAD + 'uniform sampler2D dens, push; uniform vec2 size; uniform float tone, time, unit; uniform vec4 fade; out vec4 color;' +
    'void main(){ vec2 q=vec2(gl_FragCoord.x, size.y-gl_FragCoord.y); vec2 uv=q/size;' +
    ' vec2 drift=unit*vec2(sin(uv.y*9.+time*.11)+.5*sin(uv.y*23.-time*.07)+.3*sin(uv.x*31.+time*.13),' +
    '                     sin(uv.x*11.-time*.09)+.5*sin(uv.x*29.+time*.05)+.3*sin(uv.y*37.-time*.12));' +
    ' vec2 move=drift*smoothstep(0.,4.,time)-texture(push,uv).rg*unit/3.;' +
    // nothing to fetch beyond the canvas: still at its edges, or the last pixels smear into stripes
    ' move*=smoothstep(0.,60.,min(min(q.x,size.x-q.x),min(q.y,size.y-q.y)));' +
    ' vec2 s=(q+move)/size;' +
    ' float d=tone*(textureLod(dens,s,0.).r+.21*textureLod(dens,s,3.).r);' +
    ' float a=1.-exp(-pow(max(d,0.),.92));' +
    ' a*=smoothstep(fade.x,fade.y,q.y)*(1.-smoothstep(fade.z,fade.w,q.y));' +
    ' color=vec4(vec3(14.,17.,22.)/255.*a,a); }';

  function program(gl, vertex, fragment, varyings) {
    var p = gl.createProgram();
    [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]].forEach(function (part) {
      var shader = gl.createShader(part[0]);
      gl.shaderSource(shader, part[1]); gl.compileShader(shader); gl.attachShader(p, shader);
    });
    if (varyings) gl.transformFeedbackVaryings(p, varyings, gl.SEPARATE_ATTRIBS);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    var uniforms = {};
    return {
      use: function () { gl.useProgram(p); },
      at: function (name) { return name in uniforms ? uniforms[name] : (uniforms[name] = gl.getUniformLocation(p, name)); }
    };
  }

  function texture(gl, unit, format, type, layout, width, height, data, wrap, min) {
    var t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, format, width, height, 0, layout, type, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min || gl.LINEAR);
    return t;
  }

  // ---------------------------------------------------------------- moving picture
  var PUSH_W = 32, PUSH_H = 64;

  function gpu(canvas, gl, field, set, frame, still) {
    var move = program(gl, MOVE, NOTHING, ['next']), dot = program(gl, DOT, ADD), show = program(gl, FULL, SHOW);
    var w = canvas.width, h = canvas.height;
    texture(gl, 0, gl.RG16F, gl.FLOAT, gl.RG, GRID, GRID, field, gl.REPEAT);
    var dens = texture(gl, 1, gl.R16F, gl.HALF_FLOAT, gl.RED, w, h, null, gl.CLAMP_TO_EDGE, gl.LINEAR_MIPMAP_LINEAR);
    var push = new Float32Array(PUSH_W * PUSH_H * 2), pushed = false;
    texture(gl, 2, gl.RG16F, gl.FLOAT, gl.RG, PUSH_W, PUSH_H, push, gl.CLAMP_TO_EDGE);
    var target = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, dens, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('float targets');

    function buffer(data, usage) {
      var b = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, usage);
      return b;
    }
    var pos = [buffer(set.pos, gl.DYNAMIC_COPY), buffer(set.pos.byteLength, gl.DYNAMIC_COPY)];
    var moves = buffer(set.move, gl.STATIC_DRAW), homes = buffer(set.home, gl.STATIC_DRAW);
    function attribute(index, data, size) {
      gl.bindBuffer(gl.ARRAY_BUFFER, data);
      gl.enableVertexAttribArray(index);
      gl.vertexAttribPointer(index, size, gl.FLOAT, false, 0, 0);
    }
    var arrays = [0, 1].map(function (i) {
      var a = gl.createVertexArray();
      gl.bindVertexArray(a);
      attribute(0, pos[i], 2); attribute(1, moves, 2); attribute(2, homes, 3);
      return a;
    });
    var empty = gl.createVertexArray();
    var feedback = gl.createTransformFeedback(), at = 0, done = 0;
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    function step(steps) {
      move.use();
      gl.uniform1i(move.at('field'), 0); gl.uniform1i(move.at('steps'), steps);
      gl.bindVertexArray(arrays[at]);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, feedback);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, pos[1 - at]);
      gl.enable(gl.RASTERIZER_DISCARD);
      gl.beginTransformFeedback(gl.POINTS);
      gl.drawArrays(gl.POINTS, 0, set.count);
      gl.endTransformFeedback();
      gl.disable(gl.RASTERIZER_DISCARD);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
      at = 1 - at; done += steps;
    }

    function splat(time) {
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      dot.use();
      gl.uniform3f(dot.at('view'), frame.scale, frame.x, frame.y);
      gl.uniform2f(dot.at('size'), w, h); gl.uniform1f(dot.at('time'), time);
      gl.bindVertexArray(arrays[at]);
      gl.drawArrays(gl.POINTS, 0, set.count);
      gl.disable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindTexture(gl.TEXTURE_2D, dens); gl.generateMipmap(gl.TEXTURE_2D);
    }

    function paint(time) {
      gl.viewport(0, 0, w, h);
      show.use();
      gl.uniform1i(show.at('dens'), 1); gl.uniform1i(show.at('push'), 2);
      gl.uniform2f(show.at('size'), w, h);
      gl.uniform1f(show.at('tone'), frame.tone); gl.uniform1f(show.at('unit'), 3 * frame.ratio);
      gl.uniform1f(show.at('time'), still ? 0 : time);
      gl.uniform4fv(show.at('fade'), frame.fade);
      gl.bindVertexArray(empty);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    var settled = set.counts.length * 0.12 + 0.55, drawn = -1;
    return {
      draw: function (time) {
        var x = still ? 1 : Math.min(1, Math.max(0, (time - 0.15) / 2.5));
        var wanted = Math.round(STEPS * x * x * (3 - 2 * x));
        var changed = wanted > done || (!still && drawn < settled);
        if (wanted > done) step(wanted - done);
        if (changed) { drawn = still ? settled : time; splat(drawn); }
        if (pushed) {
          var left = 0;
          for (var i = 0; i < push.length; i++) { push[i] *= 0.985; left = Math.max(left, Math.abs(push[i])); }
          pushed = left > 0.2;
          gl.activeTexture(gl.TEXTURE2);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, PUSH_W, PUSH_H, gl.RG, gl.FLOAT, push);
        }
        paint(time);
        return changed || pushed;
      },
      // a finger at (x, y) moving by (dx, dy), all in CSS pixels: the ink nearby goes along
      touch: function (x, y, dx, dy) {
        var cw = canvas.clientWidth / PUSH_W, ch = canvas.clientHeight / PUSH_H;
        for (var row = 0; row < PUSH_H; row++) {
          for (var col = 0; col < PUSH_W; col++) {
            var far = Math.pow((col + 0.5) * cw - x, 2) + Math.pow((row + 0.5) * ch - y, 2);
            var near = Math.exp(-far / 3600);
            if (near < 0.01) continue;
            var i = 2 * (row * PUSH_W + col);
            push[i] = Math.max(-45, Math.min(45, push[i] + dx * near));
            push[i + 1] = Math.max(-45, Math.min(45, push[i + 1] + dy * near));
          }
        }
        pushed = true;
      },
      release: function () { var lose = gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext(); }
    };
  }

  // ---------------------------------------------------------------- still picture, without WebGL2
  function flat(canvas, field, set, frame) {
    var context = canvas.getContext('2d');
    if (!context) return { draw: function () {}, touch: function () {}, release: function () {} };
    var w = canvas.width, h = canvas.height, dens = new Float32Array(w * h);
    advect(field, set, 0, set.count, STEPS);
    for (var n = 0; n < set.count; n++) {
      var x = Math.floor(set.pos[2 * n] * frame.scale + frame.x), y = Math.floor(set.pos[2 * n + 1] * frame.scale + frame.y);
      if (x >= 0 && y >= 0 && x < w && y < h) dens[y * w + x] += 1;
    }
    function smooth(a, b, v) { var t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); }
    return {
      draw: function () {
        var image = context.createImageData(w, h), f = frame.fade;
        for (var row = 0, i = 0; row < h; row++) {
          var keep = smooth(f[0], f[1], row) * (1 - smooth(f[2], f[3], row));
          for (var col = 0; col < w; col++, i++) {
            var a = (1 - Math.exp(-Math.pow(dens[i] * frame.tone, 0.92))) * keep;
            image.data[4 * i] = 14; image.data[4 * i + 1] = 17; image.data[4 * i + 2] = 22; image.data[4 * i + 3] = 255 * a;
          }
        }
        context.putImageData(image, 0, 0);
        return false;
      },
      touch: function () {},
      release: function () {}
    };
  }

  /* Draws `drops` (art units: x, y, r, fall) on `canvas`.
     view = {scale, x, y}: CSS pixels per art unit and where art (0, 0) lands.
     center = [x, y], optional: put the middle of the ink there instead of using view.x and view.y.
     fade = [topFrom, topTo, bottomFrom, bottomTo] in CSS pixels: no ink above the first or below the last.
     tap(index) is called with the story whose ink was touched. */
  window.Ink = function (canvas, options) {
    var width = canvas.clientWidth, height = canvas.clientHeight;
    var still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var rand = random(options.seed), field = current(rand);
    var view = options.view;
    var area = options.drops.reduce(function (sum, d) { return sum + d.r * d.r; }, 0);
    var density = Math.min(DENSITY, 1300000 / area);

    function frameFor(ratio, dots) {
      canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
      var scale = view.scale * ratio;
      return {
        ratio: ratio, scale: scale, x: view.x * ratio, y: view.y * ratio,
        tone: 0.095 * PAPER_DOTS * scale * scale / dots,
        fade: options.fade.map(function (v) { return v * ratio; })
      };
    }

    var set = particles(rand, options.drops, density);
    var landed = landings(field, set);
    if (options.center) { // the current carries the ink: centre where it ends up, not where it fell
      var middle = [0, 1].map(function (axis) {
        var all = landed.owner.map(function (_, i) { return landed.pos[2 * i + axis]; }).sort(function (a, b) { return a - b; });
        return (all[Math.floor(all.length * 0.04)] + all[Math.floor(all.length * 0.96)]) / 2;
      });
      view = { scale: view.scale, x: options.center[0] - middle[0] * view.scale, y: options.center[1] - middle[1] * view.scale };
    }
    var frame, engine, gl = null;
    try {
      // a graphics card imitated by the processor would crawl: the still picture is the better answer there
      gl = canvas.getContext('webgl2', { premultipliedAlpha: true, antialias: false, failIfMajorPerformanceCaveat: true });
      if (gl && gl.getExtension('EXT_color_buffer_float')) {
        frame = frameFor(Math.min(window.devicePixelRatio || 1, 2), density);
        engine = gpu(canvas, gl, field, set, frame, still);
      }
    } catch (error) {
      engine = null;
    }
    if (!engine) {
      // a canvas that has tried WebGL cannot draw in 2D: take a fresh one
      if (gl) { var fresh = canvas.cloneNode(); canvas.replaceWith(fresh); canvas = fresh; }
      set = particles(random(options.seed), options.drops, density / 4);
      frame = frameFor(1, density / 4);
      engine = flat(canvas, field, set, frame);
      still = true;
    }
    canvas.dataset.engine = still ? 'still' : 'moving';

    var time = 0, last = null, request = null, odd = false, down = null, alive = true;

    function tick(now) {
      if (last !== null) time += Math.min(0.1, (now - last) / 1000);
      last = now;
      odd = !odd;
      // once the drops have opened the movement is very slow: half the frames are enough, and spare the battery
      if (time < 3.2 || odd || down) engine.draw(time);
      request = requestAnimationFrame(tick);
    }
    function run() {
      if (alive && !still && request === null && !document.hidden) { last = null; request = requestAnimationFrame(tick); }
    }
    function stop() {
      if (request !== null) cancelAnimationFrame(request);
      request = null;
    }
    function visibility() {
      if (document.hidden) stop(); else run();
      canvas.dataset.running = String(request !== null);
    }
    document.addEventListener('visibilitychange', visibility);

    function local(event) {
      var box = canvas.getBoundingClientRect();
      return { x: event.clientX - box.left, y: event.clientY - box.top };
    }
    function hit(x, y) {
      var ax = (x - view.x) / view.scale, ay = (y - view.y) / view.scale, best = -1, near = Math.pow(32 / view.scale, 2);
      for (var i = 0; i < landed.owner.length; i++) {
        var far = Math.pow(landed.pos[2 * i] - ax, 2) + Math.pow(landed.pos[2 * i + 1] - ay, 2);
        if (far < near) { near = far; best = landed.owner[i]; }
      }
      return best;
    }
    canvas.addEventListener('pointerdown', function (event) {
      down = local(event); down.from = { x: down.x, y: down.y };
    });
    canvas.addEventListener('pointermove', function (event) {
      if (!down) return;
      var p = local(event);
      if (!still) engine.touch(p.x, p.y, p.x - down.x, p.y - down.y);
      down.x = p.x; down.y = p.y;
    });
    canvas.addEventListener('pointercancel', function () { down = null; });
    canvas.addEventListener('pointerup', function (event) {
      if (!down) return;
      var p = local(event), moved = Math.hypot(p.x - down.from.x, p.y - down.from.y);
      down = null;
      if (moved > 10 || !options.tap) return;
      var index = hit(p.x, p.y);
      if (index >= 0) options.tap(index);
    });
    canvas.addEventListener('webglcontextlost', function (event) { event.preventDefault(); stop(); });
    canvas.addEventListener('webglcontextrestored', function () { if (alive && options.restored) options.restored(); });

    if (still) engine.draw(0); else run();
    canvas.dataset.running = String(request !== null);

    return {
      view: view,
      setFade: function (fade) {
        frame.fade = fade.map(function (v) { return v * frame.ratio; });
        if (still) engine.draw(0);
      },
      destroy: function () {
        alive = false; stop();
        document.removeEventListener('visibilitychange', visibility);
        engine.release();
      }
    };
  };
})();
