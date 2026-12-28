// The window a memory card is replayed in (MEM-02). It draws with a renderer of its own on a
// canvas of its own, so the live home is neither touched nor redrawn; both are thrown away, with
// their WebGL context, when the window closes.
import { Diorama3DRenderer, weatherScene } from "./diorama-scene.js";
import { buildPhotoReplay, buildReplay } from "./memory-replay.js";
import { residentActivityKey } from "./resident-thought.js";
import { kimchiPhase } from "./scene/meal-motion.js";
import * as THREE from "./vendor/three.module.min.js";

const FADE_MS = 220;
const ASSET_WAIT_MS = 4000;

// Residents' clay, loaded models and textures are shared with the live view, and each renderer
// that has drawn one stays listed on it until it is disposed. Disposing what the replay drew
// lets go of its renderer; the live view uploads again what it still uses, on its next picture.
export function releaseShared(renderer) {
  const found = new Set([...(renderer.sharedGeometries ?? []), ...(renderer.sharedMaterials ?? [])]);
  renderer.scene?.traverse((object) => {
    if (object.geometry) found.add(object.geometry);
    for (const material of [object.material].flat()) if (material) found.add(material);
  });
  for (const resource of [...found]) {
    for (const value of Object.values(resource)) if (value?.isTexture) found.add(value);
  }
  for (const resource of found) resource.dispose?.();
}

export class MemoryPlayer {
  constructor(view) {
    this.view = view;
    this.token = 0;
    this.cardId = null;
  }

  get isOpen() {
    return this.cardId !== null;
  }

  get dialog() {
    return this.view.find(".replay-dialog");
  }

  find(selector) {
    return this.dialog.querySelector(selector);
  }

  async open(cardId, photo = false) {
    const { view } = this;
    const card = photo ? view.room?.photos?.find((entry) => entry.id === cardId)
      : view.room?.memory_book?.cards?.[cardId];
    if (!card || this.isOpen) return;
    const token = ++this.token;
    this.cardId = cardId;
    this.photo = photo;
    view.stop();
    this.bind();
    this.describe(card);
    this.say(view.copy.replayLoading);
    this.dialog.showModal();
    this.find(".replay-close").focus();
    let record;
    try {
      record = await (photo ? view.readPhoto(cardId) : view.readMemoryScene(cardId));
    } catch (error) {
      if (token === this.token) this.say(photo && error?.message === "photo_missing"
        ? view.copy.photo_missing : view.copy.replayFailed);
      return;
    }
    if (token !== this.token) return;
    if (photo && !view.room?.photos?.some((entry) => entry.id === cardId)) {
      this.say(view.copy.photo_missing);
      return;
    }
    const world = view.world;
    const replay = photo ? buildPhotoReplay(record, world?.furniture_sizes)
      : buildReplay(cardId, record ?? null, card, { residents: world?.residents, sizes: world?.furniture_sizes });
    if (replay.problem) {
      this.say(view.copy.replayUnknown);
      return;
    }
    this.replay = replay;
    this.describe(card);
    if (!this.createStage()) {
      this.say(view.copy.replayNoGraphics);
      this.find(".replay-again").disabled = true;
      return;
    }
    await this.assetsReady();
    if (token !== this.token || !this.renderer) return;
    this.start();
  }

  bind() {
    if (this.bound) return;
    this.bound = this.dialog;
    // Escape and the browser's own closing go the same way as the button.
    this.onCancel = (event) => { event.preventDefault(); this.close(); };
    this.onClose = () => { if (!this.dialog.open) this.close(); };
    this.onVisibility = () => { if (document.hidden) this.pause(); else this.resume(); };
    this.onMotion = () => { if (this.renderer && this.playing) this.showStep(this.index); };
    this.bound.addEventListener("cancel", this.onCancel);
    this.bound.addEventListener("close", this.onClose);
    document.addEventListener("visibilitychange", this.onVisibility);
    this.view.reducedMotion.addEventListener("change", this.onMotion);
  }

