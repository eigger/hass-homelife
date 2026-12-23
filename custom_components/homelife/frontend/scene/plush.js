import * as THREE from "../vendor/three.module.min.js";

function ovals(ctx, toy) {
  const ball = new THREE.SphereGeometry(1, 12, 8);
  return (color, x, y, z, w, h, d) => {
    const part = new THREE.Mesh(ball, ctx._stdMat(color, .95));
    part.position.set(x, y, z);
    part.scale.set(w, h, d);
    toy.add(part);
    return part;
  };
}

// Origin at the feet. The same pattern fits a floor cushion or the sleeper's arms, and both toys are
// held at the same place, so they share the size of the head.
function tiger(ctx) {
  const toy = new THREE.Group(), oval = ovals(ctx, toy);
  const gold = "#ed9339", ink = "#402c2b", cream = "#fff0cd";
  oval(gold, 0, .32, 0, .31, .32, .24);
  oval(cream, 0, .29, .13, .23, .24, .14);
  oval(gold, 0, .77, 0, .48, .39, .35);
  for (const sign of [-1, 1]) {
    oval(gold, sign * .33, 1.03, 0, .145, .145, .085);
    oval(cream, sign * .33, 1.03, .06, .093, .093, .04);
    oval(ink, sign * .185, .78, .32, .038, .05, .024);
    oval(cream, sign * .08, .645, .315, .114, .086, .055);
    oval(ink, sign * .38, .72, .203, .084, .026, .029).rotation.y = sign * .76;
    oval(gold, sign * .31, .34, .11, .104, .16, .105).rotation.z = sign * .33;
    oval(cream, sign * .2, .113, .2, .125, .113, .12);
  }
  oval(ink, 0, .718, .37, .053, .036, .03);
  // Forehead stripes form the traditional 王 marking.
  oval(ink, 0, .996, .277, .025, .147, .022).rotation.x = -.66;
  for (const [y, z, w] of [[1.08, .212, .135], [1, .279, .093], [.916, .322, .157]]) {
    oval(ink, 0, y, z, w, .021, .022);
  }
  return toy;
}

function bear(ctx) {
  const toy = new THREE.Group(), oval = ovals(ctx, toy);
  const fur = "#b98252", cream = "#f6e2c0", ink = "#3f2c28", red = "#c8505a";
  oval(fur, 0, .32, 0, .31, .32, .25);
  oval(cream, 0, .29, .13, .2, .22, .14);
  oval(fur, 0, .77, 0, .46, .4, .36);
  oval(cream, 0, .68, .29, .17, .13, .11);
  oval(ink, 0, .735, .395, .055, .038, .03);
  for (const sign of [-1, 1]) {
    oval(fur, sign * .34, 1.09, 0, .16, .16, .09);
    oval(cream, sign * .34, 1.09, .06, .1, .1, .045);
    oval(ink, sign * .18, .83, .31, .04, .05, .025);
    oval(fur, sign * .32, .36, .11, .1, .17, .105).rotation.z = sign * .4;
    oval(fur, sign * .2, .113, .2, .13, .115, .13);
    oval(cream, sign * .2, .113, .32, .075, .07, .02);
    // A bow at the neck.
    oval(red, sign * .1, .47, .24, .09, .06, .04).rotation.z = sign * .35;
  }
  oval(red, 0, .47, .265, .035, .035, .03);
  return toy;
}

const TOYS = { tiger_plush: { make: tiger, mat: "#39877e" }, teddy_bear: { make: bear, mat: "#e6b9a8" } };
export const PLUSH_KINDS = Object.keys(TOYS);

export function buildPlush(ctx, group, kind, w, d) {
  const size = Math.min(w, d);
  ctx._addRoundedBox(group, size, .04, size, 0, .02, 0, ctx._stdMat(TOYS[kind].mat), .018);
  const toy = group.userData.plush = TOYS[kind].make(ctx);
  toy.scale.setScalar(Math.min(size * .88, .22));
  toy.position.y = .04;
  group.add(toy);
  return { height: .04 + toy.scale.y * 1.18 };
}

// Visual only. Pair by stable IDs so two displays agree even with reordered snapshots.
export function syncPlushes(scene, world) {
  const rooms = new Map();
  const byId = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  for (const item of (world.furniture ?? []).filter(f => TOYS[f.kind]).sort(byId)) {
    const home = scene.furnitureGroups?.get(item.id)?.group.userData.plush;
    if (!home) continue;
    home.visible = true;
    if (!rooms.has(item.room_id)) rooms.set(item.room_id, []);
    rooms.get(item.room_id).push({ home, kind: item.kind });
  }
  for (const member of [...(world.residents ?? [])].sort(byId)) {
    const info = scene.residentGroups.get(member.id);
    const rig = info?.group.userData.rig;
    if (!rig?.quilt) continue;
    const own = member.kind.startsWith("person_") && ["sleep", "nap"].includes(member.activity)
      && info.furnitureId === member.furniture_id ? rooms.get(member.current_room_id)?.shift() : null;
    rig.plushHome = own?.home ?? null;
    if (rig.plush) rig.plush.visible = false;
    if (!own) continue;
    // One of each kind is kept: another night it may be the other toy.
    const toy = rig.plush = (rig.plushes ??= {})[own.kind] ??= TOYS[own.kind].make(scene);
    if (!toy.parent) {
      toy.scale.setScalar(.136);
      toy.position.set(0, .085, .113);
      rig.quilt.add(toy);
    }
    toy.visible = Boolean(rig.quilt.visible);
    own.home.visible = !toy.visible;
  }
}
