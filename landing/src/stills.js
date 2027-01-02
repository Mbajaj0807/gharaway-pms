// Shown while the 3D model gets ready, and instead of it on devices that cannot draw 3D: pictures taken from the same model, one for each stop of the walk.
const files = import.meta.glob('./images/model-*.webp', { eager: true, import: 'default', query: '?url' });
const NAMES = ['entrance', 'overview', 'living-room', 'bedroom', 'washroom', 'party-hall', 'plants'];

export function showStills(stage) {
  const pictures = Object.fromEntries(
    [...new Set(NAMES)].map((name) => {
      const picture = new Image();
      picture.src = files[`./images/model-${name}.webp`];
      picture.alt = '';
      return [name, picture];
    }),
  );
  const box = document.createElement('div');
  box.className = 'stills';
  box.append(...Object.values(pictures));
  stage.append(box);
  const show = (at) => {
    const now = pictures[NAMES[Math.round(at)]];
    for (const picture of Object.values(pictures)) picture.classList.toggle('shown', picture === now);
  };
  show(0);
  return { box, show, run() {}, frame() {}, turn() {} };
}
