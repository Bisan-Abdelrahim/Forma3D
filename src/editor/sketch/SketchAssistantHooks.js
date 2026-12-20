/**
 * Formi Interactive Assistant integration hooks for Sketch Mode.
 *
 * If Formi is present (e.g. merged from `feature/formi` via `editor.formi` or
 * `window.__forma3dFormi`), events are forwarded directly to it.
 * Meanwhile, a lightweight, non-intrusive contextual tip bridge provides
 * beginner-friendly guidance without ever interrupting experienced users repeatedly.
 */

export const FORMI_SKETCH_MESSAGES = {
  'sketch:enter': {
    title: 'Sketch Mode',
    message: "Let's draw your idea! Choose a plane or start drawing right on the grid."
  },
  'sketch:plane-select': {
    title: 'Pick a Sketch Plane',
    message: 'Choose XY, XZ, YZ, or click any flat face of a 3D model to sketch directly on it.'
  },
  'sketch:tool:line': {
    title: 'Line Tool',
    message: 'Click to place your first point, then move and click again. Type a length or press Esc to stop.'
  },
  'sketch:tool:rect_2pt': {
    title: 'Rectangle Tool',
    message: 'Click one corner, move to size, or type exact Width × Height (e.g. 50 × 30 mm) and press Enter.'
  },
  'sketch:tool:circle_center': {
    title: 'Circle Tool',
    message: 'Click the center point, then drag outward or type an exact radius in mm.'
  },
  'sketch:tool:arc_3pt': {
    title: 'Three-Point Arc',
    message: 'Click start point, end point, and a third point to shape the curve.'
  },
  'sketch:tool:spline_fit': {
    title: 'Fit-Point Spline',
    message: 'Click points along your smooth curve. Click the start point to close it, or press Enter to finish.'
  },
  'sketch:tool:freehand': {
    title: 'Freehand Drawing',
    message: 'Hold and drag to sketch freely! Return near the start point to close your shape automatically.'
  },
  'sketch:tool:trim': {
    title: 'Trim Tool',
    message: 'Click any line or arc segment between intersections to neatly trim it away.'
  },
  'sketch:tool:fillet': {
    title: 'Sketch Fillet',
    message: 'Click two meeting lines to round their corner with a smooth tangent arc.'
  },
  'sketch:open-gap': {
    title: 'Almost Closed!',
    message: 'Your shape is almost ready. Close the remaining red gap marker to create a solid profile.'
  },
  'sketch:profile-ready': {
    title: 'Closed Profile Ready!',
    message: 'Great! Your sketch is ready to become a 3D object. Select the shaded region and click Extrude, Revolve, Sweep, or Loft.'
  },
  'sketch:extrude-start': {
    title: 'Extrude to 3D',
    message: 'Drag the arrow handle in the viewport to give your design depth, or type an exact distance in mm.'
  },
  'sketch:operation-success': {
    title: 'Nice Work!',
    message: 'Your 3D solid is ready and verified for editing and 3D printing.'
  },
  'sketch:operation-error': {
    title: 'Check Your Sketch',
    message: 'That operation could not be completed. Review the highlighted feedback and adjust your geometry.'
  }
};

const SEEN_KEY = 'forma3d:formi-sketch-seen:v1';

export class SketchAssistantHooks {
  constructor(editor, { storage } = {}) {
    this.editor = editor;
    this.listeners = new Set();
    this.muted = false;
    try {
      this.storage = storage === undefined ? (typeof window !== 'undefined' ? window.localStorage : null) : storage;
      const raw = this.storage?.getItem(SEEN_KEY);
      this.seen = new Set(raw ? JSON.parse(raw) : []);
    } catch {
      this.storage = null;
      this.seen = new Set();
    }
    this.lastEvent = null;
    this.bannerEl = null;
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  mute(flag = true) {
    this.muted = !!flag;
    if (this.muted && this.bannerEl) this.bannerEl.hidden = true;
  }

  resetSeen() {
    this.seen.clear();
    try { this.storage?.removeItem(SEEN_KEY); } catch { /* noop */ }
  }

  emit(eventName, payload = {}) {
    const template = FORMI_SKETCH_MESSAGES[eventName] ?? null;
    const message = payload.message ?? template?.message ?? '';
    const title = payload.title ?? template?.title ?? 'Formi';
    const isErrorOrResult = eventName === 'sketch:operation-error' || eventName === 'sketch:operation-success';
    const detail = {
      event: eventName,
      title,
      message,
      payload,
      timestamp: Date.now()
    };
    this.lastEvent = detail;

    // 1. Forward to external Formi instance if available in the app
    const externalFormi = this.editor?.formi ?? (typeof window !== 'undefined' ? window.__forma3dFormi : null);
    if (externalFormi) {
      try {
        if (typeof externalFormi.onSketchEvent === 'function') externalFormi.onSketchEvent(detail);
        else if (typeof externalFormi.notify === 'function') externalFormi.notify(detail.message, detail);
      } catch { /* Never let assistant failure block sketching */ }
    }

    // 2. Notify subscribed hooks
    for (const fn of this.listeners) {
      try { fn(detail); } catch { /* noop */ }
    }

    // 3. Dispatch DOM CustomEvent for loose coupling
    if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
      try {
        window.dispatchEvent(new CustomEvent('forma3d:sketch-assistant', { detail }));
      } catch { /* noop */ }
    }

    // 4. Show subtle inline Formi tip pill only if not muted & (first time for onboarding events OR explicit result/error)
    if (!this.muted && message) {
      if (!isErrorOrResult && this.seen.has(eventName) && !payload.force) return detail;
      if (!isErrorOrResult) {
        this.seen.add(eventName);
        try { this.storage?.setItem(SEEN_KEY, JSON.stringify([...this.seen])); } catch { /* noop */ }
      }
      this.renderBanner(detail);
    }

    return detail;
  }

  attachBanner(container) {
    if (!container || typeof document === 'undefined') return;
    if (this.bannerEl) return;
    const el = document.createElement('div');
    el.id = 'sketch-formi-tip';
    el.className = 'sketch-formi-tip';
    el.hidden = true;
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.innerHTML = `<span class="formi-dot" aria-hidden="true">✦</span><div class="formi-copy"><strong class="formi-title"></strong><span class="formi-msg"></span></div><button type="button" class="formi-dismiss" title="Dismiss tip" aria-label="Dismiss tip">×</button>`;
    const dismissBtn = el.querySelector?.('.formi-dismiss');
    dismissBtn?.addEventListener?.('click', () => { el.hidden = true; });
    container.appendChild(el);
    this.bannerEl = el;
  }

  renderBanner(detail) {
    if (!this.bannerEl) return;
    const titleEl = this.bannerEl.querySelector?.('.formi-title');
    const msgEl = this.bannerEl.querySelector?.('.formi-msg');
    if (titleEl) titleEl.textContent = detail.title;
    if (msgEl) msgEl.textContent = detail.message;
    this.bannerEl.dataset.kind = detail.event.includes('error')
      ? 'error'
      : detail.event.includes('success') || detail.event.includes('ready')
        ? 'success'
        : 'info';
    this.bannerEl.hidden = false;
  }

  hideBanner() {
    if (this.bannerEl) this.bannerEl.hidden = true;
  }

  dispose() {
    this.listeners.clear();
    this.bannerEl?.remove?.();
    this.bannerEl = null;
  }
}
