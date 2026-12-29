import * as THREE from "../vendor/three.module.min.js";
import { VIEW_FOV } from "../scene/shared.js";

const MOVE = 2000;
const DWELL = 12000;
const REPEAT = 90000;

function shown(group) {
  if (!group) return false;
  for (let node = group; node; node = node.parent) if (!node.visible) return false;
  return true;
}

function windowFrame(win, group) {
  const angle = win.axis === "horizontal" ? (win.interiorSign > 0 ? 0 : Math.PI) : -win.interiorSign * Math.PI / 2;
  // Aim inside the sill so the cutaway keeps the target window visible.
  const anchor = win.group.localToWorld(new THREE.Vector3(group.position.x, win.sillH + .18, win.interiorSign * .32));
  return { angle, anchor };
}

export function frameFeather(scene, trace) {
  const win = scene?.openingGroups?.get(trace.target);
  const group = scene?.windowEvents?.get("feather" + trace.id)?.group;
  if (!win || group?.parent !== win.group) return;
  frameShot(scene, { roomId: trace.room, groups: [group], ...windowFrame(win, group) });
}

// One shot per cause. Never select a resident or change any simulation state.
export function cameraShots(scene, room, now, remaining) {
  const time = (scene.expressionClock ?? scene.eventClock) + now / 1000;
  const people = new Map();
  const shots = new Map();
  const floors = new Set(scene.interactiveFloors.filter(shown).map(f => f.userData.roomId));
  for (const member of room.apartment.residents ?? []) {
    const info = scene.residentGroups.get(member.id);
    if (floors.has(member.current_room_id) && info?.currentRoomId === member.current_room_id &&
        !info.walk && shown(info.group)) people.set(member.id, { member, info });
  }
  function add(key, roomId, rank, groups, angle, anchor) {
    if (!floors.has(roomId) || shots.has(key) || !groups.every(shown)) return;
    shots.set(key, { key, roomId, rank, groups, angle, anchor });
  }
  for (const event of room.events?.active ?? []) {
    if (!event.id || !(event.started <= time && time + remaining / 1000 < event.ends)) continue;
    const { id, kind, target, room: roomId } = event;
    const actors = [...people.values()].filter(({ member }) => member.current_room_id === roomId &&
      (member.event_id === id || event.witnesses?.[member.id] != null)).map(({ info }) => info.group);
    const key = "event/" + id;
    if (kind === "bird") {
      const bird = scene.windowEvents?.get("bird" + id);
      const win = scene.openingGroups.get(target);
      if (!win || bird?.group.parent !== win.group || win.group.scale.y <= .95) continue;
      const { angle, anchor } = windowFrame(win, bird.group);
      add(key, roomId, 2, [bird.group, ...actors], angle, anchor);
    } else if (kind === "fledge") {
      const flyer = scene.fledgling;
      const win = scene.openingGroups.get(target);
      if (!win || flyer?.id !== id || flyer.group.parent !== win.group || win.group.scale.y <= .95) continue;
      const { angle, anchor } = windowFrame(win, flyer.group);
      add(key, roomId, 2, [flyer.group, ...actors], angle, anchor);
    } else if ((kind === "parcel" || kind === "paper") && scene[kind]?.data.id === id) {
      const item = scene[kind];
      const anchor = kind === "paper" ? new THREE.Vector3(item.floorX, .16, item.floorZ) : undefined;
      add(key, roomId, 2, [item.group, ...actors], undefined, anchor);
    } else if (kind === "rainbow" && scene.rainbow?.userData.event?.id === id) {
      add(key, roomId, 2, [scene.rainbow], 0);
    } else if (kind === "ball" && actors.length) {
      add(key, roomId, 1, [scene.furnitureGroups.get(target)?.group, ...actors]);
    }
  }
  for (const [id, { member, info }] of people) {
    const roomId = member.current_room_id;
    const work = info.work;
    if (work && work.created_at <= time && time + remaining / 1000 < work.created_at + 2.4) {
      const display = scene.furnitureGroups.get(work.display);
      const groups = [info.group];
      if (display && room.apartment.furniture?.some(f => f.id === work.display && f.room_id === roomId)) groups.push(display.group);
      add("work/" + work.id, roomId, 1, groups);
    }
    const peer = people.get(member.social_peer_id);
    if (peer?.member.current_room_id === roomId && peer.member.social_peer_id === id) {
      add("talk/" + [id, member.social_peer_id].sort().join("/"), roomId, 3, [info.group, peer.info.group]);
    }
    const goal = member.project?.goal;
    if (member.activity === "create" && goal?.stage && goal.desk === member.furniture_id) {
      add(["project", id, goal.desk, goal.stage].join("/"), roomId, 3, [info.group, scene.furnitureGroups.get(goal.desk)?.group]);
    }
    if (!member.event_id) add("room/" + roomId, roomId, 4, []);
  }
  return [...shots.values()].sort((a, b) => a.rank - b.rank);
}

