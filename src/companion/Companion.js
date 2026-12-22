import { FormiController } from './FormiController.js';
import { FormiRenderer } from './FormiRenderer.js';
import { CompanionView } from './CompanionView.js';
import animations from './animations.json';

const durations = new Map(animations.states.map(state => [state.id, state.durationSeconds * 1000]));
const passwordField = 'input[autocomplete="current-password"], input[autocomplete="new-password"]';

export class Companion {
  constructor() {
    this.view = new CompanionView(this.handleAction);
    this.renderer = new FormiRenderer(this.view.art);
    this.motion = matchMedia('(prefers-reduced-motion: reduce)');
    this.motion.addEventListener('change', this.applyMotion);
    window.addEventListener("forma-theme",this.applyMotion);
    this.applyMotion();
    this.controller = new FormiController(id => {
      this.view.root.dataset.state = id;
      this.renderer.play(id);
    });
  }

  get tipsEnabled() { return this.view.preferences.tips; }

  applyMotion = () => {
    this.view.still.checked = this.motion.matches || document.documentElement.dataset.motion==='reduce' || this.view.preferences.still;
    this.view.still.disabled = this.motion.matches;
    this.renderer.setReduced(this.view.still.checked);
    if (this.controller) this.renderer.setVisible(document.documentElement.dataset.companion!=='hide' && this.view.expanded && !this.view.root.hidden);
  };

  enter(root, path, signal) {
    const auth = root.querySelector('#auth-form, #recovery-form, #complete-profile-form, #auth-callback-card');
    const page = this.editor ? 'editor' : auth ? 'auth' : path === '/' ? 'home' : 'platform';
    this.view.show(page, this.editor?.ui.viewport);
    signal.addEventListener('abort', () => this.leave(), { once: true });

    root.addEventListener('collaboration-accepted',()=>this.react('happy'),{signal});
    root.addEventListener('toggle',event=>{
      if(event.target.matches?.('[data-notification-bell][open]'))this.react('curious');
    },{signal,capture:true});
    if (auth) this.bindForm(auth, signal);
    if (page === 'home') {
      const hero = root.querySelector('.p-hero');
      if (hero) {
        hero.append(this.view.root);
        if (!location.hash && !this.view.preferences.positions.home) {
          this.react('wave');
          // The avatar opens guidance on demand.
        }
        window.addEventListener('scroll', this.view.followWelcome, { passive: true, signal });
      }
      const suggest = event => {
        if (event.target.closest('.formi-start, .p-hero-actions a[href="/editor/demo"], .p-header-actions a[href="/register"]')) {
          this.view.root.classList.add('points-left');
          this.react('point');
        }
      };
      root.addEventListener('pointerover', suggest, { signal });
      root.addEventListener('focusin', suggest, { signal });
    }
    if (this.authSuccess && !auth) {
      const welcome = this.authSuccess;
      this.react(welcome === 'new' ? 'celebrate' : 'happy');
      if (path === '/dashboard') {
        const text = welcome === 'new'
          ? 'Welcome aboard, creator!'
          : 'Welcome back! Ready to create something amazing?';
        this.view.message({ text, milliseconds: 4500 });
      }
    }
    this.authSuccess = false;
    this.editor?.ui.guide.position();

    const options = { passive: true, signal };
    window.addEventListener('pointermove', this.follow, options);
    window.addEventListener('pointerdown', this.activity, options);
    window.addEventListener('keydown', this.activity, options);
    window.addEventListener('scroll', this.activity, options);
    document.addEventListener('pointerleave', this.stopFollowing, options);
    this.activity();
  }

  leave() {
    clearTimeout(this.sleepTimer);
    this.sleepTimer = null;
    clearTimeout(this.encourageTimer);
    this.stopFollowing();
    this.view.hide();
    this.renderer.setVisible(false);
    this.controller.reset();
    this.view.root.classList.remove('points-left');
    this.gesture = null;
    this.focusedField = false;
    this.lastReaction = null;
  }

  signedIn({ welcome = 'returning' } = {}) { this.authSuccess = welcome === 'new' ? 'new' : 'returning'; }

  beginAuth(message = '') {
    this.view.dismissMessage();
    const token = this.controller.beginGeneration();
    if (message) this.view.message({ text: message, milliseconds: 3200 });
    return token;
  }

  finishAuth(token, outcome, { welcome = 'returning', deferGreeting = false } = {}) {
    if (!token) return;
    if (outcome === 'cancelled') {
      this.view.dismissMessage();
      this.controller.finishGeneration(token, 'cancelled');
      return;
    }
    if (outcome === 'failed') {
      this.view.dismissMessage();
      this.controller.finishGeneration(token, 'failed');
      return;
    }
    this.controller.finishGeneration(token, 'applied');
    if (deferGreeting) this.signedIn({ welcome });
  }

  bindForm(form, signal) {
    // Only focus, field role and reveal flags enter the animation system.
    const fields = [...form.querySelectorAll(passwordField)];
    const update = () => {
      if (signal.aborted) return;
      const active = document.activeElement;
      const focused = fields.includes(active);
      const revealed = fields.some(field => field.type === 'text');
      this.focusedField = form.contains(active) && active.matches('input');
      this.controller.setPrivacy({ focused, revealed });
      if (!this.focusedField || focused || revealed) {
        this.controller.setGaze(null);
        return;
      }
      const box = active.getBoundingClientRect();
      this.controller.setGaze(box.left + box.width / 2 < this.view.x ? -1 : 1);
    };
    form.addEventListener('focusin', update, { signal });
    form.addEventListener('focusout', () => queueMicrotask(update), { signal });
    form.addEventListener('click', event => {
      if (event.target.closest('[data-password]')) update();
    }, { signal });
    update();
  }

