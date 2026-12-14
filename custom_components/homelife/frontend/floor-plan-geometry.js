export function planEntrance(spaces) {
  // Prefer the hall's original bottom edge, then another exposed exterior edge.
  const hall = spaces.find(({ id }) => id === "hall");
  for (const room of [hall, ...spaces.filter((space) => space !== hall)].filter(Boolean)) {
    const { x, y, width, height } = room;
    const edges = [
      { x, y: y + height, length: width, dx: 0, dy: 1 },
      { x, y, length: width, dx: 0, dy: -1 },
      { x, y, length: height, dx: -1, dy: 0 },
      { x: x + width, y, length: height, dx: 1, dy: 0 },
    ];
    for (const edge of edges) {
      for (let index = 0; index < edge.length; index++) {
        const px = edge.x + (edge.dy ? index + 0.5 : 0);
        const py = edge.y + (edge.dx ? index + 0.5 : 0);
        const outsideX = px + edge.dx * 0.5;
        const outsideY = py + edge.dy * 0.5;
        if (!spaces.some((space) => outsideX >= space.x && outsideX < space.x + space.width
          && outsideY >= space.y && outsideY < space.y + space.height)) {
          return { x: px, y: py, axis: edge.dx ? "vertical" : "horizontal" };
        }
      }
    }
  }
  return null;
}
