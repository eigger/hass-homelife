import { dancePairs } from "./device-dance.js";
import { climbStep } from "./work-stations.js";
import { aimRemote } from "./rest-motion.js";
import { updateGlows } from "./glow.js";
import { updateEntryLighting } from "./entry-lighting.js";
import { recordStep, updateFootprints } from "./footprints.js";
import { updateSeasonEffects } from "./season-effects.js";
import { drawOutline } from "./outline.js";
import { chooseViewerResident, viewerGreeting, applyViewerGreeting } from "./viewer-greeting.js";
import { updateLeisureEffects } from "./leisure-effects.js";
import { applyResidentGesture, resetGestureAxes } from "./resident-gestures.js";
import { alignMeal } from "./meal-motion.js";
import { applyPhotoPose } from "./photo-pose.js";
import { applySnack, snackHolds } from "./snack.js";
import { alignCup } from "./cup-motion.js";
import { blendPose, keepPose } from "./pose-blend.js";
import { groundKneeler } from "./arm-ik.js";
import { plantFeet } from "./foot-steps.js";
import * as THREE from "../vendor/three.module.min.js";
import { shadowRefreshDue } from "../render-policy.js";
import { animatePaper } from "./paper.js";
import { animateParcel } from "./parcel.js";
import { animateWindowEvents } from "./window-events.js";
import { applyCharacterMotion, walkSag, walkBounceScale, secondaryLag, idleBreath } from "../character-motion.js";
import { updateYardWeather } from "./yard-weather.js";
import { setClaySssLight } from "./clay-residents.js";
import { updateWind } from "./wind-shader.js";
import { DioramaPostProcess } from "./post-process.js";
import { CONTACT_Y, YARD_Y, VIEW_FOV, TOP_FOV, TOP_PHI, FOG_DENSITY, lensStretch, disposeObjectTree } from "./shared.js";
import { linkPartners } from "./social-motion.js";
import { updateBallEffects } from "./pet-ball.js";
import { updateRobotVacuumEffects } from "./robot-vacuum.js";
import { updateLawnMower } from "./lawn-mower.js";
import { updateStrayCat } from "./stray-cat.js";
import { updateVacuumPet } from "./vacuum-pets.js";
import { wagTail } from "./companion-motion.js";
import { smoothProgress } from "./resident-animation.js";

const ZOOM_OUT = 1.65;
// How much stronger a pinch zooms than the fingers spread, and the least gap (px) counted between them.
const PINCH_GAIN = 1.25;
const PINCH_GAP = 40;

