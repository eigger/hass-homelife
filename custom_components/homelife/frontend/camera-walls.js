// Decide whether a wall sits between the camera and a focused room.
export function shouldCutWall(edge, camera, room, enabled, editing) {
  if (!enabled || editing) return false;
  const horizontal = edge.axis === "horizontal";
  const cameraFixed = horizontal ? camera.z : camera.x;
  const cameraAlong = horizontal ? camera.x : camera.z;
  const targetFixed = horizontal ? room.z : room.x;
  const targetAlong = horizontal ? room.x : room.z;
  const delta = cameraFixed - targetFixed;
  if (Math.abs(delta) < 0.01) return false;
  const fraction = (edge.fixed - targetFixed) / delta;
  if (fraction <= 0 || fraction >= 1) return false;
  // Cut the visible side across the room width, not just the centre ray.
  const projected = targetAlong + (cameraAlong - targetAlong) * fraction;
  return Math.abs(edge.along + 0.5 - projected) <= room.halfAlong + 0.5;
}