  unbind() {
    if (!this.bound) return;
    this.bound.removeEventListener("cancel", this.onCancel);
    this.bound.removeEventListener("close", this.onClose);
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.view.reducedMotion.removeEventListener("change", this.onMotion);
    this.bound = null;
  }

  // Name, date and company, all from the card and the kept record.
  describe(card) {
    const { view } = this;
    const copy = view.copy;
    const replay = this.replay;
    const people = (replay?.actors ?? card.who ?? []).map((who) =>
      (who.id === "mori" && who.name === "Mori" ? copy.residentName : who.name));
    this.find(".replay-badge").textContent = this.photo ? copy.sharedPhotoTitle : copy.replayBadge;
    this.find(".replay-title").textContent = this.photo ? card.name || copy.sharedPhotoTitle : copy[`card_${this.cardId}`];
    this.find(".replay-meta").textContent = [view.bookDate(replay?.at ?? card.at ?? card.last),
      people.length ? copy.bookWith.replace("{names}", people.join(", ")) : ""].filter(Boolean).join(" · ");
    this.find(".replay-note").textContent = this.photo ? copy.sharedPhotoReplayNote : [copy.replayNow,
      replay?.approximate ? copy[replay.keptRoom ? "replayApproxAction" : "replayApproxRoom"] : ""].filter(Boolean).join(" ");
    this.find(".replay-again").textContent = copy.replayAgain;
    this.find(".replay-close").textContent = copy.replayClose;
    this.find(".replay-again").disabled = !replay;
    this.find(".replay-progress").hidden = !replay || this.photo;
    this.find(".replay-again").hidden = this.photo;
  }

  say(message) {
    this.find(".replay-caption").textContent = message;
  }

  createStage() {
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    this.find(".replay-stage").prepend(canvas);
    let renderer;
    try {
      renderer = new Diorama3DRenderer(canvas);
      renderer.setSkyHeading(this.view.skyHeading);
      renderer.setQuality(this.view.quality);
      renderer.setAutoCutaway(true);
      renderer.resize();
    } catch (error) {
      console.warn(error);
      renderer?.dispose();
      canvas.remove();
      return false;
    }
    this.canvas = canvas;
    this.renderer = renderer;
    this.onContextLost = (event) => {
      event.preventDefault();
      this.destroyStage();
      this.say(this.view.copy.replayNoGraphics);
    };
    canvas.addEventListener("webglcontextlost", this.onContextLost);
    this.observer = typeof ResizeObserver === "function" ? new ResizeObserver(() => {
      this.renderer?.resize();
      // Nothing is drawn before the first step: the models may still be on their way.
      if (this.renderer && this.index !== undefined) this.guard(() => { this.frameCamera(); this.draw(0); });
    }) : null;
    this.observer?.observe(canvas);
    return true;
  }

  // Models and textures arrive after the renderer is made; wait for them, but not for ever.
  assetsReady() {
    return new Promise((resolve) => {
      const done = () => { clearTimeout(this.assetTimer); this.unsubscribe?.(); this.unsubscribe = null; resolve(); };
      this.assetDone = done;
      const pending = () => this.renderer?.getAssetProgress?.().pending > 0;
      if (!pending()) return done();
      this.unsubscribe = this.renderer.onAssetProgress(() => { if (!pending()) done(); });
      this.assetTimer = setTimeout(done, ASSET_WAIT_MS);
    });
  }

  start() {
    if (!this.renderer || !this.replay) return;
    this.playing = true;
    this.showStep(0);
  }

  cancelTimers() {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    clearTimeout(this.stepTimer);
    this.frame = this.stepTimer = undefined;
  }

  showStep(index) {
    this.guard(() => this.drawStep(index));
  }

  // A picture that cannot be drawn ends the play; the window says so and can be closed.
  guard(work) {
    try {
      work();
    } catch (error) {
      console.error(error);
      this.destroyStage();
      this.say(this.view.copy.replayUnknown);
    }
  }

