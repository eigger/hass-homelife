const INTERACT_REACTIONS = new Set(["greet", "play", "pet_cat", "pet_dog", "pet_fox", "pet_play"]);

function selectCharacterAction({ walking, sleeping, sitting, activity, reaction, actions }) {
  if (!actions) return null;
  if (walking) return actions.walk ?? actions.idle ?? actions.static ?? null;
  if (sleeping) return actions.sleep ?? actions.sit ?? actions.static ?? actions.idle ?? null;
  if (sitting) return actions.sit ?? actions.idle ?? actions.static ?? null;
  if (INTERACT_REACTIONS.has(reaction)) return actions.greet ?? actions.play ?? actions.idle ?? null;
  if (activity === "read") return actions.read ?? actions.act ?? actions.idle ?? null;
  if (activity === "cook" || activity === "snack") return actions.act ?? actions.eat ?? actions.idle ?? null;
  if (activity === "play") return actions.play ?? actions.greet ?? actions.idle ?? null;
  return actions.idle ?? actions.static ?? null;
}

// Update existing joints only; no allocations, timers, or independent animation loop.
export function applyCharacterMotion(rig, { walking = false, sleeping = false, sitting = false, activity = "", reaction = null, motion = true, time = 0, phase = 0, dt = 0 } = {}) {
  if (!rig) return;
  if (rig.mixer) {
    const target = selectCharacterAction({ walking, sleeping, sitting, activity, reaction, actions: rig.actions });
    if (target) {
      if (rig.activeAction !== target) {
        if (motion && rig.activeAction) rig.activeAction.fadeOut(0.18);
        else rig.activeAction?.stop?.();
        target.reset();
        target.setEffectiveTimeScale(1);
        target.setEffectiveWeight(1);
        if (motion && rig.activeAction) target.fadeIn(0.18);
        target.play();
        rig.activeAction = target;
      }
      if (motion) {
        rig.mixer.update(Math.min(Math.max(dt || 0, 0), 0.1));
      } else {
        target.time = 0;
        rig.mixer.update(0);
      }
    }
  }
  const swing = motion && walking ? Math.sin(time * 9 + phase) : 0;
  for (const [index, leg] of (rig.legs ?? []).entries()) {
    const direction = rig.pet ? ([1, -1, -1, 1][index] ?? 1) : (index === 0 ? 1 : -1);
    leg.rotation.x = walking ? swing * 0.55 * direction : sitting && !rig.pet ? -Math.PI / 2 : 0;
  }
  for (const [index, arm] of (rig.arms ?? []).entries()) {
    arm.rotation.x = walking ? -swing * 0.5 * (index === 0 ? 1 : -1)
      : motion && !sleeping && ["greet", "play"].includes(reaction) && index === 1 ? -1.1 + Math.sin(time * 5 + phase) * 0.3
      : ["read", "cook", "play"].includes(activity) ? -0.65 + (motion ? Math.sin(time * 2.8 + phase + index) * 0.16 : 0) : 0;
  }
  for (const [index, leaf] of (rig.leaves ?? []).entries()) {
    leaf.mesh.rotation.z = motion && !sleeping
      ? leaf.baseRotZ + Math.sin(time * 2.2 + index * 0.8 + phase) * 0.08
      : leaf.baseRotZ;
  }
  if (rig.book) rig.book.visible = !walking;
  const blink = motion && !sleeping && ((time + phase * 0.37) % 4.7 < 0.13);
  const gaze = motion && !sleeping && !walking ? Math.sin(time * 0.65 + phase) * 0.004 : 0;
  for (const eye of rig.eyes ?? []) {
    eye.mesh.scale.y = sleeping && !walking || blink ? 0.12 : 1;
    eye.mesh.position.x = eye.x + gaze;
  }
}
