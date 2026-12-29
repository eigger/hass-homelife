// Season, weather and harvest subjects add fixed marks over the usual landscape.
// The older subjects do not pass through here, so their prints stay as they were.
function subjectMarks(ctx, topic, bottom, ink, sun) {
  const dot = (color, x, y, radius) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, 2 * Math.PI);
    ctx.fill();
  };
  // Three loose rows, so falling things neither clump nor line up in a short print.
  const falling = (i) => [44 + (i % 5) * 52 + Math.floor(i / 5) * 37 % 26,
    32 + Math.floor(i / 5) * (bottom - 56) / 2 + i * 7 % 11];
  const scatter = { spring: ["#f48fb1", 4], autumn: ["#d9722c", 5], snow: ["#ffffff", 4] }[topic];
  if (scatter) {
    for (let i = 0; i < 14; i++) dot(scatter[0], ...falling(i), scatter[1]);
  } else if (topic === "winter") {
    // Lying snow and bare trees, where "snow" is snow in the air.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(28, bottom - 18, 264, 18);
    ctx.strokeStyle = "#5d4636";
    ctx.lineWidth = 4;
    for (const x of [62, 244]) {
      ctx.beginPath();
      for (const [x1, y1, x2, y2] of [[0, 8, 0, 46], [0, 26, -14, 40], [0, 20, 15, 36], [0, 36, -9, 52], [0, 34, 8, 52]]) {
        ctx.moveTo(x + x1, bottom - y1);
        ctx.lineTo(x + x2, bottom - y2);
      }
      ctx.stroke();
    }
  } else if (topic === "summer") {
    for (let i = 0; i < 5; i++) dot("#3f8f4e", 48 + i * 56, bottom - 12, 14);
  } else if (topic === "rain") {
    ctx.fillStyle = "#3d6fa8";
    for (let i = 0; i < 15; i++) ctx.fillRect(...falling(i), 2, 11);
  } else if (topic === "sunny") {
    // Rays around the sun itself.
    for (const [x, y] of [[-1, 0], [1, 0], [0, 1], [-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7], [0.7, 0.7]]) {
      dot("#e8890c", sun + x * 30, 57 + y * 30, 4);
    }
  } else if (topic === "harvest") {
    ctx.fillStyle = "#9b6b3f";
    ctx.fillRect(196, bottom - 24, 58, 20);
    for (let i = 0; i < 3; i++) dot("#e0503c", 208 + i * 17, bottom - 28, 9);
    ctx.fillStyle = ink;
  }
}

// Books of more than one skill have prints of their own.
function bookArt(ctx, kind, random) {
  const rect = (color, ...box) => {
    ctx.fillStyle = color;
    ctx.fillRect(...box);
  };
  const shape = (color, points) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.fill();
  };
  const dot = (color, x, y, radius, from = 0, to = 2 * Math.PI) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, radius, from, to);
    ctx.fill();
  };
  const lines = (x, y, width, count, color) => {
    for (let i = 0; i < count; i++) rect(color, x, y + i * 16, width * (0.6 + random() * 0.4), 5);
  };
  if (kind === "picture_book") {
    // An open book: the friend's picture on one page, the story on the other.
    rect("#a5dbdf", 24, 30, 128, 180);
    dot("#ef9951", 52 + random() * 70, 66, 17);
    shape("#4f9560", [[24, 210], [24, 170], [70 + random() * 30, 112], [152, 182], [152, 210]]);
    shape("#24655f", [[24, 210], [24, 192], [100 + random() * 30, 150], [152, 210]]);
    rect("#d7c5a2", 158, 22, 4, 196);
    rect("#8a4f7d", 176, 36, 92, 12);
    lines(176, 68, 118, 9, "#374056");
  } else if (kind === "recipe_book") {
    rect("#b6603a", 28, 26, 264, 16);
    dot("#eb6446", 90, 108, 42, 0, Math.PI);
    rect("#b6603a", 42, 106, 96, 6);
    for (const x of [70, 90, 110]) rect("#c9b79a", x, 66 + random() * 8, 5, 24);
    lines(164, 62, 120, 7, "#374056");
    lines(40, 176, 250, 3, "#374056");
  } else {
    rect("#4f7d43", 107, 46, 5, 164);
    for (let i = 0; i < 6; i++) {
      const side = i % 2 ? 1 : -1;
      const y = 176 - i * 22;
      const reach = 40 + random() * 30;
      shape(i % 2 ? "#72a95c" : "#3f7a4a", [[109, y], [109 + side * reach * 0.5, y - 22], [109 + side * reach, y - 14], [109 + side * reach * 0.5, y + 2]]);
    }
    dot("#e0503c", 109, 46, 13);
    rect("#c9b79a", 194, 46, 2, 164);
    lines(208, 58, 82, 8, "#615d58");
  }
}

// A song is a game-made name picked by the sheet's own seed, never a real title.
export function songTitle(copy, seed) {
  const heads = copy.songHeads.split("|"), tails = copy.songTails.split("|");
  return heads[seed % heads.length] + " " + tails[Math.floor(seed / heads.length) % tails.length];
}