  // Each step is drawn anew: nobody walks or jumps between two of them, the picture fades.
  drawStep(index) {
    this.cancelTimers();
    const { renderer, replay, view } = this;
    if (!renderer || !replay) return;
    this.index = index;
    const step = replay.steps[index];
    for (const info of renderer.residentGroups.values()) renderer._disposeResident(info);
    renderer.residentGroups.clear();
    renderer.residentVisuals.clear();
    // Later steps are later in time, so no clock of the renderer is asked to go back.
    const snapshot = step.snapshot(replay.at + index * 60);
    renderer.setRoom(snapshot);
    renderer.setSeason(snapshot.season);
    renderer.setWeather(weatherScene(replay.weather));
    renderer.setCelestial({ lat: view._lastCelestialInput?.lat, lon: view._lastCelestialInput?.lon,
      sunState: null, date: replay.light, heading: view.skyHeading });
    renderer.resize();
    this.frameCamera();
    this.shown = 0;
    this.stepStart = performance.now();
    if (step.kimchi) {
      [...renderer.residentGroups.values()].forEach((info, seat) => {
        info.idlePhase = kimchiPhase(this.stepStart / 1000 + step.skip + 0.9 * seat);
      });
    }
    // The step's own clock starts with the first picture; the next one is already well into it.
    this.draw(0);
    this.draw(0, 0.5);
    this.find(".replay-stage").classList.remove("fading");
    if (replay.photo) {
      this.playing = false;
      this.say("");
      return;
    }
    const progress = this.find(".replay-progress");
    progress.max = replay.steps.length;
    progress.value = index + 1;
    progress.setAttribute("aria-label", view.copy.replayProgress);
    const texts = snapshot.apartment.residents.map((member) => {
      const name = member.id === "mori" && member.name === "Mori" ? view.copy.residentName : member.name;
      const text = view.copy[residentActivityKey(member)];
      return text ? `${name}: ${text}` : name;
    });
    this.say(view.copy.replayStep.replace("{index}", String(index + 1))
      .replace("{total}", String(replay.steps.length)).replace("{text}", texts.join(" · ")));
    this.run();
  }

