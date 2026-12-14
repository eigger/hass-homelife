// Scene anchors are percentages of each background. They project shared room
// spots into each camera without making the artwork part of the saved world.
export const cameras = {
  close: {
    chair: { rug: [45, 65], window: [55.5, 54], corner: [69, 76] },
    bookOnDesk: [24, 40],
    bookByChair: [18, 9],
    seated: [1, -5],
    resident: { desk: [22, 56], rest: [29, 81], sleep: [90, 48] },
  },
  overview: {
    chair: { rug: [42, 51], window: [52, 34], corner: [64, 76] },
    bookOnDesk: [24, 26],
    bookByChair: [15, 12],
    seated: [0, 4],
    resident: { desk: [24, 39], rest: [39, 72], sleep: [86, 34] },
  },
};

// Source rectangles in room-sprites.webp, in x, y, width, height order.
const sprites = {
  close: {
    chair: [49, 37, 317, 298],
    resident: [443, 52, 275, 270],
    book: [789, 106, 341, 205],
    lamp: [1217, 51, 249, 268],
    lampOn: [835, 715, 247, 268],
  },
  overview: {
    chair: [58, 375, 294, 277],
    resident: [460, 393, 237, 241],
    book: [812, 410, 293, 237],
    lamp: [1216, 392, 248, 241],
    lampOn: [1217, 728, 247, 243],
  },
  sleepy: [62, 714, 278, 273],
  sleep: [422, 705, 311, 281],
};

const atlas = new Image();
const atlasReady = new Promise((resolve, reject) => {
  atlas.onload = resolve;
  atlas.onerror = reject;
});
atlas.src = new URL("./room-sprites.webp", import.meta.url);

function offset([x, y], [dx, dy]) {
  return [x + dx, y + dy];
}

export function furniturePosition(item, camera = "overview") {
  const { x, y } = item;
  return camera === "close" ? [50 + (x - 50) * 1.23, 56 + (y - 50) * 1.08] : [x, y];
}

export function furnitureArt(kind, camera = "overview") {
  if (kind === "chair") {
    const canvas = document.createElement("canvas");
    canvas.className = "furniture-art";
    canvas.setAttribute("aria-hidden", "true");
    void drawSprite(canvas, camera, "chair");
    return canvas;
  }
  const art = document.createElement("span");
  art.className = `furniture-art furniture-${kind}`;
  art.setAttribute("aria-hidden", "true");
  art.append(document.createElement("i"));
  return art;
}

export function scenePositions(camera, room) {
  const anchors = cameras[camera];
  const item = room?.apartment?.furniture?.find(({ id }) => id === room.chair.id);
  const chair = room?.chair.spot
    ? anchors.chair[room.chair.spot]
    : item ? furniturePosition(item, camera) : anchors.chair.rug;
  const activity = room?.resident.activity ?? "rest";
  return {
    chair,
    resident:
      activity === "chair"
        ? offset(chair, anchors.seated)
        : anchors.resident[activity],
    book:
      room?.book.trace?.location === "chair"
        ? offset(chair, anchors.bookByChair)
        : anchors.bookOnDesk,
  };
}

export async function drawSprite(canvas, camera, name) {
  const bounds = sprites[camera][name] ?? sprites[name];
  const frame = `${camera}/${name}`;
  if (canvas.dataset.frame === frame) return;
  canvas.dataset.frame = frame;
  try {
    await atlasReady;
  } catch {
    return;
  }
  if (canvas.dataset.frame !== frame) return;
  const [x, y, width, height] = bounds;
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  context.imageSmoothingEnabled = false;
  context.drawImage(atlas, x, y, width, height, 0, 0, width, height);
}
