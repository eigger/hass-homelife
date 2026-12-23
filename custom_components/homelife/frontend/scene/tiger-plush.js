import * as THREE from "../vendor/three.module.min.js";

// Origin at the feet. The same pattern fits a floor cushion or the sleeper's arms.
function tiger(ctx) {
  const toy = new THREE.Group();
  const ball = new THREE.SphereGeometry(1, 12, 8);
  const gold = "#ed9339", ink = "#402c2b", cream = "#fff0cd";
  function oval(color, x, y, z, w, h, d) {
    const part = new THREE.Mesh(ball, ctx._stdMat(color, .95));
    part.position.set(x, y, z);
    part.scale.set(w, h, d);
    toy.add(part);
    return part;
  }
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

export function buildTigerPlush(ctx, group, w, d) {
  const size = Math.min(w, d);
  ctx._addRoundedBox(group, size, .04, size, 0, .02, 0, ctx._stdMat("#39877e"), .018);
  const toy = group.userData.tiger = tiger(ctx);
  toy.scale.setScalar(Math.min(size * .88, .22));
  toy.position.y = .04;
  group.add(toy);
  return { height: .04 + toy.scale.y * 1.18 };
}

// Visual only. Pair by stable IDs so two displays agree even with reordered snapshots.
export function syncTigerPlushes(scene, world) {
  const rooms = new Map();
  const byId = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  for (const item of (world.furniture ?? []).filter(f => f.kind === "tiger_plush").sort(byId)) {
    const home = scene.furnitureGroups?.get(item.id)?.group.userData.tiger;
    if (!home) continue;
    home.visible = true;
    if (!rooms.has(item.room_id)) rooms.set(item.room_id, []);
    rooms.get(item.room_id).push(home);
  }
  for (const member of [...(world.residents ?? [])].sort(byId)) {
    const info = scene.residentGroups.get(member.id);
    const rig = info?.group.userData.rig;
    if (!rig?.quilt) continue;
    rig.tigerHome = member.kind.startsWith("person_") && ["sleep", "nap"].includes(member.activity)
      && info.furnitureId === member.furniture_id ? rooms.get(member.current_room_id)?.shift() : null;
    if (rig.tigerHome && !rig.tiger) {
      rig.tiger = tiger(scene);
      rig.tiger.scale.setScalar(.136);
      rig.tiger.position.set(0, .085, .113);
      rig.quilt.add(rig.tiger);
    }
    if (rig.tiger) rig.tiger.visible = Boolean(rig.tigerHome && rig.quilt.visible);
    if (rig.tigerHome) rig.tigerHome.visible = !rig.tiger.visible;
  }
}