// A sheet of music: staves and note heads, no readable notation or words.
function scoreArt(ctx, kind, random) {
  const rows = { little_tune: 2, waltz: 3, nocturne: 4 }[kind] ?? 2;
  ctx.fillStyle = "#47427c";
  ctx.fillRect(110, 26, 100, 8);
  for (let row = 0; row < rows; row++) {
    const top = 54 + row * 44;
    for (let line = 0; line < 5; line++) ctx.fillRect(28, top + line * 6, 264, 1);
    for (let i = 0; i < 3; i++) ctx.fillRect(28 + (i + 1) * 87, top, 2, 25);
    for (let i = 0; i < 9; i++) {
      const x = 42 + i * 28 + random() * 9;
      const y = top + Math.floor(random() * 9) * 3;
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, 2 * Math.PI);
      ctx.fill();
      ctx.fillRect(x + 3, y - 19, 2, 19);
    }
  }
}

// The gallery and the desk texture share a single, locale-independent print.
export function workArt(work) {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 240;
  const ctx = canvas.getContext("2d");
  const rect = (color, ...box) => {
    ctx.fillStyle = color;
    ctx.fillRect(...box);
  };
  rect("#704838", 0, 0, 320, 240);
  rect("#fff5db", 9, 9, 302, 222);
  if (work.version !== 1) {
    rect("#bd9969", 90, 110, 140, 20);
    return canvas;
  }
  let state = work.seed % 2147483647;
  const random = () => (state = state * 16807 % 2147483647) / 2147483647;
  if (work.result === "software") {
    // Tiny pixel-art preview. No executable content is stored in a work.
    rect("#32324e", 24, 24, 272, 192);
    rect("#89d6cb", 36, 36, 248, 18);
    for (let i = 0; i < 3; i++) rect("#32324e", 246 + i * 12, 42, 6, 6);
    const snow = work.topic === "snow";
    const glyph = snow ? ["0022200", "0222220", "0212120", "0222320", "0333330", "2221222", "2221222"]
      : work.topic === "bird" ? ["0002200", "0022120", "0022233", "2222220", "0333200", "0030300"]
      : work.kind === "app" ? ["2222222", "2000002", "2000202", "2022002", "2000002", "2222222"]
      : ["2222222", "2122212", "2222222", "2221222", "2222222", "2122212", "2222222"];
    const colors = [null, "#202438", snow ? "#f6fcff" : "#ffe082", "#ff8364"];
    for (let i = 0; i < 18; i++) rect("#77779b", 42 + Math.floor(random() * 39) * 6, 64 + Math.floor(random() * 20) * 6, 4, 4);
    glyph.forEach((row, y) => [...row].forEach((pixel, x) => {
      if (colors[pixel]) rect(colors[pixel], 118 + x * 12, 78 + y * 12, 12, 12);
    }));
    rect("#89d6cb", 88, 184, 144, 6);
    rect("#ff8364", 88, 184, 36 + Math.floor(random() * 90), 6);
    return canvas;
  }
  if (work.result === "score") {
    scoreArt(ctx, work.kind, random);
    return canvas;
  }
  if (["picture_book", "recipe_book", "plant_study"].includes(work.kind)) {
    bookArt(ctx, work.kind, random);
    return canvas;
  }
  const writing = work.result === "text";
  const evening = work.topic === "evening";
  const mono = work.kind === "sketch";
  const ink = mono ? "#615d58" : evening ? "#473c66" : "#24655f";
  const accent = mono ? "#bbb2a7" : evening ? "#ffad81" : "#ef9951";
  const bottom = writing ? 110 : 210;
  rect(mono ? "#e1dbd0" : evening ? "#8b789e" : "#a5dbdf", 28, 26, 264, bottom - 26);
  ctx.fillStyle = accent;
  const sun = 75 + random() * 168;
  ctx.beginPath();
  ctx.arc(sun, 57, 21, 0, 2 * Math.PI);
  ctx.fill();
  for (let i = 0; i < 3; i++) {
    ctx.globalAlpha = work.kind === "watercolor" ? 0.46 : 0.6 + i * 0.2;
    ctx.fillStyle = ink;
    ctx.beginPath();
    ctx.moveTo(28, bottom);
    ctx.lineTo(28, bottom - random() * 35);
    ctx.lineTo(45 + random() * 230, bottom - (writing ? 42 : 100) * (1 - i * 0.2));
    ctx.lineTo(292, bottom - random() * 35);
    ctx.lineTo(292, bottom);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  if (work.topic === "home") {
    rect("#fff3cc", 108, bottom - 28, 38, 27);
    rect(ink, 121, bottom - 16, 11, 16);
    rect(accent, 102, bottom - 34, 50, 9);
  } else if (work.topic === "bird") {
    ctx.fillStyle = ink;
    ctx.font = "bold 32px serif";
    ctx.fillText("⌄", 90, 55);
  } else {
    subjectMarks(ctx, work.topic, bottom, ink, sun);
  }
  if (writing) {
    const lines = { memo: 3, diary: 5, story: 7 }[work.kind];
    for (let i = 0; i < lines; i++) rect(ink, 32, 128 + i * 12, 110 + random() * 145, 4);
    rect(accent, 270, 193, 16, 16);
  }
  return canvas;
}