  run() {
    if (!this.renderer || !this.playing || document.hidden) return;
    if (this.view.reducedMotion.matches) {
      // Still pictures: one for each step, held as long as the step would play.
      this.stepTimer = setTimeout(() => this.advance(), this.replay.seconds * 1000 - this.shown);
      this.heldFrom = performance.now();
      return;
    }
    let previous = performance.now();
    const length = this.replay.seconds * 1000;
    const tick = (now) => {
      const dt = Math.min(0.1, Math.max(0, (now - previous) / 1000));
      previous = now;
      this.shown += dt * 1000;
      this.guard(() => this.draw(dt));
      if (!this.playing) return;
      if (this.shown >= length - FADE_MS && this.index < this.replay.steps.length - 1) {
        this.find(".replay-stage").classList.add("fading");
      }
      if (this.shown >= length) return this.advance();
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  draw(dt, ahead = null) {
    const { renderer, replay } = this;
    if (!renderer || !replay || renderer.renderer.getContext().isContextLost()) return;
    const still = this.view.reducedMotion.matches;
    const skip = replay.steps[this.index].skip * 1000;
    const now = ahead === null && this.shown === 0 ? this.stepStart : this.stepStart + skip + this.shown;
    renderer.render(now, ahead ?? dt, !still && !replay.photo);
  }

  advance() {
    this.cancelTimers();
    if (this.index < this.replay.steps.length - 1) return this.showStep(this.index + 1);
    // The last picture stays; nothing is drawn any more.
    this.playing = false;
    this.say(`${this.find(".replay-caption").textContent} · ${this.view.copy.replayEnd}`);
  }

  pause() {
    if (this.stepTimer !== undefined) this.shown += performance.now() - this.heldFrom;
    this.cancelTimers();
  }

  resume() {
    if (this.playing && this.frame === undefined && this.stepTimer === undefined) this.run();
  }

  // The two of them and what they use, as large as fits.
  frameCamera() {
    const { renderer, replay } = this;
    if (replay.photo) {
      renderer.focusRoom(replay.room.id);
      return this.settleCamera(renderer.targetPhi, renderer.targetRadius, replay.angle);
    }
    const focus = this.replay.steps[this.index ?? 0].focus;
    if (focus === "wide") {
      // The whole house with the sky behind it: rain, snow or a rainbow.
      renderer.showWholeHome();
      return this.settleCamera(1.05, renderer.defaultRadius * 0.95, 0);
    }
    const close = focus === "window" ? renderer.openingGroups.values().next().value?.group
      : focus === "stray" ? renderer.strayCat?.group : null;
    if (close) {
      renderer.houseRoot.updateMatrixWorld(true);
      close.getWorldPosition(renderer.targetLookTarget);
      if (focus === "window") renderer.targetLookTarget.y = 0.6;
      return this.settleCamera(1.1, focus === "window" ? 2.4 : 3.2, focus === "window" ? 0.25 : 0.38);
    }
    const box = new THREE.Box3();
    const point = new THREE.Vector3();
    renderer.houseRoot.updateMatrixWorld(true);
    renderer.residentRoot.updateMatrixWorld(true);
    for (const { group } of renderer.residentGroups.values()) box.expandByPoint(group.getWorldPosition(point));
    for (const { group } of renderer.furnitureGroups.values()) box.expandByPoint(group.getWorldPosition(point));
    for (const { group } of renderer.openingGroups.values()) box.expandByPoint(group.getWorldPosition(point).setY(0));
    if (box.isEmpty()) return;
    const size = box.getSize(new THREE.Vector3());
    const centre = box.getCenter(new THREE.Vector3());
    const aspect = renderer.camera.aspect || 1;
    renderer.targetLookTarget.set(centre.x, 0.4, centre.z);
    renderer.targetRadius = Math.min(14, Math.max(3, (Math.max(size.x / Math.min(1.4, aspect), size.z) + 1.1) * 1.45));
    // A little from the side, so that faces and what the hands do are not hidden behind backs.
    this.settleCamera(0.92, renderer.targetRadius, 0.38);
  }

  // There at once: the picture is faded out while the camera changes.
  settleCamera(phi, radius, theta) {
    const { renderer } = this;
    renderer.targetPhi = phi;
    renderer.targetRadius = radius;
    renderer.targetTheta = theta;
    renderer.lookTarget.copy(renderer.targetLookTarget);
    renderer.radius = renderer.targetRadius;
    renderer.phi = renderer.targetPhi;
    renderer.theta = renderer.targetTheta;
  }

  again() {
    if (!this.renderer || !this.replay) return;
    this.playing = true;
    this.showStep(0);
  }

  destroyStage() {
    this.playing = false;
    this.index = undefined;
    this.cancelTimers();
    this.assetDone?.();
    this.assetDone = null;
    this.observer?.disconnect();
    this.observer = null;
    const { renderer, canvas } = this;
    this.renderer = this.canvas = null;
    if (!renderer) return;
    canvas.removeEventListener("webglcontextlost", this.onContextLost);
    // Without its stage there is nothing to play again.
    this.find(".replay-again").disabled = true;
    releaseShared(renderer);
    renderer.dispose();
    renderer.renderer.forceContextLoss?.();
    canvas.remove();
  }

  close({ focus = true } = {}) {
    if (!this.isOpen) return;
    const cardId = this.cardId;
    const photo = this.photo;
    this.token++;
    this.destroyStage();
    this.unbind();
    this.cardId = this.replay = null;
    if (this.dialog.open) this.dialog.close();
    const { view } = this;
    view.overlayCache = null;
    view.wake();
    if (focus) view.find(`[data-${photo ? "photo-replay" : "replay"}="${CSS.escape(cardId)}"]`)?.focus();
  }
}
