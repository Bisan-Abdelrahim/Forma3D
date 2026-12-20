const storageKey = 'forma3d:formi:v1';
const clamp = (value, low, high) => Math.max(low, Math.min(value, high));

function readPreferences() {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(storageKey)); } catch { /* Use defaults. */ }
  return {
    visibility: ['hidden', 'small'].includes(saved?.visibility) ? saved.visibility : 'full',
    tips: saved?.tips !== false,
    still: saved?.still === true,
    positions: { ...saved?.positions }
  };
}

const markup = `
  <button type="button" class="formi-avatar" aria-controls="formi-options" aria-expanded="false"
    aria-label="Formi, your Forma3D guide. Open options or move with the arrow keys">
    <span class="formi-art"></span>
    <span class="formi-restore" aria-hidden="true">?</span>
    <span class="formi-dots" aria-hidden="true">•••</span>
  </button>
  <section class="formi-popover" id="formi-options" aria-label="Formi settings" hidden>
    <header><strong>Formi</strong><button type="button" class="formi-close" data-action="close" aria-label="Close settings">×</button></header>
    <button type="button" data-action="welcome">Meet Formi</button>
    <button type="button" data-action="replay">Replay this tip</button>
    <label>Tool tips <input type="checkbox" name="tips"></label>
    <label>Reduce motion <input type="checkbox" name="still"></label>
    <button type="button" data-action="reset">Reset position</button>
    <footer>
      <button type="button" data-action="small">Minimize</button>
      <button type="button" data-action="hidden">Hide</button>
    </footer>
  </section>
  <aside class="formi-popover formi-note" aria-label="Message from Formi" hidden>
    <button type="button" class="formi-close" data-action="dismiss" aria-label="Dismiss message">×</button>
    <div class="formi-intro" hidden>
      <h2>Formi</h2>
      <em>A little wonder, endless possibilities.</em>
      <p>Oh, hello there, creator! I'm Formi, your little magical companion. What shall we bring to life today?</p>
      <a class="formi-start" href="/editor/demo" data-route>Let's make magic!</a>
    </div>
    <p role="status"></p>
    <button type="button" class="formi-retry" data-action="retry" hidden>Try again</button>
  </aside>`;

