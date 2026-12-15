// Update existing joints only; no allocations, timers, or independent animation loop.
export function applyCharacterMotion(rig, { focused = false, cleaning = false, focusYaw = 0, walking = false, sleeping = false, sitting = false, activity = "", reaction = null, motion = true, time = 0, phase = 0 } = {}) {
  if (!rig) return;
  const active = !walking && !sleeping && !focused;
  const chore = (active || (cleaning && !focused)) && motion ? Math.sin(time * 3.8 + phase) : 0;
  const speaking = active && rig.talking && motion && Math.sin(time * 1.7 + rig.speakerOffset) > 0;
  const direction = focused ? focusYaw : active ? rig.lookYaw || 0 : 0;
  const turn = Math.max(-0.88, Math.min(0.88, Math.atan2(Math.sin(direction), Math.cos(direction))));
  const nod = speaking ? 0.12 * Math.sin(time * 6) : 0;
  const pitch = focused ? -0.3 : active && activity === "read" ? 0.24 : 0;
  if (rig.head) rig.head.rotation.set(pitch + nod, turn, focused ? 0.09 : 0, "YXZ");
  if (rig.prop) {
    rig.prop.visible = !walking || Boolean(cleaning);
    if (activity === "sweep") {
      rig.prop.position.set(0.09 - chore * 0.024, 0, 0);
      rig.prop.rotation.y = chore * 0.36;
    } else {
      const sip = activity === "drink" ? (chore + 1) * 0.045 : 0;
      rig.prop.position.set(0, 0.16 + chore * 0.015 + sip, 0.115 - sip * 0.28);
      rig.prop.rotation.x = activity === "water_plant" ? 0.48 + chore * 0.25 : chore * 0.16;
    }
  }
  const swing = motion && walking ? Math.sin(time * 9 + phase) : 0;
  const curled = rig.pet && sleeping && !walking;
  for (const [index, leg] of (rig.legs ?? []).entries()) {
    const direction = rig.pet ? ([1, -1, -1, 1][index] ?? 1) : (index === 0 ? 1 : -1);
    leg.rotation.x = walking ? swing * 0.55 * direction
      : curled ? (index < 2 ? 1.35 : -1.25) : sitting && !rig.pet ? -Math.PI / 2 : 0;
    if (rig.petPose) leg.position.y = curled ? 0.041 : 0.068;
  }
  if (rig.petPose) {
    const { body, head, tailPivot, tuckedTail, fox } = rig.petPose;
    body.position.y = curled ? -0.03 : 0;
    head.position.set(curled ? -0.032 : 0, curled ? 0.131 : 0.218, curled ? 0.045 : 0.072);
    head.rotation.set(curled ? 0.20 : 0, curled ? -0.78 : 0, curled ? 0.16 : 0);
    if (!curled) {
      if (active && activity === "groom") head.rotation.set(0.72 + chore * 0.22, -0.55, 0.22);
      else head.rotation.set(pitch + nod, turn, focused ? 0.2 : 0);
    }
    tailPivot.visible = !curled && !(fox && walking);
    tuckedTail.visible = !tailPivot.visible;
    tuckedTail.position.y = fox && walking ? 0.036 : 0;
  }
  for (const [index, arm] of (rig.arms ?? []).entries()) {
    arm.rotation.x = walking && !cleaning ? -swing * 0.5 * (index === 0 ? 1 : -1)
      : motion && !sleeping && ["greet", "play"].includes(reaction) && index === 1 ? -1.1 + Math.sin(time * 5 + phase) * 0.3
      : activity === "sweep" ? (index === 1 ? -0.97 + chore * 0.22 : -0.18)
      : rig.prop || activity === "bathe" ? -0.88 + chore * 0.18 * (index ? 1 : -1)
      : speaking && index === 1 && activity === "sit" ? -0.74 + nod : ["read", "cook", "play", "drink"].includes(activity) ? -0.65 + (motion && !focused ? Math.sin(time * 2.8 + phase + index) * 0.16 : 0) : 0;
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
    const baseScaleY = eye.baseScaleY ?? 1;
    eye.mesh.scale.y = (focused && sleeping ? 0.48 : sleeping && !walking || blink ? 0.12 : 1) * baseScaleY;
    eye.mesh.position.x = eye.x + gaze;
  }
}
