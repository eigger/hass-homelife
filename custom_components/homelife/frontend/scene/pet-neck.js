// A pet's head stays on its neck in every pose (MOT-10). The body pitches, rolls and drops about
// the floor under it while each pose places the head on its own, so the head is pulled back to the
// end of the neck here, in one place, whatever posed it: the head pivot does it whenever it rebuilds
// its matrix, which is before anything is drawn or measured on it. A reach is left so that the nose
// still goes down to a bowl, and the skin of the neck stretches over what is left (clay-residents.js).
import * as THREE from "../vendor/three.module.min.js";

// The end of the neck in the body's rest frame, and where the head pivot sits at rest.
export const PET_NECK = new THREE.Vector3(0, 0.19, 0.068);
export const PET_HEAD_AT = [0, 0.218, 0.072];
// The point of the head that rests on the end of the neck, in the head pivot's frame.
const SOCKET = PET_NECK.clone().sub(new THREE.Vector3(...PET_HEAD_AT));
// How far the head may leave the neck: to the side, up, down, and along the body. Reaching down
// also reaches forward.
export const NECK_REACH = { side: 0.025, up: 0.018, down: 0.085, along: 0.025 };

const joint = new THREE.Vector3(), socket = new THREE.Vector3(), slack = new THREE.Vector3();
const clamp = (x, low, high) => Math.min(high, Math.max(low, x));

// How far the head is from the end of the neck, written into ``out`` (the pet's own units).
export function neckOffset(body, head, out = new THREE.Vector3()) {
  joint.copy(PET_NECK).multiply(body.scale).applyQuaternion(body.quaternion).add(body.position);
  socket.copy(SOCKET).applyQuaternion(head.quaternion).add(head.position);
  return out.subVectors(socket, joint);
}

// Move the head pivot back within reach of the neck. A head already within reach is left alone, so
// running this twice changes nothing.
export function seatHead(body, head) {
  const { x, y, z } = neckOffset(body, head, slack);
  const { side, up, down, along } = NECK_REACH;
  head.position.x += clamp(x, -side, side) - x;
  head.position.y += clamp(y, -down, up) - y;
  head.position.z += clamp(z, -along, along + 0.5 * Math.max(0, Math.min(down, -y))) - z;
}

export function attachHead(body, head) {
  head.updateMatrix = function updateSeatedMatrix() {
    seatHead(body, this);
    THREE.Object3D.prototype.updateMatrix.call(this);
  };
}
