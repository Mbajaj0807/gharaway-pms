import '@fontsource/cormorant-garamond/latin-500.css';
import '@fontsource/cormorant-garamond/latin-500-italic.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import './style.css';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import layout from '../layout.json';
import { LISTING } from './site.js';
import { showStills } from './stills.js';

gsap.registerPlugin(ScrollTrigger);
ScrollTrigger.config({ ignoreMobileResize: true });

const $ = (selector) => document.querySelector(selector);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const wide = matchMedia('(min-width: 900px), (min-width: 600px) and (orientation: landscape)');
const stage = $('#house');
const stops = [...document.querySelectorAll('.stop')];

for (const link of document.querySelectorAll('[data-book]')) {
  if (LISTING) link.href = LISTING;
  link.target = '_blank';
  link.rel = 'noopener';
}
if (!LISTING) console.warn('No Airbnb link yet: set LISTING in src/site.js.');

for (const link of document.querySelectorAll('a[href^="#"]'))
  link.addEventListener('click', (e) => {
    const section = $(link.getAttribute('href'));
    e.preventDefault();
    history.replaceState(null, '', link.hash);
    section.scrollIntoView({ behavior: calm ? 'auto' : 'smooth' });
    section.tabIndex = -1;
    section.focus({ preventScroll: true });
  });

// The free part of the stage: right of the text on wide screens, between the bars on phones.
function area() {
  const { clientWidth: w, clientHeight: h } = stage;
  return wide.matches ? [w * 0.43, 76, w * 0.52, h - 76 - 84] : [8, 62, w - 16, h - 62 - 58];
}

const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const stills = showStills(stage);
let model = stills;
let drawing = true; // Off while the light sections cover the model.

// Until the 3D model is ready, or for good without WebGL, pictures of it stand in.
async function load() {
  const text = $('#loading-text');
  await pause(30); // Lets the loading screen appear first.
  const { mountHouse } = await import('./scene.js');
  text.textContent = 'Getting your space ready.';
  await pause(30);
  const house = await mountHouse(stage, layout, area);
  text.textContent = 'Almost there. Your getaway awaits.';
  house.renderer.domElement.addEventListener('webglcontextlost', () => {
    house.run(false);
    model = stills;
    document.body.classList.remove('live');
    update();
  });
  return house;
}

async function goLive(house) {
  await house.prepare();
  model = house;
  if (import.meta.env.DEV) window.house = house; // For trying things in the browser console.
  update();
  house.frame();
  house.run(drawing);
  document.body.classList.add('live');
}

// Each step of the tour is a number from 0 to 1 that follows the scroll; together they say where the camera is.
const steps = stops.slice(1).map(() => ({ at: 0 }));
const place = () => steps.reduce((sum, s) => sum + (calm ? Math.round(s.at) : s.at), 0);

const look = $('#look-text');
const progress = [...document.querySelectorAll('#progress a')];
function update() {
  const at = place();
  model.show(at);
  const near = Math.round(at);
  const between = Math.abs(at - near) > 0.2 && stops[Math.ceil(at)].dataset.arrive;
  const words = between || stops[near].dataset.look;
  if (look.textContent !== words) look.textContent = words;
  look.classList.toggle('arriving', Boolean(between));
  document.body.classList.toggle('walking', Math.abs(at - near) > 0.2);
  progress.forEach((link, i) => (i === near - 1 ? link.setAttribute('aria-current', 'true') : link.removeAttribute('aria-current')));
}
steps.forEach((step, i) => {
  // The last move, across the party hall, happens while the light sections cover the model.
  const last = i === steps.length - 1;
  gsap.to(step, {
    at: 1,
    ease: 'sine.inOut',
    onUpdate: update,
    scrollTrigger: {
      // The walk fills the free stretch between two sections.
      trigger: last ? '#paper' : stops[i],
      start: last ? 'top top' : 'bottom 75%',
      endTrigger: last ? undefined : stops[i + 1],
      end: last ? '+=200' : 'top 25%',
      scrub: calm || last ? true : 0.7,
    },
  });
});

// Nothing is drawn while the light sections cover the model.
ScrollTrigger.create({ trigger: '#paper', start: 'top top-=220', end: 'bottom bottom', onToggle: ({ isActive }) => model.run((drawing = !isActive)) });
ScrollTrigger.create({ trigger: '#paper', start: 'top 60px', end: 'bottom 30px', toggleClass: { targets: '#top', className: 'on-paper' } });
ScrollTrigger.create({ trigger: '#paper', start: 'top 60%', end: 'bottom 40%', toggleClass: { targets: '#progress', className: 'away' } });
ScrollTrigger.create({ trigger: 'footer', start: 'top 60%', toggleClass: { targets: '#progress', className: 'away' } });

if (!calm)
  for (const block of document.querySelectorAll('.stop:not(#hero) .text, #paper section > *'))
    gsap.from(block.children, { autoAlpha: 0, y: 22, duration: 0.7, stagger: 0.06, ease: 'power2.out', clearProps: 'all', scrollTrigger: { trigger: block, start: 'top 78%', once: true } });

for (const button of document.querySelectorAll('[data-turn]')) button.addEventListener('click', () => model.turn(Number(button.dataset.turn)));

update();
const fail = (error) => console.error('The 3D model is not available; showing pictures instead.', error);
const house = await load().catch(fail);
await document.fonts.ready;
ScrollTrigger.refresh();
document.body.classList.add('ready');
if (house) {
  await pause(900); // The loading screen fades out before the heavy work starts.
  await goLive(house).catch(fail);
}
