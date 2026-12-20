/**
 * Real Formi Companion integration for Forma3D Sketch Mode.
 *
 * Connects sketch lifecycle, tool explanations, profile readiness, open-gap
 * guidance, successful extrusion, and modeling errors directly to the real
 * Formi owl companion (`editor.companion`), reusing its existing 3D/pose
 * animations and speech bubbles without creating a second assistant UI.
 */

export const FORMI_SKETCH_EVENTS = {
  'sketch:enter': {
    reaction: 'wave',
    message: "Let's sketch! Pick a drawing tool and click on the plane to start.",
    milliseconds: 4200
  },
  'sketch:plane-select': {
    reaction: 'point',
    message: 'Choose XZ, XY, YZ, or click any flat face of a 3D object to sketch on it.',
    milliseconds: 4500
  },
  'sketch:tool:line': {
    reaction: 'explain',
    message: 'Line tool: click start and end points, or type an exact length in mm. Press Esc to stop.',
    milliseconds: 4000
  },
  'sketch:tool:rect_2pt': {
    reaction: 'explain',
    message: 'Rectangle tool: click a corner, move to size, or enter exact Width × Height and press Apply.',
    milliseconds: 4200
  },
  'sketch:tool:circle_center': {
    reaction: 'explain',
    message: 'Circle tool: click the center, then move outward or type an exact radius in mm.',
    milliseconds: 4000
  },
  'sketch:tool:arc_3pt': {
    reaction: 'explain',
    message: 'Three-Point Arc: click start, end, and a third point to shape the curve.',
    milliseconds: 4000
  },
  'sketch:tool:spline_fit': {
    reaction: 'explain',
    message: 'Spline tool: click points along your curve. Click the start point to close, or press Enter to finish.',
    milliseconds: 4200
  },
  'sketch:tool:freehand': {
    reaction: 'explain',
    message: 'Freehand tool: hold and drag to draw smoothly. Release near the start to auto-close!',
    milliseconds: 4200
  },
  'sketch:tool:trim': {
    reaction: 'explain',
    message: 'Trim tool: click any curve segment between intersections to trim it away cleanly.',
    milliseconds: 3800
  },
  'sketch:tool:fillet': {
    reaction: 'explain',
    message: 'Fillet tool: click two meeting lines to round their corner with a tangent arc.',
    milliseconds: 3800
  },
  'sketch:open-gap': {
    reaction: 'curious',
    message: 'Almost ready! Close the highlighted red gap markers so your sketch forms a solid profile.',
    milliseconds: 5200
  },
  'sketch:profile-ready': {
    reaction: 'happy',
    message: 'Closed profile ready! Select the shaded region and click Extrude, Revolve, Sweep, or Loft.',
    milliseconds: 4600
  },
  'sketch:extrude-start': {
    reaction: 'point',
    message: 'Drag the depth handle or enter an exact distance in mm to give your sketch depth.',
    milliseconds: 4400
  },
  'sketch:operation-success': {
    reaction: 'celebrate',
    message: 'Great work, creator! Your 3D solid is ready and verified watertight.',
    milliseconds: 4000,
    alwaysNotify: true
  },
  'sketch:operation-error': {
    reaction: 'sad',
    followUpReaction: 'encouraging',
    message: 'That operation could not finish — check that your profile is closed without gaps or self-intersections.',
    milliseconds: 6200,
    alwaysNotify: true
  }
};

const SEEN_KEY = 'forma3d:formi-sketch-seen:v1';

export class SketchAssistantHooks {
  constructor(editor, { storage } = {}) {
    this.editor = editor;
    this.listeners = new Set();
    this.muted = false;
    this.followUpTimer = null;
    try {
      this.storage = storage === undefined ? (typeof window !== 'undefined' ? window.localStorage : null) : storage;
      const raw = this.storage?.getItem(SEEN_KEY);
      this.seen = new Set(raw ? JSON.parse(raw) : []);
    } catch {
      this.storage = null;
      this.seen = new Set();
    }
    this.lastEvent = null;
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  mute(flag = true) {
    this.muted = !!flag;
  }

  resetSeen() {
    this.seen.clear();
    try { this.storage?.removeItem(SEEN_KEY); } catch { /* noop */ }
  }

  emit(eventName, payload = {}) {
    const spec = FORMI_SKETCH_EVENTS[eventName] ?? null;
    const message = payload.message ?? spec?.message ?? '';
    const reaction = payload.reaction ?? spec?.reaction ?? null;
    const alwaysNotify = !!spec?.alwaysNotify || !!payload.force;

    const detail = {
      event: eventName,
      reaction,
      message,
      payload,
      timestamp: Date.now()
    };
    this.lastEvent = detail;

    // 1. Notify programmatic subscribers (tests, plugins)
    for (const fn of this.listeners) {
      try { fn(detail); } catch { /* noop */ }
    }

    // 2. Dispatch DOM CustomEvent
    if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
      try {
        window.dispatchEvent(new CustomEvent('forma3d:sketch-assistant', { detail }));
      } catch { /* noop */ }
    }

    // 3. Drive the REAL Formi companion (`editor.companion`) directly!
    const companion = this.editor?.companion;
    if (!companion || this.muted) return detail;

    clearTimeout(this.followUpTimer);
    this.followUpTimer = null;

    // Respect user's Formi "Tool tips" preference for onboarding hints;
    // still play lightweight visual reactions & explicit error/success feedback.
    const tipsAllowed = companion.tipsEnabled !== false;
    const firstTime = !this.seen.has(eventName);

    if (reaction) {
      try { companion.react?.(reaction); } catch { /* noop */ }
    }

    if (spec?.followUpReaction) {
      this.followUpTimer = setTimeout(() => {
        try {
          if (companion.view?.note && !companion.view.note.hidden) {
            companion.react?.(spec.followUpReaction);
          }
        } catch { /* noop */ }
      }, 2200);
    }

    if (message && (alwaysNotify || (tipsAllowed && firstTime))) {
      if (!alwaysNotify) {
        this.seen.add(eventName);
        try { this.storage?.setItem(SEEN_KEY, JSON.stringify([...this.seen])); } catch { /* noop */ }
      }
      try {
        if (companion.view?.expanded !== false) {
          companion.view?.message?.({
            text: message,
            milliseconds: payload.milliseconds ?? spec?.milliseconds ?? 4200
          });
        }
      } catch { /* noop */ }
    }

    return detail;
  }

  dispose() {
    clearTimeout(this.followUpTimer);
    this.followUpTimer = null;
    this.listeners.clear();
  }
}
