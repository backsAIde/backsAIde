// Small slideshow for the backsAIde coming-soon page. Own code, no library, no cookies, no storage.
// Without JavaScript the page shows all pictures one below the other (see the noscript block).
(function () {
  'use strict';
  var root = document.querySelector('[data-show]');
  if (!root) return;
  var slides = Array.prototype.slice.call(root.querySelectorAll('.slide'));
  var caption = root.querySelector('[data-caption]');
  var dotsBox = root.querySelector('[data-dots]');
  var playBtn = root.querySelector('[data-play]');
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var current = 0;
  var timer = null;
  var playing = !reduced;
  root.hidden = false;

  var dots = slides.map(function (s, i) {
    var b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-label', 'Bild ' + (i + 1) + ' von ' + slides.length);
    b.addEventListener('click', function () { show(i); restart(); });
    dotsBox.appendChild(b);
    return b;
  });

  function show(i) {
    current = (i + slides.length) % slides.length;
    slides.forEach(function (s, k) {
      var on = k === current;
      s.classList.toggle('on', on);
      s.setAttribute('aria-hidden', on ? 'false' : 'true');
    });
    dots.forEach(function (d, k) { d.setAttribute('aria-current', k === current ? 'true' : 'false'); });
    caption.textContent = slides[current].getAttribute('data-text') || '';
  }

  function restart() {
    if (timer) window.clearInterval(timer);
    timer = playing ? window.setInterval(function () { show(current + 1); }, 6000) : null;
    playBtn.textContent = playing ? 'Pause' : 'Abspielen';
    playBtn.setAttribute('aria-pressed', playing ? 'false' : 'true');
  }

  root.querySelector('[data-prev]').addEventListener('click', function () { show(current - 1); restart(); });
  root.querySelector('[data-next]').addEventListener('click', function () { show(current + 1); restart(); });
  playBtn.addEventListener('click', function () { playing = !playing; restart(); });
  root.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowLeft') { show(current - 1); restart(); }
    if (e.key === 'ArrowRight') { show(current + 1); restart(); }
  });
  // Stop while the pointer rests on the picture or the tab is hidden.
  root.addEventListener('mouseenter', function () { if (timer) window.clearInterval(timer); timer = null; });
  root.addEventListener('mouseleave', restart);
  document.addEventListener('visibilitychange', function () { if (document.hidden) { if (timer) window.clearInterval(timer); timer = null; } else restart(); });

  show(0);
  restart();
})();