function nextTransition(history) {
  const last = history.at(-1);
  if (!last) return 0;
  const until = Math.max(last.until, history.length >= 3 ? history.at(-3).at + 60000 : 0);
  // Match the alternating speakers in character-motion.js.
  const turn = Math.PI * 1000 / 1.7;
  return last.key.startsWith("talk/") ? Math.ceil(until / turn) * turn : until;
}

export function chooseShot(history, shots, now, alreadyFramed = () => false) {
  while (history.length && now - history[0].at >= REPEAT) history.shift();
  const last = history.at(-1);
  if (now < nextTransition(history)) return;
  // Keep a quiet room stable instead of touring the house on every timer tick.
  const eligible = shots.filter(shot => !(last && shot.rank === 4) && !history.some(h => h.key === shot.key));
  return eligible.find(shot => shot.rank === eligible[0].rank && !alreadyFramed(shot));
}

function frameShot(scene, shot) {
  const points = shot.groups.map(group => group.getWorldPosition(new THREE.Vector3()));
  if (shot.anchor) points[0] = shot.anchor;
  if (shot.groups[0] === scene.rainbow && scene.rainbow) {
    scene.showWholeHome();
  } else {
    scene.focusRoom(shot.roomId);
    if (points.length) {
      const box = new THREE.Box3().setFromPoints(points);
      box.getCenter(scene.targetLookTarget);
      scene.targetLookTarget.y = Math.max(.48, scene.targetLookTarget.y);
      const span = box.getSize(new THREE.Vector3()).length() + 1.65;
      const fit = span / (2 * Math.tan(THREE.MathUtils.degToRad(VIEW_FOV / 2)) * Math.min(1, scene.camera.aspect));
      scene.targetRadius = Math.min(scene.targetRadius, Math.max(4.6, fit));
    }
  }
  const turn = (shot.angle ?? 0) - scene.theta;
  scene.targetTheta = scene.theta + Math.atan2(Math.sin(turn), Math.cos(turn));
}

export class AutoCameraMethods {
  startDirection() {
    const scene = this.renderer;
    if (!scene || !this.viewingMode || this.editing || this.director) return;
    this.director = { saved: scene.cameraPose(), cutaway: scene.autoCutaway, history: [] };
    scene.setAutoCutaway(true);
    this.find(".auto-camera").setAttribute("aria-pressed", "true");
    this.directCamera(true);
  }

  pauseDirection() {
    if (!this.director) return;
    clearTimeout(this.director.timer);
    this.director.paused = true;
    this.renderer.freezeCamera();
  }

  endDirection(restore = true) {
    if (!this.director) return;
    const scene = this.renderer;
    this.pauseDirection();
    scene.setAutoCutaway(this.director.cutaway);
    if (restore) {
      scene.restorePose(this.director.saved);
      if (this.reducedMotion.matches) scene.snapCamera = true;
    }
    this.director = null;
    this.focused = Boolean(scene.focusedRoomId);
    if (this.focused) this.roomId = scene.focusedRoomId;
    this.syncCameraFlags();
    this.find(".auto-camera").setAttribute("aria-pressed", "false");
    this.wake();
  }

  directCamera(explicit = false) {
    const d = this.director;
    const scene = this.renderer;
    if (!d || !scene || !this.room?.apartment || document.hidden || this.root.hidden || !this.stageVisible || this.contextLost) return;
    const resumed = d.paused;
    d.paused = false;
    const now = performance.now();
    const duration = this.reducedMotion.matches ? 0 : MOVE;
    if (!duration && !explicit) return;
    const move = scene.cameraMove;
    const wait = nextTransition(d.history) - now;
    if (resumed && wait > 0) d.timer = setTimeout(() => this.directCamera(), wait + 1);
    if (!move && wait > 0) return;
    const shots = cameraShots(scene, this.room, now, move ? Math.max(0, move.start + MOVE - now) : duration);
    if (move) {
      const current = shots.find(s => s.key === move.key && s.roomId === move.roomId);
      if (!current) scene.freezeCamera();
      else move.visible = () => current.groups.every(shown);
    }
    if (wait > 0) return;
    const shot = chooseShot(d.history, shots, now, candidate =>
      scene.focusedRoomId === candidate.roomId && !scene.isTopView &&
      candidate.groups.every(group => scene._projectWorldPoint(group.getWorldPosition(new THREE.Vector3()))?.visible));
    if (!shot) return;
    frameShot(scene, shot);
    d.history.push({ key: shot.key, at: now, until: now + duration + DWELL });
    if (!duration) scene.snapCamera = true;
    else {
      scene.cameraMove = {
        start: now, duration, progress: 0, key: shot.key, roomId: shot.roomId,
        visible: () => shot.groups.every(shown),
      };
      clearTimeout(d.timer);
      d.timer = setTimeout(() => this.directCamera(), nextTransition(d.history) - now + 1);
    }
    this.wake();
  }
}
