import '@fontsource/cormorant-garamond/latin-500.css';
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

// Where the middle of the view belongs on the stage, and its focal length, in pixels.
function view() {
  const { clientWidth: w, clientHeight: h } = stage;
  return { x: w / 2, y: h * 0.48, focal: Math.max(h * 0.5, Math.min(w * 0.45, h * 0.85)) };
}

const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const stills = showStills(stage);
let model = stills;

// Until the 3D model is ready, or for good without WebGL, pictures of it stand in.
async function load() {
  const text = $('#loading-text');
  await pause(30); // Lets the loading screen appear first.
  const { mountHouse } = await import('./scene.js');
  text.textContent = 'Getting your space ready.';
  await pause(30);
  const house = await mountHouse(stage, layout, view);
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
  house.run(true);
  document.body.classList.add('live');
}

// Each leg of the walk is a number from 0 to 1 that follows the scroll; together they say where the camera is.
const steps = stops.slice(1).map(() => ({ at: 0 }));
const place = () => steps.reduce((sum, s) => sum + (calm ? Math.round(s.at) : s.at), 0);

const look = $('#look-text');
const rooms = [...document.querySelectorAll('#progress a')].map((link) => ({ link, from: stops.indexOf($(link.hash)) }));
function update() {
  const at = place();
  model.show(at);
  const words = at < 0.15 || model === stills ? 'Scroll to walk through' : 'Drag to look around';
  if (look.textContent !== words) look.textContent = words;
  const here = rooms.findLast(({ from }) => from <= Math.round(at));
  for (const room of rooms) room === here ? room.link.setAttribute('aria-current', 'true') : room.link.removeAttribute('aria-current');
}
steps.forEach((step, i) =>
  gsap.to(step, {
    at: 1,
    ease: 'sine.inOut',
    onUpdate: update,
    // A short rest at every stop, and the walk in between.
    scrollTrigger: { trigger: stops[i], start: i ? 'top -12%' : 'top top', endTrigger: stops[i + 1], end: 'top 12%', scrub: calm ? true : 0.7 },
  }),
);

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