// The same companion moves between its place in the home page and a floating guide.
export class CompanionView {
  constructor(onAction) {
    this.preferences = readPreferences();
    this.root = document.createElement('aside');
    this.root.id = 'formi';
    this.root.setAttribute('aria-label', 'Formi, your Forma3D companion');
    this.root.hidden = true;
    this.root.innerHTML = markup;
    document.body.append(this.root);
    this.avatar = this.root.querySelector('.formi-avatar');
    this.art = this.root.querySelector('.formi-art');
    this.options = this.root.querySelector('#formi-options');
    this.note = this.root.querySelector('.formi-note');
    this.intro = this.note.querySelector('.formi-intro');
    this.status = this.note.querySelector('[role="status"]');
    this.meet = this.options.querySelector('[data-action="welcome"]');
    this.replay = this.options.querySelector('[data-action="replay"]');
    this.tips = this.options.querySelector('[name="tips"]');
    this.still = this.options.querySelector('[name="still"]');
    this.tips.checked = this.preferences.tips;
    this.onAction = onAction;
    this.events = new AbortController();
    const options = { signal: this.events.signal };
    this.avatar.addEventListener('pointerdown', this.startDrag);
    this.avatar.addEventListener('pointermove', this.moveDrag);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      this.avatar.addEventListener(type, this.endDrag);
    }
    this.avatar.addEventListener('click', event => {
      if (event.detail && this.moved) return;
      if (!this.expanded) this.setVisibility('full');
      else this.toggleMenu(this.options.hidden);
    });
    this.root.addEventListener('keydown', this.handleKey);
    this.root.addEventListener('click', event => {
      const action = event.target.closest('[data-action]')?.dataset.action;
      if (!action) return;
      if (action === 'dismiss' || action === 'retry') {
        this.dismissMessage();
        this.avatar.focus({ preventScroll: true });
        this.onAction(action);
        return;
      }
      this.toggleMenu(false, true);
      if (action === 'small' || action === 'hidden') this.setVisibility(action);
      if (action === 'reset') {
        delete this.preferences.positions[this.page];
        this.save();
        this.place();
      }
      if (action === 'welcome' || action === 'replay') this.onAction(action);
    });
    this.options.addEventListener('change', event => {
      const input = event.target;
      this.preferences[input.name] = input.checked;
      this.save();
      this.onAction(input.name);
    });
    document.addEventListener('pointerdown', event => {
      if (!this.options.hidden && !this.root.contains(event.target)) this.toggleMenu(false);
    }, { ...options, capture: true });
    document.addEventListener('focusin', event => {
      if (!this.options.hidden && !this.root.contains(event.target)) this.toggleMenu(false);
    }, options);
    window.addEventListener('resize', this.place, options);
    window.visualViewport?.addEventListener('resize', this.place, options);
    this.resize = new ResizeObserver(this.place);
  }

  get expanded() { return this.preferences.visibility === 'full'; }

  save() {
    try { localStorage.setItem(storageKey, JSON.stringify(this.preferences)); } catch { /* Session only. */ }
  }

  show(page, viewport) {
    this.page = page;
    this.viewport = viewport;
    this.root.dataset.page = page;
    this.root.hidden = false;
    this.replay.hidden = !viewport;
    this.meet.hidden = page !== 'home';
    this.resize.disconnect();
    if (viewport) this.resize.observe(viewport);
    this.setVisibility(this.preferences.visibility);
  }

  hide() {
    this.resize.disconnect();
    this.endDrag();
    this.toggleMenu(false);
    this.dismissMessage();
    this.root.hidden = true;
    if (this.root.parentNode !== document.body) document.body.append(this.root);
    this.viewport = null;
    this.guide = null;
  }

  setVisibility(value) {
    this.preferences.visibility = value;
    this.root.dataset.visibility = value;
    this.avatar.setAttribute('aria-label', this.expanded
      ? 'Formi, your Forma3D guide. Open options or move with the arrow keys'
      : 'Restore Formi');
    this.avatar.title = this.expanded ? 'Formi · Drag to move, click for options' : 'Restore Formi';
    if (!this.expanded) this.dismissMessage();
    this.save();
    this.place();
    this.onAction('visibility');
  }

  toggleMenu(open, focus = false) {
    if (this.options.hidden === !open) return;
    this.options.hidden = !open;
    this.avatar.setAttribute('aria-expanded', String(open));
    if (open) {
      this.dismissMessage();
      this.anchor(this.options);
      this.options.querySelector('button').focus({ preventScroll: true });
    } else if (focus) this.avatar.focus({ preventScroll: true });
    this.onAction('menu');
  }

  message({ welcome = false, text = '', milliseconds, retry = false }) {
    this.dismissMessage();
    if (!this.expanded || !this.options.hidden || this.root.hidden) return;
    this.intro.hidden = !welcome;
    this.status.hidden = welcome;
    this.status.textContent = text;
    this.note.querySelector('.formi-retry').hidden = !retry;
    this.note.hidden = false;
    if (welcome) {
      // Discard fixed coordinates left by a previous floating message.
      this.note.removeAttribute('style');
      this.note.removeAttribute('data-side');
      this.root.style.removeProperty('left');
      this.root.style.removeProperty('top');
      this.root.classList.add('is-welcoming');
      this.followWelcome();
    } else this.anchor(this.note);
    if (milliseconds) this.expire = setTimeout(() => {
      this.dismissMessage();
      this.onAction('dismiss');
    }, milliseconds);
  }

  dismissMessage() {
    clearTimeout(this.expire);
    this.note.hidden = true;
    if (this.root.classList.contains('is-welcoming')) {
      this.root.classList.remove('is-welcoming', 'is-pinned');
      this.place();
    }
  }

  // Keep the greeting in the page flow. Only the owl follows a visitor past it.
  followWelcome = () => {
    if (!this.root.classList.contains('is-welcoming')) return;
    const study = this.root.closest('.story.live')?.querySelector('.study');
    const edge = study && innerWidth <= 800 ? study.getBoundingClientRect().bottom : 0;
    this.root.classList.toggle('is-pinned', this.root.getBoundingClientRect().bottom <= edge);
    const {left, top} = this.avatar.getBoundingClientRect();
    this.x = left;
    this.y = top;
  };

  // Constrain the guide to the drawing area so it can't cover the toolbars.
  bounds() {
    const size = this.avatar.offsetWidth;
    const area = this.viewport?.getBoundingClientRect();
    const width = window.visualViewport?.width ?? innerWidth;
    const height = window.visualViewport?.height ?? innerHeight;
    const margin = width < 600 ? 7 : 14;
    const left = clamp(area?.left ?? 0, 0, width - size - 2 * margin) + margin;
    const top = clamp(area?.top ?? 0, 0, height - size - 2 * margin) + margin;
    const right = Math.max(left, Math.min(area?.right ?? width, width) - margin - size);
    const bottom = Math.max(top, Math.min(area?.bottom ?? height, height) - margin - size);
    return { left, top, right, bottom, size, width };
  }

  place = () => {
    if (this.root.hidden) return;
    if (this.root.classList.contains('is-welcoming')) return this.followWelcome();
    const {left, right, top, bottom, width, size} = this.bounds();
    const at = this.preferences.positions[this.page];
    let x = right, y = bottom;
    if (this.page === 'auth') {
      if (width > 650) x = width / 2 - size - 20;
      else y = top;
    }
    if (Number.isFinite(at?.x) && Number.isFinite(at?.y)) {
      x = left + at.x * (right - left);
      y = top + at.y * (bottom - top);
    }
    this.position(x, y);
  };

  position(x, y) {
    const {left, right, top, bottom} = this.bounds();
    this.x = clamp(x, left, right);
    this.y = clamp(y, top, bottom);
    this.root.style.left = this.x + 'px';
    this.root.style.top = this.y + 'px';
    if (!this.options.hidden) this.anchor(this.options);
    if (!this.note.hidden) this.anchor(this.note);
    if (this.guide && !this.guide.hidden) this.anchor(this.guide);
  }

  remember() {
    const {left, right, top, bottom} = this.bounds();
    this.preferences.positions[this.page] = {
      x: (this.x - left) / Math.max(1, right - left),
      y: (this.y - top) / Math.max(1, bottom - top)
    };
    this.save();
  }

  anchor(panel) {
    const {left, top, right, bottom, size} = this.bounds();
    const isTip = panel === this.guide;
    const width = window.visualViewport?.width ?? innerWidth;
    const height = window.visualViewport?.height ?? innerHeight;
    const fitsInViewport = isTip && right + size - left >= 245;
    const minX = fitsInViewport ? left : 10;
    const maxX = fitsInViewport ? right + size : width - 10;
    const minY = isTip ? top : 10;
    const maxY = isTip ? bottom + size : height - 10;
    const gap = 4;
    const preferredWidth = isTip ? 292 : panel === this.note ? 216 : 226;
    panel.style.width = Math.min(maxX - minX, preferredWidth) + 'px';
    panel.style.maxHeight = (maxY - minY) + 'px';
    const box = panel.getBoundingClientRect();
    const cx = this.x + size / 2, cy = this.y + size * .49;
    let x, y, side;
    if (this.x - gap - box.width >= minX || this.x + size + gap + box.width <= maxX) {
      const onLeft = this.x - gap - box.width >= minX;
      x = onLeft ? this.x - gap - box.width : this.x + size + gap;
      y = clamp(cy - box.height / 2, minY, maxY - box.height);
      side = onLeft ? 'left' : 'right';
    } else {
      const above = this.y - minY > maxY - this.y - size;
      x = clamp(cx - box.width / 2, minX, maxX - box.width);
      y = clamp(above ? this.y - gap - box.height : this.y + size + gap, minY, maxY - box.height);
      side = above ? 'top' : 'bottom';
    }
    const horizontal = side === 'left' || side === 'right';
    const arrow = horizontal ? clamp(cy - y, 15, box.height - 15) : clamp(cx - x, 15, box.width - 15);
    panel.style.left = x + 'px';
    panel.style.top = y + 'px';
    panel.dataset.side = side;
    panel.style.setProperty('--guide-arrow-offset', arrow + 'px');
  }

  handleKey = event => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      if (!this.options.hidden) this.toggleMenu(false, true);
      else if (!this.note.hidden) {
        this.dismissMessage();
        this.avatar.focus({ preventScroll: true });
        this.onAction('dismiss');
      }
      else this.onAction('skip');
      return;
    }
    const arrows = { ArrowLeft: [-1,0], ArrowRight: [1,0], ArrowUp: [0,-1], ArrowDown: [0,1] };
    if (event.target !== this.avatar || !Object.hasOwn(arrows, event.key)) return;
    event.preventDefault();
    const [dx, dy] = arrows[event.key];
    const {x, y} = this;
    this.dismissMessage();
    this.position(x + dx * 20, y + dy * 20);
    this.remember();
  };

  startDrag = event => {
    if (event.button !== 0 || !event.isPrimary || this.drag) return;
    this.followWelcome();
    this.moved = false;
    this.drag = { id: event.pointerId, dx: event.clientX - this.x, dy: event.clientY - this.y };
    this.avatar.setPointerCapture(event.pointerId);
  };

  moveDrag = event => {
    if (this.drag?.id !== event.pointerId) return;
    const x = event.clientX - this.drag.dx, y = event.clientY - this.drag.dy;
    if (!this.moved && Math.hypot(x - this.x, y - this.y) < 5) return;
    if (!this.moved) {
      this.moved = true;
      this.toggleMenu(false);
      this.dismissMessage();
      this.root.classList.add('is-moving');
      this.onAction('dragStart');
    }
    this.position(x, y);
  };

  endDrag = event => {
    if (!this.drag || (event && this.drag.id !== event.pointerId)) return;
    this.drag = null;
    if (!this.moved) return;
    this.root.classList.remove('is-moving');
    this.remember();
    this.onAction('dragEnd');
  };

  dispose() {
    this.hide();
    this.events.abort();
    this.root.remove();
  }
}
