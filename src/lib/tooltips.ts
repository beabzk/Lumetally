export function installTooltips() {
  const tooltip = document.createElement('div');
  tooltip.className = 'app-tooltip';
  tooltip.setAttribute('role', 'tooltip');
  tooltip.hidden = true;
  document.body.appendChild(tooltip);
  let active: HTMLElement | null = null;
  let originalTitle = '';
  let timer: number | undefined;
  let visible = false;

  function place(target: HTMLElement) {
    const gap = 8;
    const rect = target.getBoundingClientRect();
    tooltip.style.left = '0px';
    tooltip.style.top = '0px';
    const tipRect = tooltip.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - tipRect.width - 8));
    let top = rect.bottom + gap;
    if (top + tipRect.height > window.innerHeight - 8) top = Math.max(8, rect.top - tipRect.height - gap);
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  }

  function hide() {
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timer = undefined;
    }
    if (active && !active.hasAttribute('title') && originalTitle) active.setAttribute('title', originalTitle);
    active = null;
    originalTitle = '';
    visible = false;
    tooltip.hidden = true;
  }

  function show(target: HTMLElement) {
    const title = target.getAttribute('title');
    if (!title || !title.trim()) {
      hide();
      return;
    }
    active = target;
    originalTitle = title;
    target.removeAttribute('title');
    tooltip.textContent = title;
    tooltip.hidden = false;
    visible = true;
    place(target);
  }

  function schedule(target: HTMLElement | null) {
    if (target && target === active && (visible || timer !== undefined)) return;
    hide();
    if (!target) return;
    timer = window.setTimeout(() => {
      timer = undefined;
      if (target.isConnected) show(target);
    }, 450);
  }

  const titleTarget = (node: EventTarget | null) =>
    node instanceof Element ? (node.closest<HTMLElement>('[title]') ?? null) : null;

  document.addEventListener('pointerover', (event) => {
    schedule(titleTarget(event.target));
  });
  document.addEventListener('pointerout', (event) => {
    if (!active && timer === undefined) return;
    const next = titleTarget(event.relatedTarget);
    if (!next) hide();
    else if (next !== active) schedule(next);
  });
  document.addEventListener('focusin', (event) => {
    const target = titleTarget(event.target);
    if (target?.matches(':focus-visible')) schedule(target);
  });
  document.addEventListener('focusout', () => hide());
  document.addEventListener('pointerdown', () => hide(), true);
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape') hide();
    },
    true,
  );
  window.addEventListener('blur', () => hide());
  window.addEventListener('resize', () => hide());
}