  activity = () => {
    if (this.controller.state === 'sleep') {
      this.controller.setSleeping(false);
      this.react('wake');
    }
    this.lastActive = performance.now();
    if (!this.sleepTimer) this.sleepTimer = setTimeout(this.checkIdle, 60000);
  };

  checkIdle = () => {
    this.sleepTimer = null;
    const remaining = 60000 - (performance.now() - this.lastActive);
    if (remaining > 0) {
      this.sleepTimer = setTimeout(this.checkIdle, remaining);
      return;
    }
    if (!document.hidden && !this.focusedField && !this.gesture && this.view.options.hidden &&
        !document.querySelector('dialog[open]') && ['idle', 'lookLeft', 'lookRight'].includes(this.controller.state)) {
      this.controller.setSleeping(true);
    } else this.sleepTimer = setTimeout(this.checkIdle, 15000);
  };

  follow = event => {
    this.activity();
    if (this.focusedField || !this.view.expanded || this.view.drag || (event.pointerType === 'touch' && !this.gesture)) return;
    const viewport = this.editor?.ui.viewport;
    if (viewport && !this.gesture && !viewport.contains(event.target)) {
      this.stopFollowing();
      return;
    }
    this.pointerX = event.clientX;
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      if (this.focusedField || this.view.drag) return;
      const box = viewport?.getBoundingClientRect();
      const center = box ? box.left + box.width / 2 : this.view.x + this.view.avatar.offsetWidth / 2;
      const distance = Math.max(80, (box?.width || innerWidth) / 2);
      this.controller.setGaze(Math.max(-1, Math.min(1, (this.pointerX - center) / distance)));
    });
  };

  stopFollowing = () => {
    cancelAnimationFrame(this.frame);
    this.frame = null;
    if (!this.focusedField) this.controller.setGaze(null);
  };

  react(id) {
    const now = performance.now();
    if (this.lastReaction === id && now - this.lastCue < 600) return;
    this.lastCue = now;
    this.lastReaction = id;
    this.controller.react(id, durations.get(id), id === 'celebrate');
  }

  attachEditor(editor) { this.editor = editor; }

  detachEditor(editor) {
    if (this.editor !== editor) return;
    this.clearGuide();
    this.editor = null;
    this.controller.reset();
  }

  setGesture(active, mode) {
    if (!active && this.gesture !== mode) return;
    this.gesture = active ? mode : null;
    if (!active) {
      this.stopFollowing();
      this.editor?.ui.guide.update();
      return;
    }
    this.view.dismissMessage();
    this.editor?.ui.guide.dismiss();
    if (mode === 'scale' || mode === 'rotate') this.controller.react('curious', 800);
  }

  positionGuide(panel, target) {
    if (!this.view.expanded || this.view.root.hidden) {
      this.clearGuide();
      return false;
    }
    this.view.guide = panel;
    panel.classList.add('formi-bubble');
    panel.hidden = !this.view.options.hidden || !this.view.note.hidden ||
      !!this.gesture || this.controller.state === 'thinking';
    if (panel.hidden) {
      this.controller.setGuide(false);
      return true;
    }
    const box = target.getBoundingClientRect();
    this.view.root.classList.toggle('points-left', box.left + box.width / 2 < this.view.x + this.view.avatar.offsetWidth / 2);
    this.view.anchor(panel);
    this.controller.setGuide(true, target.matches('button, summary, input'));
    return true;
  }

  clearGuide() {
    this.view.guide = null;
    this.controller.setGuide(false);
  }

  beginGeneration() {
    clearTimeout(this.encourageTimer);
    this.editor?.ui.guide.dismiss();
    this.view.dismissMessage();
    return this.controller.beginGeneration();
  }

  finishGeneration(token, outcome) {
    if (!this.controller.finishGeneration(token, outcome)) return;
    if (outcome === 'cancelled') {
      this.editor?.ui.guide.position();
      return;
    }
    if (outcome === 'applied') {
      this.view.message({ text: 'Your design is ready, creator!', milliseconds: 3300 });
      return;
    }
    this.view.message({
      text: 'I couldn’t finish that design, creator. Edit the request or try again.',
      milliseconds: 10500,
      retry: true
    });
    this.encourageTimer = setTimeout(() => {
      if (!this.view.note.hidden) this.react('encouraging');
    }, 2200);
  }

  handleAction = action => {
    const guide = this.editor?.ui.guide;
    switch (action) {
      case 'visibility':
        this.renderer.setVisible(document.documentElement.dataset.companion!=='hide' && this.view.expanded && !this.view.root.hidden);
        guide?.position();
        break;
      case 'welcome':
        this.react('wave');
        // The avatar opens guidance on demand.
        this.view.note.scrollIntoView({ block: 'nearest' });
        this.view.intro.querySelector('a').focus({ preventScroll: true });
        break;
      case 'menu':
      case 'dismiss':
        guide?.position();
        break;
      case 'tips':
        if (guide) {
          guide.enabled = this.tipsEnabled;
          if (!guide.enabled) guide.dismiss();
        }
        break;
      case 'still': this.applyMotion(); break;
      case 'dragStart': this.controller.setDragging(true); break;
      case 'dragEnd':
        this.controller.setDragging(false);
        guide?.position();
        break;
      case 'skip': guide?.dismiss(true); break;
      case 'replay': guide?.replay(); break;
      case 'retry': this.editor?.ai.sendAIInstruction(); break;
    }
  };

  dispose() {
    window.removeEventListener("forma-theme",this.applyMotion);
    this.leave();
    this.motion.removeEventListener('change', this.applyMotion);
    this.controller.dispose();
    this.view.dispose();
    this.renderer.dispose();
  }
}
