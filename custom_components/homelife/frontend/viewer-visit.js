/** Per-view visit. Persist only timestamps across same-tab reloads. */
export class ViewerVisit {
  constructor(surface, wake) {
    this.key = "homelife.visit." + surface;
    this.wake = wake;
    this.card = surface === "card";
    this.ratio = typeof IntersectionObserver === "undefined" ? 1 : 0;
    try {
      const saved = JSON.parse(sessionStorage.getItem(this.key));
      this.used = Number.isFinite(saved?.used) ? saved.used : null;
      this.hidden = Number.isFinite(saved?.hidden) ? saved.hidden : null;
      this.last = Number.isFinite(saved?.last) ? saved.last : null;
    } catch { /* Storage may be blocked. */ }
  }

  save() {
    const { used, hidden, last } = this;
    try { sessionStorage.setItem(this.key, JSON.stringify({ used, hidden, last })); }
    catch { /* Keep the in-memory visit. */ }
  }

  observe(entry) {
    this.ratio = entry.intersectionRatio;
    if (!entry.isIntersecting) this.hide();
    else if (this.ratio < 0.5) this.reset();
  }

  reset() {
    clearTimeout(this.timer);
    this.since = null;
  }

  hide(now = Date.now()) {
    this.reset();
    if (this.hidden == null) {
      this.hidden = now;
      this.save();
    }
  }

  consume(now = Date.now()) {
    this.reset();
    this.hidden = null;
    this.used = now;
    this.save();
  }

  frame(renderer, ready, reduced, now = Date.now()) {
    if (this.ratio < 0.5) {
      this.reset();
      return;
    }
    if (this.hidden != null) {
      if (now - this.hidden >= 60000 && (this.last == null || now - this.last >= 600000)) this.used = null;
      this.hidden = null;
      this.save();
    }
    if (this.used != null) return;
    if (!ready || renderer.isSettling()) {
      this.reset();
      return;
    }
    if (this.since == null) {
      this.since = now;
      // A static reduced-motion screen needs one more frame to check eligibility.
      this.timer = setTimeout(this.wake, 2000);
    }
    if (now - this.since < 2000) return;
    if (renderer.noticeViewer(this.card, reduced)) this.last = now;
    this.consume(now);
  }
}
