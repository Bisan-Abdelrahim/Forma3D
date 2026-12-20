/**
 * Optional app-side controller. The callback renders a clip ID or a matching still.
 * Supply booleans and an opaque generation token. Never pass form events or input text.
 */
export class FormiController {
  #render;
  #current;
  #privacy = null;
  #pending = null;
  #dragging = false;
  #guide = null;
  #reaction = null;
  #gaze = null;
  #sleeping = false;
  #timer = null;
  #disposed = false;

  constructor(render) {
    if (typeof render !== 'function') throw new TypeError('A render callback is required.');
    this.#render = render;
    this.#update();
  }

  get state() { return this.#current; }

  #update() {
    if (this.#disposed) return;
    // A terminal outcome may interrupt a lesson. A pending request always wins over it.
    const state = this.#privacy
      || (this.#pending && 'thinking')
      || (this.#dragging && 'dragging')
      || (this.#reaction?.outcome && this.#reaction.id)
      || this.#guide
      || this.#reaction?.id
      || this.#gaze
      || (this.#sleeping && 'sleep')
      || 'idle';

    if (this.#current === state) return;
    this.#current = state;
    this.#render(state);
  }

  #clearReaction() {
    clearTimeout(this.#timer);
    this.#timer = null;
    this.#reaction = null;
  }

  setPrivacy({ focused = false, revealed = false } = {}) {
    this.#privacy = revealed ? 'lookAway' : focused ? 'coverEyes' : null;
    if (this.#privacy) {
      this.#clearReaction();
      this.#gaze = null;
      this.#sleeping = false;
    }
    this.#update();
  }

  setDragging(active) {
    this.#dragging = Boolean(active);
    if (active) this.#sleeping = false;
    this.#update();
  }

  setGuide(active, pointing = false) {
    this.#guide = active ? (pointing ? 'point' : 'explain') : null;
    if (active) this.#sleeping = false;
    this.#update();
  }

  // Pass an offset from -1 to +1 or null on pointer leave / gesture end.
  setGaze(offset) {
    if (this.#privacy) return;
    this.#gaze = null;
    if (Number.isFinite(offset) && Math.abs(offset) > 0.18) {
      this.#gaze = offset < 0 ? 'lookLeft' : 'lookRight';
      this.#sleeping = false;
    }
    this.#update();
  }

  setSleeping(active) {
    this.#sleeping = Boolean(active);
    if (active) this.#gaze = null;
    this.#update();
  }

  // Call only after the real request passes its guards. Each retry gets a fresh token.
  beginGeneration() {
    if (this.#disposed) return null;
    this.#clearReaction();
    this.#pending = Symbol('generation');
    this.#sleeping = false;
    this.#gaze = null;
    this.#update();
    return this.#pending;
  }

  finishGeneration(token, result) {
    if (this.#disposed || !token || token !== this.#pending) return false;
    if (!['applied', 'failed', 'cancelled'].includes(result)) {
      throw new RangeError('Unknown generation result');
    }
    this.#pending = null;
    this.#gaze = null;
    this.#sleeping = false;
    if (result === 'cancelled' || this.#privacy) this.#update();
    else this.react(result === 'applied' ? 'happy' : 'sad', 2100, true);
    return true;
  }

  // A timeout retires a purely visual cue. It never settles an application request.
  react(id, milliseconds = 1500, outcome = false) {
    if (this.#disposed || this.#privacy || this.#pending) return;
    if (!outcome && (this.#reaction?.outcome || this.#guide || this.#dragging)) return;
    if (!['wave', 'point', 'blink', 'wake', 'curious', 'magicCasting', 'happy',
          'celebrate', 'sad', 'encouraging', 'explain'].includes(id)) {
      throw new RangeError('Expected a transient reaction ID');
    }
    this.#clearReaction();
    this.#sleeping = false;
    this.#reaction = { id, outcome };
    this.#timer = setTimeout(() => {
      this.#reaction = null;
      this.#timer = null;
      this.#update();
    }, milliseconds);
    this.#update();
  }

  // Use at route boundaries before binding the next screen.
  reset() {
    this.#clearReaction();
    this.#pending = null;
    this.#privacy = null;
    this.#dragging = false;
    this.#guide = null;
    this.#gaze = null;
    this.#sleeping = false;
    this.#update();
  }

  dispose() {
    this.#disposed = true;
    this.#clearReaction();
    this.#pending = null;
    this.#render = null;
  }
}
