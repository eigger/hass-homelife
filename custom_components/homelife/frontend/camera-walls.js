// Whole-home views expose the camera-facing exterior. Room focus also cuts through partitions.
export function shouldCutWall(edge, camera, room, enabled, editing) {
  if (!enabled || editing) return false;
  const horizontal = edge.axis === "horizontal";
  const cameraFixed = horizontal ? camera.z : camera.x;
  if (!room) {
    return !edge.shared && (edge.rear ? cameraFixed < edge.fixed : cameraFixed > edge.fixed);
  }
  const cameraAlong = horizontal ? camera.x : camera.z;
  const targetFixed = horizontal ? room.z : room.x;
  const targetAlong = horizontal ? room.x : room.z;
  const delta = cameraFixed - targetFixed;
  if (Math.abs(delta) < 0.01) return false;
  const fraction = (edge.fixed - targetFixed) / delta;
  if (fraction <= 0 || fraction >= 1) return false;
  // Cut the visible side across the room width, not just the centre ray. A wall cell that only
  // touches the room's edge (as in a straight-on view) must stay up, so the overlap is strict.
  const projected = targetAlong + (cameraAlong - targetAlong) * fraction;
  return Math.abs(edge.along + 0.5 - projected) < room.halfAlong + 0.5 - 0.01;
}
