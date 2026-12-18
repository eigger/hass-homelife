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
  const writing = work.result === "text";
  const evening = work.topic === "evening";
  const mono = work.kind === "sketch";
  const ink = mono ? "#615d58" : evening ? "#473c66" : "#24655f";
  const accent = mono ? "#bbb2a7" : evening ? "#ffad81" : "#ef9951";
  const bottom = writing ? 110 : 210;
  rect(mono ? "#e1dbd0" : evening ? "#8b789e" : "#a5dbdf", 28, 26, 264, bottom - 26);
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(75 + random() * 168, 57, 21, 0, 2 * Math.PI);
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
  }
  if (writing) {
    const lines = { memo: 3, diary: 5, story: 7 }[work.kind];
    for (let i = 0; i < lines; i++) rect(ink, 32, 128 + i * 12, 110 + random() * 145, 4);
    rect(accent, 270, 193, 16, 16);
  }
  return canvas;
}
