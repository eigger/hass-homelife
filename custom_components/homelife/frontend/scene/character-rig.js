// Shared helpers for resident rigs. Joints may be nested (a clay person's head rides the spine,
// its hips the pelvis), so heights are measured through the parent chain instead of read from one
// joint's local position. New joints are optional: models without them keep working.
import * as THREE from "../vendor/three.module.min.js";

const point = new THREE.Vector3();

// Height of a joint's pivot in the resident group's frame (rest pose when the chain is unbent).
export function heightIn(node, group) {
  point.set(0, 0, 0);
  for (let n = node; n && n !== group; n = n.parent) point.multiply(n.scale).applyQuaternion(n.quaternion).add(n.position);
  return point.y;
}

// Where a model without hand joints holds things: the end of its arm group (robot 0.075).
const DEFAULT_REACH = 0.084;

// The socket for hand 0 (left) or 1 (right): the hand joint, or a socket made once at the end of
// the arm, or null when the model has no arms.
export function handSocket(rig, hand) {
  const own = rig?.hands?.[hand];
  if (own) return own;
  const arm = rig?.arms?.[hand];
  if (!arm) return null;
  rig.handSockets ??= [];
  let socket = rig.handSockets[hand];
  if (!socket || socket.parent !== arm) {
    socket = new THREE.Group();
    socket.name = "hand-socket";
    socket.position.y = -(rig.handReach ?? DEFAULT_REACH);
    arm.add(socket);
    rig.handSockets[hand] = socket;
  }
  return socket;
}

// Attach a prop to a hand (0, 1, or "both", which holds it in the right hand) or, with hand null,
// to the resident group like before. Offset and rotation are in the socket's frame. Returns the
// parent it was attached to.
export function attachProp(rig, prop, { hand = null, offset = null, rotation = null } = {}) {
  const index = hand === "both" ? 1 : hand;
  const parent = (index === 0 || index === 1 ? handSocket(rig, index) : null) ?? rig.root;
  parent.add(prop);
  if (offset) prop.position.set(offset[0], offset[1], offset[2]);
  if (rotation) prop.rotation.set(rotation[0], rotation[1], rotation[2]);
  return parent;
}