export class SceneCameraRenderMethods {
  _updateDefaultFraming(snap = false) {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    const aspect = w / h;
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(VIEW_FOV / 2));
    const { width, depth, baseZ } = this.bounds;
    const portrait = THREE.MathUtils.clamp((1.15 - aspect) / 0.6, 0, 1);
    const previousPhi = this.defaultPhi ?? 0.86;
    this.defaultPhi = 0.86 - 0.24 * portrait;
    // Fit the nearest plinth edge in perspective, including its drop below the target.
    const sin = Math.sin(this.defaultPhi);
    const cos = Math.cos(this.defaultPhi);
    const front = depth / 2 + baseZ + 0.08;
    const near = front * sin - 0.37 * cos;
    const distW = near + (width + 0.12) / (2 * aspect * tanHalf * 0.94);
    const distH = front * sin - 0.82 * cos + (front * cos + 0.82 * sin) / (tanHalf * 0.84);
    this.defaultRadius = Math.max(10.8, distW, distH);
    const insets = this.viewInsets;
    if (insets && (insets.top || insets.bottom)) {
      // Keep the rooms, tilted or seen from straight above, inside what the buttons leave free.
      // The plinth around them may go under the buttons: framing it too would shrink the rooms.
      const rooms = (this.houseHalfSize?.y ?? front) + 0.08;
      const free = Math.min(0.84, Math.max(0.3, (h - insets.top - insets.bottom) / h - 0.02));
      this.defaultRadius = Math.max(this.defaultRadius,
        rooms * sin - 0.82 * cos + (rooms * cos + 0.82 * sin) / (tanHalf * free),
        0.8 + rooms / (tanHalf * free));
    }
    // A large home is seen whole from the farthest zoom.
    const far = Math.max(80, this.defaultRadius * ZOOM_OUT + Math.hypot(width, depth));
    this.viewFar = far;
    this._applyLens(this.camera.fov);
    if (snap || !this.hasFramed) {
      if (!this.focusedRoomId && !this.savedCamera) {
        if (!this.hasFramed || this.targetPhi === previousPhi) {
          this.targetPhi = this.phi = this.defaultPhi;
        }
        this.targetRadius = this.radius = this.defaultRadius;
      }
      this.hasFramed = true;
    }
  }

  // Pixels of the canvas covered at the top and bottom: the picture is centred in the rest.
  setViewInsets(top, bottom) {
    const current = this.viewInsets ?? { top: 0, bottom: 0 };
    if (current.top === top && current.bottom === bottom) return;
    const atDefault = Math.abs(this.targetRadius - this.defaultRadius) < 0.001;
    this.viewInsets = { top, bottom };
    this._applyViewOffset();
    this._updateDefaultFraming(atDefault);
  }

  _applyViewOffset() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const shift = ((this.viewInsets?.bottom ?? 0) - (this.viewInsets?.top ?? 0)) / 2;
    if (shift && w && h) this.camera.setViewOffset(w, h, 0, shift, w, h);
    else if (this.camera.view?.enabled) this.camera.clearViewOffset();
  }

  // The field of view, and with it the depth range. Both clip planes move back as far as the camera
  // does, which keeps them in the same place in the home and the depth buffer fine enough for floors.
  _applyLens(fov) {
    const back = (this.radius ?? 0) * (lensStretch(fov) - 1);
    const near = 0.1 + back;
    const far = (this.viewFar ?? 80) + back;
    if (this.camera.fov === fov && this.camera.near === near && this.camera.far === far) return;
    Object.assign(this.camera, { fov, near, far });
    this.camera.updateProjectionMatrix();
  }

  _lensTarget() {
    return this.isTopView ? TOP_FOV : VIEW_FOV;
  }

  resize(force = false) {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    if (!force && w === this._lastCanvasW && h === this._lastCanvasH) return;
    this._lastCanvasW = w;
    this._lastCanvasH = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this._applyViewOffset();
    this.camera.updateProjectionMatrix();
    this._updateDefaultFraming(Math.abs(this.targetRadius - this.defaultRadius) < 0.001);
  }

  orbit(dx, dy) {
    this.targetTheta -= dx * 0.0085;
    // The floor plan starts below the usual lowest tilt: a drag leaves it from where it is.
    this.targetPhi = THREE.MathUtils.clamp(this.targetPhi - dy * 0.007, Math.min(0.12, this.targetPhi), 1.18);
    if (this.targetPhi > 0.35) this.isTopView = false;
  }

  panCamera(right, forward) {
    const step = THREE.MathUtils.clamp(this.targetRadius * 0.075, 0.35, 1.15);
    const sin = Math.sin(this.targetTheta);
    const cos = Math.cos(this.targetTheta);
    const target = this.targetLookTarget;
    const { width, depth } = this.bounds;
    target.x = THREE.MathUtils.clamp(target.x + (right * cos - forward * sin) * step, -width / 2, width / 2);
    target.z = THREE.MathUtils.clamp(target.z - (right * sin + forward * cos) * step, -depth / 2, depth / 2);
  }

  rotateCamera(direction) {
    this.targetTheta += direction * Math.PI / 6;
  }

  zoom(deltaY) {
    this._zoomTo(this.targetRadius + deltaY * 0.006);
  }

  // Two fingers moved from `from` to `to` pixels apart. By ratio, so that the same gesture zooms as
  // much on a phone, where the camera stands far off, as on a wide screen.
  pinch(from, to) {
    if (!(from > 0 && to > 0)) return;
    this._zoomTo(this.targetRadius * (Math.max(from, PINCH_GAP) / Math.max(to, PINCH_GAP)) ** PINCH_GAIN);
  }

  _zoomTo(radius) {
    this.targetRadius = THREE.MathUtils.clamp(
      radius,
      Math.min(3.6, this.defaultRadius * 0.34),
      this.defaultRadius * ZOOM_OUT
    );
  }

  focusRoom(roomId) {
    const floor = this.interactiveFloors.find((f) => f.userData.roomId === roomId);
    if (!floor) return;
    const s = floor.userData.space;
    this.focusedRoomId = roomId;
    this.isTopView = false;
    this.targetLookTarget.set(floor.position.x, 0.28, floor.position.z);
    this.targetRadius = Math.max(4.6, Math.max(s.width / Math.min(1, this.camera.aspect), s.height) * 1.92);
    this.targetPhi = 0.76;
  }

  showWholeHome() {
    this.focusedRoomId = null;
    this.isTopView = false;
    this.targetLookTarget.set(0, 0.24, -0.08);
    this.targetTheta = 0;
    this.targetPhi = this.defaultPhi ?? 0.86;
    this.targetRadius = this.defaultRadius;
  }

  setTopView(enabled) {
    this.isTopView = Boolean(enabled);
    if (this.isTopView) {
      this.targetPhi = TOP_PHI;
      this.targetTheta = 0;
    } else {
      this.targetPhi = this.focusedRoomId ? 0.76 : this.defaultPhi ?? 0.86;
    }
  }

  enterPlacementCamera(roomId) {
    const floor = this.interactiveFloors.find((f) => f.userData.roomId === roomId);
    if (!floor) return;
    this.savedCamera ??= this.cameraPose();
    const s = floor.userData.space;
    this.isTopView = true;
    this.targetLookTarget.set(floor.position.x, 0.1, floor.position.z);
    this.targetPhi = TOP_PHI;
    this.targetTheta = 0;
    this.targetRadius = Math.max(5.2, Math.max(s.width, s.height) * 2.15);
  }

  exitPlacementCamera() {
    if (!this.savedCamera) return;
    const saved = this.savedCamera;
    this.savedCamera = null;
    this.restorePose(saved);
  }

  cameraPose() {
    return {
      lookTarget: this.targetLookTarget.clone(),
      theta: this.targetTheta,
      phi: this.targetPhi,
      radius: this.targetRadius,
      focusedRoomId: this.focusedRoomId,
      isTopView: this.isTopView,
    };
  }

  restorePose(saved) {
    if (saved.focusedRoomId && !this.spacesById.has(saved.focusedRoomId)) {
      this.showWholeHome();
      return;
    }
    this.targetLookTarget.copy(saved.lookTarget);
    this.targetTheta = saved.theta;
    this.targetPhi = saved.phi;
    this.targetRadius = saved.radius;
    this.focusedRoomId = saved.focusedRoomId;
    this.isTopView = saved.isTopView;
  }

  freezeCamera() {
    this.snapCamera = false;
    this.cameraMove = null;
    this.targetLookTarget.copy(this.lookTarget);
    this.targetTheta = this.theta;
    this.targetPhi = this.phi;
    this.targetRadius = this.radius;
  }

  _cameraEase(now, dt) {
    if (this.snapCamera) {
      this.snapCamera = false;
      return 1;
    }
    const move = this.cameraMove;
    if (!move) return 1 - Math.exp(-9 * Math.max(dt, 0));
    if (!move.visible()) {
      this.freezeCamera();
      return 0;
    }
    const t = Math.max(0, (now - move.start) / move.duration);
    if (t >= 1) {
      this.cameraMove = null;
      return 1;
    }
    // Apply the remaining fraction of the smoothstep, independent of render cadence.
    const progress = t * t * (3 - 2 * t);
    const ease = (progress - move.progress) / (1 - move.progress);
    move.progress = progress;
    return ease;
  }

  resetCamera() {
    if (this.focusedRoomId && this.interactiveFloors.some((f) => f.userData.roomId === this.focusedRoomId)) {
      this.focusRoom(this.focusedRoomId);
      this.targetTheta = 0;
    } else {
      this.showWholeHome();
    }
  }

  isSettling() {
    return (
      Math.abs(this.targetTheta - this.theta)
      + Math.abs(this.targetPhi - this.phi)
      + Math.abs(this.targetRadius - this.radius)
      + this.lookTarget.distanceTo(this.targetLookTarget)
      + Math.abs(this._lensTarget() - this.camera.fov)
    ) > 0.002;
  }

  _projectWorldPoint(worldVec) {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!worldVec || !w || !h) return null;
    const v = this._scratchVec.copy(worldVec).project(this.camera);
    if (v.z < -1 || v.z > 1) return { x: 0, y: 0, visible: false };
    const x = (v.x * 0.5 + 0.5) * w;
    const y = (-v.y * 0.5 + 0.5) * h;
    return { x, y, visible: x >= 12 && x <= w - 12 && y >= 24 && y <= h - 12 };
  }

  // Where a spot of the plan is on screen, at floor height.
  projectPlanPoint(x, y) {
    if (!this.worldOrigin) return null;
    return this._projectWorldPoint(this._scratchWorldVec.set(x - this.worldOrigin.cx, 0, y - this.worldOrigin.cz));
  }

  projectRoomLabel(roomId) {
    const floor = this.interactiveFloors.find((f) => f.userData.roomId === roomId) ?? this.interactiveFloors[0];
    if (!floor) return null;
    return this._projectWorldPoint(this._scratchWorldVec.set(floor.position.x, 0.92, floor.position.z));
  }

  // Where a room's middle is on screen and how wide the room is drawn there.
  projectRoomPlan(roomId) {
    const floor = this.interactiveFloors.find((f) => f.userData.roomId === roomId);
    if (!floor) return null;
    const { x, z } = floor.position;
    const { width, height } = floor.userData.space;
    const at = (dx, dz) => this._projectWorldPoint(this._scratchWorldVec.set(x + dx, 0, z + dz));
    const centre = at(0, 0);
    if (!centre) return null;
    const across = [-1, 1].flatMap((h) => [-1, 1].map((v) => at(h * width / 2, v * height / 2).x));
    return { ...centre, width: Math.max(...across) - Math.min(...across) };
  }

  projectBookLabel(residentId) {
    return this._projectWorldPoint(this.bookWorldPos.get(residentId) ?? null);
  }

  projectTargetLabel(target) {
    if (!target) return null;
    if (target.type === "furniture") {
      return this._projectWorldPoint(this.furnitureGroups.get(target.id)?.worldPos);
    }
    if (target.type === "feather") {
      const item = this.windowEvents?.get("feather" + target.id);
      if (!item?.group.visible) return null;
      item.group.getWorldPosition(this._scratchWorldVec);
      this._scratchWorldVec.y += .16;
      return this._projectWorldPoint(this._scratchWorldVec);
    }
    if (target.type === "opening") {
      const opening = this.openingGroups.get(target.id);
      if (!opening) return null;
      this._scratchWorldVec.copy(opening.worldPos);
      this._scratchWorldVec.y *= opening.group.scale.y;
      return this._projectWorldPoint(this._scratchWorldVec);
    }
    if (target.type === "resident") {
      const resident = this.residentGroups.get(target.id);
      if (!resident) return null;
      resident.group.getWorldPosition(this._scratchWorldVec);
      this._scratchWorldVec.y += resident.labelHeight;
      return this._projectWorldPoint(this._scratchWorldVec);
    }
    if (target.type === "lamp" && this.lampGroup) {
      return this._projectWorldPoint(
        this._scratchWorldVec.set(this.lampGroup.position.x, this.lampGroup.position.y + 0.65, this.lampGroup.position.z)
      );
    }
    return null;
  }

  projectAllBindings(bindings) {
    if (!bindings) return [];
    const results = [];
    for (const [key, binding] of Object.entries(bindings)) {
      const [type, id] = key.split(":");
      const pos = this.projectTargetLabel({ type, id });
      if (pos?.visible) {
        results.push({ key, binding, x: pos.x, y: pos.y });
      }
    }
    return results;
  }

  noticeViewer(card, reduced) {
    if (this.residentFocus) return false;
    const candidate = chooseViewerResident(this);
    if (!candidate) return false;
    const { id, info } = candidate;
    this.lastViewerId = id;
    this.viewerGreeting = viewerGreeting(id, info, performance.now(), { automatic: true, card, reduced });
    return true;
  }

  greetResident(id, reduced = false) {
    const info = this.residentGroups.get(id);
    if (!info || info.reaction) return;
    const now = performance.now();
    const repeat = now - (info.selectedAt ?? -Infinity) < 3000;
    if (!repeat) info.selectedAt = now;
    this.viewerGreeting = viewerGreeting(id, info, now, { repeat, reduced });
  }

  focusResident(id, wake) {
    clearTimeout(this.focusTimer);
    if (this.residentFocus?.id !== id) {
      this.viewerGreeting = null;
      this.residentFocus = null;
      const room = this.deferredResidentRoom;
      this.deferredResidentRoom = null;
      if (room) this.setResidents(room);
    }
    if (!id) return;
    this.residentFocus = { id };
    // Only pause this viewer. World updates and other residents keep running.
    this.focusTimer = setTimeout(() => {
      this.focusResident(null);
      wake();
    }, 15000);
  }

  // The furniture a resident is using, when it lists points for the hands (pose table, MOT-03).
  _reachFurniture(info) {
    // Wall work (fridge and counter) validates its route without reserving a seat.
    const id = info.furnitureId ?? info.workingPose?.id ?? info.nearbyId;
    if (info.walk || !id) return null;
    const group = this.furnitureGroups?.get(id)?.group;
    return group?.userData.contacts ? group : null;
  }

  _express(id, info, now, motion) {
    if (this.viewerGreeting?.id === id) {
      applyViewerGreeting(info, this.viewerGreeting, this.camera, now, motion);
      if (motion) keepPose(info.group.userData.rig);
      return;
    }
    const time = now / 1000;
    const gesture = applyResidentGesture(info, time, this.residentFocus?.id === id,
      this.musicRooms?.has(info.currentRoomId), motion, this.expressionClock + time);
    if (!motion && gesture) this.expressionActive = true;
  }

  render(now, dt, animateMotion, frameRate = 30) {
    if (this.resolution) {
      const adaptive = frameRate >= 30 && this._lastCanvasW <= 820;
      const ratio = adaptive ? this.resolution.sample(now) : this.resolution.restore();
      if (ratio != null) this.renderer.setPixelRatio(ratio);
    }
    this.expressionActive = false;
    const photoTime = (this.photoClock ?? this.expressionClock) + now / 1000;
    const greeting = this.viewerGreeting;
    if (greeting && (now >= greeting.start + greeting.duration ||
        !this.residentGroups.has(greeting.id) || this.residentGroups.get(greeting.id).reaction)) {
      this.viewerGreeting = null;
    }
    const lens = this._lensTarget();
    let ease = this._cameraEase(now, dt);
    // Without motion the lens and the camera change at once.
    if (!animateMotion && lens !== this.camera.fov) ease = 1;
    const previousTheta = this.theta;
    this.theta += (this.targetTheta - this.theta) * ease;
    if (this.theta !== previousTheta) this._updateSkyBackdropVisibility();
    this.phi += (this.targetPhi - this.phi) * ease;
    this.radius += (this.targetRadius - this.radius) * ease;
    this.lookTarget.lerp(this.targetLookTarget, ease);

    const fov = this.camera.fov + (lens - this.camera.fov) * ease;
    this._applyLens(Math.abs(lens - fov) < 0.01 ? lens : fov);
    const stretch = lensStretch(this.camera.fov);
    const distance = this.radius * stretch;
    this.camera.position.set(
      this.lookTarget.x + distance * Math.sin(this.phi) * Math.sin(this.theta),
      this.lookTarget.y + distance * Math.cos(this.phi),
      this.lookTarget.z + distance * Math.sin(this.phi) * Math.cos(this.theta)
    );
    // Fog thickens with distance, which the lens alone must not do.
    if (this.scene.fog) this.scene.fog.density = FOG_DENSITY / stretch;
    this.camera.lookAt(this.lookTarget);
    const cutawayKey = `${this.camera.position.x.toFixed(3)},${this.camera.position.z.toFixed(3)},${this.lookTarget.x.toFixed(3)},${this.lookTarget.z.toFixed(3)},${this.focusedRoomId ?? ""},${this.autoCutaway},${this.editMode},${this.isTopView}`;
    if (cutawayKey !== this._lastCutawayKey || this._cutawayAnimating) {
      this._lastCutawayKey = cutawayKey;
      this.updateWallCutaways(dt, animateMotion);
    }

    let residentWalking = false;
    for (const [id, info] of this.residentGroups) {
      if (id === this.residentFocus?.id) {
        // Picked half way off something, one still gets down, and only then holds still.
        if (info.stepDown || info.seatMove) {
          this.advanceGettingOff(info, dt, animateMotion);
          residentWalking = true;
        }
        // Somebody picked on the way stands where they are.
        info.held = Boolean(info.walk && !info.stepDown && !info.seatMove);
        continue;
      }
      updateVacuumPet(this, id, info, now, animateMotion);
      const cleaning = info.cleaning;
      if (animateMotion && !info.walk && cleaning && (cleaning.delay -= dt) <= 0) {
        const points = cleaning.path;
        info.walk = { points, index: 0, goal: points.at(-1), cleaning: true };
        cleaning.path = [...points].reverse();
        cleaning.delay = 4;
      }
      info.held = animateMotion && snackHolds(info, photoTime);
      if (info.held) info.walk.speed = info.gaitStrength = 0;
      else if (info.walk) {
        const { x, z } = info.group.position;
        this.advanceResidentWalk(info, dt, animateMotion);
        if (this.entryFloor) recordStep(this, info, x, z, now, dt, animateMotion);
      }
      if (!info.walk && info.arrivalTurning) {
        const diff = Math.atan2(Math.sin(info.finalRotation - info.group.rotation.y), Math.cos(info.finalRotation - info.group.rotation.y));
        if (!animateMotion || Math.abs(diff) < 0.002) { info.group.rotation.y = info.finalRotation; info.arrivalTurning = false; }
        else info.group.rotation.y += diff * (1 - Math.exp(-10 * dt));
      }
      if (animateMotion && info.petBedStep === "circle" && !info.walk && !info.arrivalTurning && (info.bedCircleTime ?? 0) < 3.7) {
        info.bedCircleTime = Math.min(3.7, (info.bedCircleTime ?? 0) + dt);
        info.group.rotation.y = info.finalRotation + Math.PI * 2 * smoothProgress(info.bedCircleTime, 3.7);
        if (info.bedCircleTime === 3.7) info.group.rotation.y = info.finalRotation;
      }
      if (animateMotion && info.petBedStep === "circle" && !info.walk && !info.arrivalTurning && (info.bedCircleTime ?? 0) >= 3.7) info.group.rotation.y = info.finalRotation;
      if (info.walk || info.arrivalTurning || info.arrivalPose || (info.petBedStep === "circle" && animateMotion && (info.bedCircleTime ?? 0) < 3.7)) residentWalking = true;
    }
    const shadowMoving = residentWalking || Boolean(this.robotVacuumMoving);
    if (shadowRefreshDue({
      moving: shadowMoving,
      wasMoving: Boolean(this._shadowWasMoving),
      enabled: this.renderer.shadowMap.enabled,
    })) {
      this.renderer.shadowMap.needsUpdate = true;
    }
    this._shadowWasMoving = shadowMoving;
    for (const { target } of this.furnitureLiveTargets.values()) {
      if (target.kind === "appliance" && target.load && target.rotatingLoad) {
        target.load.rotation.z = animateMotion && target.load.visible ? now / 1500 : 0;
      }
    }
    animateWindowEvents(this, now, animateMotion);
    animateParcel(this, now, animateMotion);
    animatePaper(this, now, animateMotion);
    for (const { group } of this.residentGroups.values()) {
      const rig = group.userData.rig;
      if (rig?.spine) rig.parcelBox = rig.parcelPose === "open" && this.parcel ? this.parcel : null;
    }
    linkPartners(this.residentGroups);
    this.updateFadingResidents(dt, animateMotion);
    if (!animateMotion) {
      for (const [id, info] of this.residentGroups) {
        resetGestureAxes(info.group.userData.rig, info);
        info._earLag = 0;
        for (const ear of info.group.userData.rig?.ears ?? []) ear.rotation.x = 0;
        info.group.position.y = info.walk ? 0.02 : info.baseY;
        if (info.arrivalPose && !info.walk) {
          const { at } = info.arrivalPose;
          info.group.position.x = at.x - this.worldOrigin.cx;
          info.group.position.z = at.y - this.worldOrigin.cz;
        }
        if (info.arrivalPose?.mount) info.group.rotation.y = info.finalRotation;
        info.arrivalPose = info.departPose = info.appearing = info.seatMove = info.seatPose = null;
        info.group.userData.rig?.step?.position.set(0, 0, 0);
        info.group.rotation.x = info.walk ? 0 : info.sleepTilt;
        info.group.scale.setScalar(info.baseScale);
        if (info.activity === "pet_welcome" && !info.walk) info.group.rotation.y = info.finalRotation;
        // Reduced motion shows the pet mid-turn rather than spinning.
        if (info.petBedStep === "circle" && !info.walk && !info.arrivalTurning && id !== this.residentFocus?.id) info.group.rotation.y = info.finalRotation + 1.1;
        applyCharacterMotion(info.group.userData.rig, { sitting: info.sitting, sleeping: info.sleeping, activity: info.activity, computerMode: info.computerMode, coffeeStage: info.coffeeStage, filling: info.filling, mirrorStep: info.mirrorStep, washStep: info.washStep, petBedStep: info.petBedStep, catTreeStep: info.catTreeStep, ballStep: info.ballStep, reclined: info.reclined, walking: Boolean(info.walk), cleaning: info.walk?.cleaning, motion: false, furniture: this._reachFurniture(info) });
        if (info.yardPeer) updateYardWeather(info, this.residentGroups.get(info.yardPeer), 0, false);
        const snacking = applySnack(this, info, photoTime, false);
        if (applyPhotoPose(info, photoTime, false) || snacking) {
          if (this.viewerGreeting?.id === id) this.viewerGreeting = null;
          this.expressionActive = true;
        } else this._express(id, info, now, false);
      }
      for (const tail of this.animatedTails) tail.pivot.rotation.z = 0;
      updateBallEffects(this, 0, false);
      updateLeisureEffects(this, 0, false, true);
      updateRobotVacuumEffects(this, 0, false);
      updateLawnMower(this, 0, false);
      updateStrayCat(this, now, false);
    }
    if (animateMotion) {
      const t = now / 1000;
      for (const [id, info] of this.residentGroups) {
        const idx = info.idlePhase ?? 0;
        const selected = this.residentFocus?.id === id;
        const curledAfterCircle = info.petBedStep === "circle" && (info.bedCircleTime ?? 0) >= 3.7;
        if (info.seatMove) {
          info.group.scale.setScalar(info.baseScale);
        } else if (info.held) {
          info.group.position.y = 0.02;
          info.group.scale.setScalar(info.baseScale);
        } else if (info.walk) {
          // Someone with knees rises and falls with their own legs; the others hop.
          const rig = info.group.userData.rig;
          const hop = rig?.pet ? 0.005 : info.residentKind === "mori" ? 0.032 : 0.015;
          const beat = rig?.knees?.length ? -walkSag(rig, info.gaitPhase ?? 0, info.gaitStrength ?? 0) * info.baseScale
            : Math.abs(Math.sin(info.gaitPhase ?? 0)) * hop * (info.gaitStrength ?? 0);
          info.group.position.y = info.stepDown?.y ?? 0.02 + beat;
          const bs = walkBounceScale(info.gaitPhase, info.gaitStrength ?? 0, animateMotion && !info.stepDown);
          info.group.scale.set(info.baseScale * bs.sx, info.baseScale * bs.sy, info.baseScale * bs.sz);
        } else if (info.sleeping || curledAfterCircle) {
          info.group.position.y = info.baseY;
          info.group.scale.setScalar(info.baseScale * (1 + Math.sin(t * 2.0 + idx) * 0.03));
        } else {
          const respondingPet = info.group.userData.rig?.pet && ["pet_cat", "pet_dog", "pet_fox", "pet_play"].includes(info.reaction);
          const breath = idleBreath(t, idx, respondingPet);
          info.group.scale.set(info.baseScale * breath.width, info.baseScale * breath.height, info.baseScale * breath.width);
          info.group.position.y = info.baseY + breath.lift;
          if (info.activity === "welcome_home" && !info.arrivalTurning && !selected) {
            info.group.position.y += 0.042 * Math.max(0, Math.sin((t + idx) * 4.5));
          }
        }
        if (info.departPose) {
          const pose = info.departPose;
          // Someone picked while getting up stays as they are, like their walk.
          if (!selected) pose.elapsed += dt;
          const left = 1 - smoothProgress(pose.elapsed, 0.45);
          if (info.walk) {
            info.group.position.y += (pose.y - 0.02) * left;
            info.group.rotation.x = pose.tilt * left;
          }
          if (left === 0 || !info.walk) info.departPose = null;
        }
        const rig = info.group.userData.rig;
        resetGestureAxes(rig, info);
        // Subtle damped secondary sway on pet ears during movement/idle without disturbing poses.
        if (rig?.ears?.length && animateMotion) {
          const targetEar = info.walk ? Math.sin(info.gaitPhase ?? 0) * 0.08 * (info.gaitStrength ?? 0) : 0;
          info._earLag = secondaryLag(info._earLag ?? 0, targetEar, dt, 11);
          for (const ear of rig.ears) {
            ear.rotation.x = info._earLag;
          }
        }
        const greeting = this.viewerGreeting?.id === id;
        const resting = rig?.spine && (rig.remote || rig.book || rig.waking ||
          (rig.seat && info.activity === "sit") || info.activity === "computer" || info.activity === "wake_alarm");
        const pause = ((selected || greeting) && Boolean(resting))
          || (greeting && Boolean(rig?.prop?.userData?.contacts?.grip))
          || ((selected || greeting) && Boolean(rig?.prop?.userData?.meal));
        // Getting on or off a seat has poses of its own for a moment (seat-moves.js).
        const sleeps = info.sleeping || curledAfterCircle;
        const posed = info.seatPose ? { ...info, ...info.seatPose } : { walk: info.walk, sitting: info.sitting, sleeping: sleeps };
        applyCharacterMotion(rig, { focused: pause, quiet: greeting, deferMeal: true, arriving: Boolean(info.arrivalPose || info.arrivalTurning), walking: Boolean(posed.walk), cleaning: info.walk?.cleaning, sitting: posed.sitting, sleeping: posed.sleeping, activity: info.activity, computerMode: info.computerMode, coffeeStage: info.coffeeStage, filling: info.filling, mirrorStep: info.mirrorStep, washStep: info.washStep, petBedStep: info.petBedStep, catTreeStep: info.catTreeStep, ballStep: info.ballStep, reclined: info.reclined, reaction: info.reaction, personality: info.personality, residentKind: info.residentKind, motion: !((selected || info.held) && info.walk), time: t, phase: idx, gaitPhase: info.gaitPhase, gaitStrength: info.gaitStrength, furniture: this._reachFurniture(info) });
        if (info.yardPeer) updateYardWeather(info, this.residentGroups.get(info.yardPeer), t, true);
        if (info.activity === "pet_welcome" && !info.walk && !info.arrivalTurning) {
          info.group.rotation.y = info.finalRotation + rig.welcomeTurn;
        }
        const photographed = applyPhotoPose(info, photoTime, true);
        info.photoActive = photographed ? info.photoPose.kind : null;
        const snacking = applySnack(this, info, photoTime, true);
        info.snackActive = snacking ? info.snack.at : null;
        if ((photographed || snacking) && greeting) this.viewerGreeting = null;
        blendPose(rig, info.seatPose ? posed : info, t, posed.sleeping);
        if (!photographed && !snacking) this._express(id, info, now, true);
        if (info.arrivalPose && !info.walk) {
          const pose = info.arrivalPose;
          const blend = this.settleResident(info, dt);
          if (pose.mount) {
            if (blend === 1) info.arrivalPose = info.seatPose = null;
          } else {
            info.group.position.y = pose.y + (info.baseY - pose.y) * blend;
            info.group.rotation.x = pose.tilt + (info.sleepTilt - pose.tilt) * blend;
            if (rig?.step) climbStep(info, pose, blend, this.worldOrigin);
            for (const [i, leg] of (info.kneelY == null ? rig?.legs ?? [] : []).entries()) leg.rotation.x = pose.legs[i] + (leg.rotation.x - pose.legs[i]) * blend;
            for (const [i, arm] of (rig?.arms ?? []).entries()) arm.rotation.x = pose.arms[i] + (arm.rotation.x - pose.arms[i]) * blend;
            if (blend === 1) {
              info.arrivalPose = null;
              rig?.step?.position.set(0, 0, 0);
            }
          }
        }
        // Down into the snow and up again the legs fold and unfold in the pose's own cross-fade, so
        // the body's height follows the feet instead of a clock of its own.
        if (info.kneelY != null && (info.arrivalPose || info.departPose) && rig?.knees?.length) {
          groundKneeler(info.group, rig, info.kneelY);
        }
        if (rig?.remote) aimRemote(rig);
        // Blending, gestures and seating can all move the socket after the pose.
        if (rig?.prop?.userData?.meal && info.activity === "snack" && !info.sleeping) alignMeal(rig);
        if (rig?.prop?.userData?.contacts?.grip && rig.prop.parent === rig.hands?.[1]) alignCup(rig);
        if (info.appearing != null) {
          info.appearing += dt;
          const grown = smoothProgress(info.appearing - 0.15, 0.3);
          info.group.scale.multiplyScalar(Math.max(0.02, grown));
          if (grown === 1) info.appearing = null;
        }
      }
      updateBallEffects(this, t, true);
      updateLeisureEffects(this, t);
      updateRobotVacuumEffects(this, t, true);
      updateLawnMower(this, dt, true);
      updateStrayCat(this, now, true);
      for (const tail of this.animatedTails) {
        const ownerId = tail.owner?.userData?.pick?.id;
        const owner = this.residentGroups.get(ownerId);
        const greeting = this.viewerGreeting;
        const reacting = ["pet_cat", "pet_dog", "pet_fox", "pet_play"].includes(owner?.reaction)
          || (owner && greeting?.id === ownerId && !greeting.automatic && !greeting.repeat &&
            !owner.sleeping && !owner.walk && owner.activity !== "nap");
        const mood = reacting ? null : tail.owner?.userData?.rig?.tailSway;
        wagTail(tail, t, dt, mood?.[0] ?? (reacting ? 7 : 4.5), mood?.[1] ?? (reacting ? 0.55 : 0.36));
      }
      for (const fx of this.breezeFX) {
        const p = (t * 0.9 + fx.phase) % 1;
        fx.mat.opacity = 0.55 * (1 - p);
        if (fx.vertical) {
          fx.mesh.position.y = fx.baseY + p * 0.22;
          fx.mesh.scale.setScalar((fx.baseScale ?? 1) * (1 + p * 0.45));
        } else {
          fx.mesh.position.z = fx.baseZ + p * 0.28;
        }
      }
      // A solar panel's glints twinkle and a charger's light breathes (still with reduced motion).
      for (const fx of this.shineFX ?? []) {
        if (fx.pulse) {
          if (fx.pulse.userData.pulsing) fx.pulse.emissiveIntensity = 0.6 + 0.4 * Math.sin(t * 2.6);
        } else if (fx.shown.visible) {
          const beat = Math.max(0, Math.sin(t * 1.9 + fx.phase));
          fx.mat.opacity = 0.15 + 0.75 * beat;
          fx.mesh.scale.setScalar(0.6 + 0.5 * beat);
        }
      }
      // A charging station's light breathes while a robot charges at it.
      for (const fx of this.pulseFX ?? []) {
        if (fx.active) fx.mat.emissiveIntensity = 0.55 + 0.45 * Math.sin(t * 3.4);
      }
      if (this.lampPulseMat) {
        this.lampPulseMat.opacity = 0.42 + 0.42 * (0.5 + 0.5 * Math.sin(t * 3.4));
      }

      if (this.cloudGroup.visible) {
        const cloudEdge = this.bounds.width / 2 + 2;
        for (const c of this.cloudMeshes) {
          c.mesh.position.x += c.speed * dt;
          c.mesh.position.y = c.baseY + Math.sin(t * 0.7 + c.mesh.position.z) * 0.04;
          if (c.mesh.position.x > cloudEdge) c.mesh.position.x = -cloudEdge;
        }
      }

      if (this.rainSystem.visible) {
        const attr = this.rainSystem.geometry.attributes.position;
        const arr = attr.array;
        const fallSpeed = this.weather.heavy ? 5.2 : 4.0;
        for (let i = 0; i < arr.length; i += 6) {
          arr[i] -= dt * 0.35;
          arr[i + 1] -= dt * fallSpeed;
          if (arr[i + 1] < YARD_Y) {
            arr[i] = (Math.random() - 0.5) * 14;
            arr[i + 1] = 5.6;
          }
          arr[i + 3] = arr[i] - 0.03;
          arr[i + 4] = arr[i + 1] - 0.18;
        }
        attr.needsUpdate = true;

        for (const sp of this.splashInstances) {
          const p = (t * 0.68 + sp.phase) % 1;
          const ringScale = 0.35 + p * 1.55;
          sp.ring.scale.set(ringScale, ringScale, 1);
          sp.ringMat.opacity = (1 - p) * 0.38;
          const arcY = 4 * p * (1 - p) * 0.065;
          const spreadR = 0.015 + p * 0.06;
          for (const d of sp.drops) {
            d.mesh.position.set(Math.cos(d.angle) * spreadR, arcY, Math.sin(d.angle) * spreadR);
            d.mat.opacity = (1 - p) * 0.45;
          }
        }
      }

      if (this.snowGroupFX.visible) {
        const stepSnow = (points, speed, swayScale) => {
          const attr = points.geometry.attributes.position;
          const arr = attr.array;
          for (let i = 0; i < arr.length; i += 3) {
            arr[i] += Math.sin(t * 1.3 + i) * dt * swayScale;
            arr[i + 1] -= dt * speed;
            if (arr[i + 1] < YARD_Y) {
              arr[i] = (Math.random() - 0.5) * 15;
              arr[i + 1] = 5.8;
            }
          }
          attr.needsUpdate = true;
        };
        stepSnow(this.snowNear, 1.65, 0.42);
        stepSnow(this.snowFar, 1.15, 0.28);
      }
    }
    if (this.footprints) updateFootprints(this, now, animateMotion);
    updateEntryLighting(this);
    updateSeasonEffects(this, dt, animateMotion);
    if (animateMotion && this.fireflyGroup.visible) {
      const t = this.moteTime;
      for (const f of this.fireflies) {
        f.mesh.position.set(
          f.bx + Math.sin(t * 0.9 + f.phase) * 0.22,
          f.by + Math.sin(t * 1.6 + f.phase) * 0.09,
          f.bz + Math.cos(t * 0.8 + f.phase) * 0.22
        );
        f.mat.opacity = 0.35 + 0.6 * (0.5 + 0.5 * Math.sin(t * 3.1 + f.phase));
      }
    }

    dancePairs(this, now / 1000, animateMotion);
    // Last word on the legs: standing residents keep their shoes on the floor and step.
    for (const info of this.residentGroups.values()) {
      const standing = !info.walk && !info.sitting && !info.sleeping && !info.arrivalPose && !info.reclined;
      const upright = !info.walk && !info.sleeping && !info.arrivalPose && !info.reclined;
      plantFeet(info.group.userData.rig, { standing, upright, time: now / 1000, motion: animateMotion });
    }
    // Counter the vertical motion of the parent during breathing, walking and jumps.
    for (const { group, contactShadow } of this.residentGroups.values()) {
      if (!contactShadow) continue;
      contactShadow.position.y = (CONTACT_Y - group.position.y) / group.scale.y;
      const { pelvis, spine } = group.userData.rig ?? {};
      if (spine) contactShadow.position.set(pelvis.position.x, contactShadow.position.y, pelvis.position.z);
    }
    updateGlows(this);
    setClaySssLight(this.dirLight?.position, this.quality === "low" ? 0 : this.quality === "high" ? 1 : 0.85);
    updateWind(dt, animateMotion, this.quality);
    this.climate?.animate(now, animateMotion);
    let rendered = false;
    if (this.quality === "high" && this.allowPostProcess) {
      this.postProcess ??= new DioramaPostProcess(this.renderer);
      rendered = this.postProcess.render(this, {
        tiltShift: Boolean(this.tiltShift && !this.editMode),
        aoScale: this.resolution?.postScale ?? 0.75,
      });
    }
    if (!rendered) this.renderer.render(this.scene, this.camera);
    drawOutline(this);
  }

  dispose() {
    clearTimeout(this.focusTimer);
    this.deferredResidentRoom = null;
    this._disposed = true;
    this.outlineMask?.dispose();
    this.outlineBox?.dispose();
    this.postProcess?.dispose();
    this.postProcess = null;
    this._lastRoom = null;
    this.setClimate?.(null);
    if (this.dirLight?.shadow?.map) {
      this.dirLight.shadow.map.dispose();
      this.dirLight.shadow.map = null;
    }
    this.dirLight?.dispose?.();
    disposeObjectTree(this.houseRoot, this.sharedMaterials, this.sharedGeometries);
    disposeObjectTree(this.residentRoot, this.sharedMaterials, this.sharedGeometries);
    disposeObjectTree(this.draftGroup, this.sharedMaterials, this.sharedGeometries);
    disposeObjectTree(this.previewGroup, this.sharedMaterials, this.sharedGeometries);
    disposeObjectTree(this.openingSlotsGroup, this.sharedMaterials, this.sharedGeometries);
    disposeObjectTree(this.skyFxGroup, this.sharedMaterials, this.sharedGeometries);
    disposeObjectTree(this.weatherFxGroup, this.sharedMaterials, this.sharedGeometries);
    this.studioGround?.geometry?.dispose();
    this.studioGround?.material?.dispose();
    for (const mat of this._pottedLeafMats?.values() ?? []) {
      this.sharedMaterials.delete(mat);
      mat.dispose();
    }
    this._pottedLeafMats?.clear();
    if (this.bounceLights) {
      for (const light of Object.values(this.bounceLights)) light.dispose?.();
      this.bounceLights = null;
    }
    if (this.skyTextures) {
      for (const tex of this.skyTextures.values()) tex.dispose();
      this.skyTextures.clear();
    } else if (this.skyTexture) {
      this.skyTexture.dispose();
    }
    if (this.moonPhaseTextures) {
      for (const tex of this.moonPhaseTextures.values()) tex.dispose();
      this.moonPhaseTextures.clear();
    }
    this.envRenderTarget?.dispose();
    this.envRenderTarget = null;
    this.nightEnvRenderTarget?.dispose();
    this.nightEnvRenderTarget = null;
    this._studioIblTexture = null;
    this._studioIblNightTexture = null;
    for (const material of this.finishMaterials) { this.sharedMaterials.delete(material); material.dispose(); }
    this.finishMaterials = [];
    for (const record of this._mountedGlbRecords ?? []) {
      for (const geo of record.geometries ?? []) this.sharedGeometries?.delete(geo);
      for (const mat of record.materials ?? []) this.sharedMaterials?.delete(mat);
    }
    this._mountedGlbRecords?.clear();
    this._glbModelOverrides?.clear();
    this.pool?.dispose?.();
    this.assets?.dispose?.();
    this._assetProgressListeners?.clear?.();
    this.kit.dispose();
    this.renderer.dispose();
  }
}
