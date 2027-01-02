import './style.css';
import layout from '../layout.json';
import outline from '../outline.svg';
import { mountHouse } from './scene.js';

const stage = document.querySelector('#house');
const buttons = [...document.querySelectorAll('[data-room]')];

try {
  const house = mountHouse(stage, layout, () => [document.querySelector('h1').offsetHeight + 12, document.querySelector('nav').offsetHeight + 8]);
  if (import.meta.env.DEV) window.house = house; // For trying settings in the browser console.
  for (const button of buttons)
    button.addEventListener('click', () => {
      for (const b of buttons) b.setAttribute('aria-pressed', String(b === button));
      house.goTo(button.dataset.room);
    });
} catch (error) {
  // No WebGL: show the flat plan instead.
  console.error(error);
  const plan = new Image();
  plan.src = outline;
  plan.alt = 'Floor plan of the flat';
  stage.replaceChildren(plan);
  document.querySelector('nav').hidden = true;
}
