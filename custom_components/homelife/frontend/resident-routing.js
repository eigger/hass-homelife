// Routes on room-local quarter-unit grids. Room transitions exist only at real doorways.
const STEP = 0.25;
const WALKABLE = new Set(["rug", "runner_rug"]);

export function residentRoute(world, start, goal) {
  const spaces = new Map((world.spaces ?? []).map((room) => [room.id, room]));
  if (!spaces.has(start.roomId) || !spaces.has(goal.roomId)) return null;
  const nodes = new Map();
  const roomNodes = new Map();
  const key = (roomId, x, y) => `${roomId}:${x}:${y}`;
  for (const room of spaces.values()) {
    const nx = Math.max(1, Math.round(room.width / STEP));
    const ny = Math.max(1, Math.round(room.height / STEP));
    const furniture = (world.furniture ?? []).filter((item) => item.room_id === room.id && !WALKABLE.has(item.kind));
    const list = [];
    for (let ix = 0; ix < nx; ix++) for (let iy = 0; iy < ny; iy++) {
      const x = room.x + (ix + 0.5) * room.width / nx;
      const y = room.y + (iy + 0.5) * room.height / ny;
      const blocked = furniture.some((item) => {
        const size = world.furniture_sizes?.[item.kind];
        if (!size) return false;
        const swapped = (world.rotations?.[item.id] ?? 0) % 180 !== 0;
        const rawW = size[0] * room.width / 100;
        const rawD = size[1] * room.height / 100;
        const width = swapped ? rawD : rawW;
        const depth = swapped ? rawW : rawD;
        const fx = room.x + item.x * room.width / 100;
        const fy = room.y + item.y * room.height / 100;
        return Math.abs(x - fx) < width / 2 + 0.08 && Math.abs(y - fy) < depth / 2 + 0.08;
      });
      if (blocked) continue;
      const node = { id: key(room.id, ix, iy), roomId: room.id, ix, iy, x, y, links: [] };
      nodes.set(node.id, node); list.push(node);
    }
    roomNodes.set(room.id, list);
  }
  const nearest = (roomId, point, limit = Infinity) => {
    let best = null; let distance = limit;
    for (const node of roomNodes.get(roomId) ?? []) {
      const d = Math.hypot(node.x - point.x, node.y - point.y);
      if (d < distance) { distance = d; best = node; }
    }
    return best;
  };
  const doors = [...(world.doors ?? [])];
  for (const opening of world.openings ?? []) {
    if (opening.kind !== "door") continue;
    const room = spaces.get(opening.room_id);
    if (!room) continue;
    const x = opening.side === "west" ? room.x : opening.side === "east" ? room.x + room.width : room.x + opening.offset + 0.5;
    const y = opening.side === "north" ? room.y : opening.side === "south" ? room.y + room.height : room.y + opening.offset + 0.5;
    const other = [...spaces.values()].find((r) => r.id !== room.id && x >= r.x - 0.01 && x <= r.x + r.width + 0.01 && y >= r.y - 0.01 && y <= r.y + r.height + 0.01);
    if (other) doors.push({ x, y, rooms: [room.id, other.id] });
  }
  for (const door of doors) {
    if (!door.rooms || door.rooms.length !== 2) continue;
    const a = nearest(door.rooms[0], door, 0.4);
    const b = nearest(door.rooms[1], door, 0.4);
    if (!a || !b) continue;
    a.links.push({ node: b, door }); b.links.push({ node: a, door });
  }
  const source = nearest(start.roomId, start);
  const destination = nearest(goal.roomId, goal);
  if (!source || !destination) return null;
  const open = [{ node: source, score: 0 }];
  const cost = new Map([[source.id, 0]]);
  const previous = new Map();
  const closed = new Set();
  while (open.length) {
    let bestIdx = 0;
    for (let i = 1; i < open.length; i++) {
      if (open[i].score < open[bestIdx].score) bestIdx = i;
    }
    const current = open[bestIdx].node;
    open[bestIdx] = open[open.length - 1];
    open.pop();
    if (closed.has(current.id)) continue;
    if (current.id === destination.id) {
      const steps = [];
      let cursor = current;
      while (cursor.id !== source.id) {
        steps.push({ x: cursor.x, y: cursor.y, roomId: cursor.roomId });
        const link = previous.get(cursor.id);
        if (link.door) steps.push({ x: link.door.x, y: link.door.y, roomId: link.node.roomId });
        cursor = link.node;
      }
      steps.push({ x: source.x, y: source.y, roomId: source.roomId });
      return steps.reverse();
    }
    closed.add(current.id);
    const neighbours = [...current.links];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const node = nodes.get(key(current.roomId, current.ix + dx, current.iy + dy));
      if (node) neighbours.push({ node });
    }
    for (const link of neighbours) {
      if (closed.has(link.node.id)) continue;
      const nextCost = cost.get(current.id) + Math.hypot(link.node.x - current.x, link.node.y - current.y);
      if (nextCost >= (cost.get(link.node.id) ?? Infinity)) continue;
      cost.set(link.node.id, nextCost);
      previous.set(link.node.id, { node: current, door: link.door });
      open.push({ node: link.node, score: nextCost + Math.hypot(link.node.x - destination.x, link.node.y - destination.y) });
    }
  }
  return null;
}
