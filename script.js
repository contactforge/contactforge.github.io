const dialog = document.getElementById('figure-dialog');
const expanded = document.getElementById('expanded-figure');
const original = document.getElementById('original-figure');
document.querySelectorAll('[data-figure]').forEach((button) => {
  button.addEventListener('click', (event) => {
    if (typeof dialog.showModal !== 'function') return;
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    expanded.src = button.dataset.figure;
    expanded.alt = button.querySelector('img').alt;
    original.href = button.dataset.figure;
    dialog.showModal();
    document.body.classList.add('figure-open');
  });
});
dialog.addEventListener('close', () => document.body.classList.remove('figure-open'));
document.getElementById('close-dialog').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', (event) => {
  if (event.target !== dialog) return;
  const bounds = dialog.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right ||
      event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
});

const heroVideo = document.getElementById('hero-video');
const heroPlay = document.getElementById('hero-play');
const mobileHero = window.matchMedia('(max-width: 760px)').matches;
heroVideo.src = mobileHero ? 'assets/showcase/hero-mobile.mp4?v=3' : 'assets/showcase/hero.mp4?v=3';
heroVideo.poster = mobileHero ? 'assets/showcase/hero-mobile-poster.webp?v=3' : 'assets/showcase/hero-poster.webp?v=3';
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let heroManuallyPaused = false;
function updateHeroControl() {
  heroPlay.classList.toggle('is-playing', !heroVideo.paused);
  heroPlay.querySelector('span').textContent = heroVideo.paused ? 'Play' : 'Pause';
  heroPlay.title = heroVideo.paused ? 'Play showcase video' : 'Pause showcase video';
  heroPlay.setAttribute('aria-label', heroVideo.paused ? 'Play showcase video' : 'Pause showcase video');
}
heroPlay.addEventListener('click', () => {
  if (heroVideo.paused) { heroManuallyPaused = false; heroVideo.play().catch(updateHeroControl); }
  else { heroManuallyPaused = true; heroVideo.pause(); }
});
heroVideo.addEventListener('play', updateHeroControl);
heroVideo.addEventListener('pause', updateHeroControl);
new IntersectionObserver(([entry]) => {
  if (!entry.isIntersecting) heroVideo.pause();
  else if (!heroManuallyPaused && !reducedMotion.matches) heroVideo.play().catch(updateHeroControl);
}, { threshold: .2 }).observe(heroVideo);

const explorer = document.getElementById('skill-explorer');
const explorerObserver = new IntersectionObserver((entries) => {
  if (!entries.some((entry) => entry.isIntersecting)) return;
  explorerObserver.disconnect();
  import('./showcase.js?v=showcase-v7').then((module) => module.startExplorer()).catch(() => {
    document.getElementById('explorer-status').textContent = 'Interactive view could not load. Please reload to try again.';
  });
}, { rootMargin: '200px' });
explorerObserver.observe(explorer);

const comparison = document.getElementById('teaser-compare');
const reveal = document.getElementById('teaser-reveal');
reveal.addEventListener('input', () => {
  comparison.style.setProperty('--reveal', `${reveal.value}%`);
  reveal.setAttribute('aria-valuetext', `${reveal.value}% illustration, ${100 - reveal.value}% recorded motion`);
});

async function startComparison() {
  const response = await fetch('assets/comparison/manifest.json?v=6');
  if (!response.ok) throw new Error('Comparison unavailable');
  const manifest = await response.json();
  const videos = [];
  const control = document.getElementById('teaser-play');
  let manuallyPaused = reducedMotion.matches, visible = false;
  function makeVideo(file, poster, label) {
    const video = document.createElement('video');
    video.muted = true; video.playsInline = true; video.loop = true;
    video.preload = 'metadata'; video.src = file; video.poster = poster;
    video.setAttribute('aria-label', label);
    videos.push(video);
    return video;
  }
  const experience = makeVideo('assets/comparison/' + manifest.experience.video, 'assets/comparison/' + manifest.experience.poster,
    'Four recorded trajectories: square prism, cylinder, softball and pen. Three temporal phases of each trajectory play across its row.');
  document.getElementById('experience-videos').replaceChildren(experience);
  const grid = makeVideo('assets/comparison/' + manifest.grid.video, 'assets/comparison/' + manifest.grid.poster,
    'Square-prism rotation. Rows: human reference, ContactForge, training from scratch. Columns: training iterations 100, 150, 200 and 250.');
  document.getElementById('learning-rows').replaceChildren(grid);
  function update() {
    const playing = visible && Number(reveal.value) < 100 && !manuallyPaused && !document.hidden;
    videos.forEach((video) => { if (playing) video.play().catch(() => {}); else video.pause(); });
    control.textContent = manuallyPaused ? 'Play' : 'Pause';
    control.setAttribute('aria-label', manuallyPaused ? 'Play comparison videos' : 'Pause comparison videos');
  }
  control.addEventListener('click', () => { manuallyPaused = !manuallyPaused; update(); });
  reveal.addEventListener('input', update);
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; update(); }, { threshold: .05 }).observe(comparison);
  document.addEventListener('visibilitychange', update);
  update();
}
const comparisonObserver = new IntersectionObserver((entries) => {
  if (!entries.some((entry) => entry.isIntersecting)) return;
  comparisonObserver.disconnect();
  startComparison().catch(() => {
    comparison.style.setProperty('--reveal', '100%'); reveal.value = '100';
    document.querySelector('.teaser-tools > span').textContent = 'Recorded comparison could not load. The original illustration is shown.';
    document.getElementById('teaser-play').hidden = true;
  });
}, { rootMargin: '160px' });
comparisonObserver.observe(comparison);

const teaserScroll = document.querySelector('.teaser-scroll');
if (window.matchMedia('(max-width: 760px)').matches) {
  teaserScroll.scrollLeft = Math.max(0, (comparison.clientWidth - teaserScroll.clientWidth) / 2);
}
