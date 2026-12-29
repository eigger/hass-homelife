import * as THREE from "./vendor/three.module.min.js";

function makeCanvas(width, height, draw) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d"), width, height);
  return canvas;
}

function makeOakTextures(tones, sharedMaps = null) {
  const colorCanvas = makeCanvas(512, 512, (g) => {
    g.fillStyle = tones[0];
    g.fillRect(0, 0, 512, 512);
    const rows = 8;
    const rowH = 512 / rows;
    for (let r = 0; r < rows; r++) {
      const offset = (r % 3) * 140;
      for (let col = -1; col < 3; col++) {
        const px = col * 256 + offset;
        const py = r * rowH;
        g.fillStyle = tones[(r * 3 + col + 4) % tones.length];
        g.fillRect(px, py, 254, rowH - 2);
        g.strokeStyle = "rgba(115, 73, 35, 0.14)";
        g.lineWidth = 1;
        for (let k = 0; k < 5; k++) {
          const gy = py + 8 + k * 11;
          g.beginPath();
          g.moveTo(px + 4, gy);
          g.bezierCurveTo(px + 80, gy + ((k % 2) * 3 - 1.5), px + 160, gy - ((k % 2) * 2 - 1), px + 250, gy);
          g.stroke();
        }
        g.fillStyle = "rgba(92, 57, 27, 0.22)";
        g.fillRect(px + 254, py, 2, rowH);
      }
      g.fillStyle = "rgba(92, 57, 27, 0.2)";
      g.fillRect(0, r * rowH + rowH - 2, 512, 2);
    }
  });

  const map = new THREE.CanvasTexture(colorCanvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2.4, 2.4);
  map.colorSpace = THREE.SRGBColorSpace;

  if (sharedMaps) {
    return { map, bumpMap: sharedMaps.bumpMap, roughnessMap: sharedMaps.roughnessMap };
  }

  const bumpCanvas = makeCanvas(512, 512, (g) => {
    g.fillStyle = "#d8d8d8";
    g.fillRect(0, 0, 512, 512);
    const rows = 8;
    const rowH = 512 / rows;
    for (let r = 0; r < rows; r++) {
      const offset = (r % 3) * 140;
      for (let col = -1; col < 3; col++) {
        const px = col * 256 + offset;
        const py = r * rowH;
        const v = 205 + ((r * 7 + col * 11) % 24);
        g.fillStyle = `rgb(${v},${v},${v})`;
        g.fillRect(px, py, 254, rowH - 2);
        g.strokeStyle = "rgba(140, 140, 140, 0.22)";
        g.lineWidth = 1;
        for (let k = 0; k < 5; k++) {
          const gy = py + 8 + k * 11;
          g.beginPath();
          g.moveTo(px + 4, gy);
          g.bezierCurveTo(px + 80, gy + ((k % 2) * 3 - 1.5), px + 160, gy - ((k % 2) * 2 - 1), px + 250, gy);
          g.stroke();
        }
        g.fillStyle = "#484848";
        g.fillRect(px + 254, py, 2, rowH);
      }
      g.fillStyle = "#484848";
      g.fillRect(0, r * rowH + rowH - 2, 512, 2);
    }
  });

  const roughCanvas = makeCanvas(512, 512, (g) => {
    g.fillStyle = "rgb(206,206,206)";
    g.fillRect(0, 0, 512, 512);
    const rows = 8;
    const rowH = 512 / rows;
    for (let r = 0; r < rows; r++) {
      const offset = (r % 3) * 140;
      for (let col = -1; col < 3; col++) {
        const px = col * 256 + offset;
        const py = r * rowH;
        const v = 188 + ((r * 5 + col * 9 + 12) % 30);
        g.fillStyle = `rgb(${v},${v},${v})`;
        g.fillRect(px, py, 254, rowH - 2);
        g.fillStyle = "rgb(245,245,245)";
        g.fillRect(px + 254, py, 2, rowH);
      }
      g.fillStyle = "rgb(245,245,245)";
      g.fillRect(0, r * rowH + rowH - 2, 512, 2);
    }
  });

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2.4, 2.4);

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(2.4, 2.4);

  return { map, bumpMap, roughnessMap };
}

function makeGrassTexture() {
  const canvas = makeCanvas(256, 256, (g) => {
    g.fillStyle = "#f4f7e7";
    g.fillRect(0, 0, 256, 256);
    // Keep the same mottled patches and little blade pairs across scene rebuilds.
    let seed = 17;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    for (let i = 0; i < 48; i++) {
      const x = 24 + random() * 208;
      const y = 24 + random() * 208;
      const patch = g.createRadialGradient(x, y, 0, x, y, 24);
      patch.addColorStop(0, i % 2 ? "#61997644" : "#ffffac88");
      patch.addColorStop(1, "#ffffff00");
      g.fillStyle = patch;
      g.fillRect(x - 24, y - 24, 48, 48);
    }
    g.lineWidth = 1.6;
    g.lineCap = "round";
    for (let i = 0; i < 200; i++) {
      const x = 4 + random() * 248;
      const y = 4 + random() * 248;
      g.strokeStyle = i % 3 ? "#55875a38" : "#ffffaccc";
      g.beginPath();
      g.moveTo(x - 1.8, y - 1.7);
      g.lineTo(x, y);
      g.lineTo(x + 2, y - 3);
      g.stroke();
    }
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(0.32, 0.32);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Seamless multiscale grain shared by all plaster finishes, including custom colours.
function makePlasterTextures() {
  const size = 256;
  let seed = 321;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const height = new Float32Array(size * size);
  for (const cells of [4, 16, 64, 128, 256]) {
    const field = Float32Array.from({ length: cells * cells }, () => random() - 0.5);
    const sample = (x, y) => field[(x % cells) + (y % cells) * cells];
    for (let y = 0; y < size; y++) {
      const v = y * cells / size;
      const j = Math.floor(v);
      for (let x = 0; x < size; x++) {
        const u = x * cells / size;
        const i = Math.floor(u);
        const top = THREE.MathUtils.lerp(sample(i, j), sample(i + 1, j), u - i);
        const bottom = THREE.MathUtils.lerp(sample(i, j + 1), sample(i + 1, j + 1), u - i);
        height[y * size + x] += THREE.MathUtils.lerp(top, bottom, v - j);
      }
    }
  }
  function texture(base, contrast) {
    const canvas = makeCanvas(size, size, (g) => {
      const pixels = g.createImageData(size, size);
      for (let i = 0; i < height.length; i++) {
        const value = base + height[i] * contrast;
        pixels.data.fill(value, i * 4, i * 4 + 3);
        pixels.data[i * 4 + 3] = 255;
      }
      g.putImageData(pixels, 0, 0);
    });
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    return tex;
  }
  const map = texture(237, 18);
  map.colorSpace = THREE.SRGBColorSpace;
  return { map, bumpMap: texture(128, 77) };
}

function landscapePrint(index) {
  const palettes = [
    { bg: "#e9c996", sun: "#e78348", hills: ["#c29462", "#7c927c", "#305658"] },
    { bg: "#efdfbb", sun: "#f7b669", hills: ["#c6794b", "#a74f38", "#663d32"] },
    { bg: "#c6d6cd", sun: "#fff5cd", hills: ["#96b4ad", "#5d818a", "#2e505b"] },
    { bg: "#7d88ad", sun: "#fcefb4", hills: ["#8e81a3", "#5d5a7c", "#383854"] },
  ];
  const p = palettes[index % palettes.length];
  const canvas = makeCanvas(128, 128, (g) => {
    g.fillStyle = "#fcf2dd";
    g.fillRect(0, 0, 128, 128);
    g.beginPath();
    g.rect(12, 12, 104, 104);
    g.clip();
    g.fillStyle = p.bg;
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = p.sun;
    g.beginPath();
    g.arc(74 - (index % 3) * 16, 42 + (index % 3) * 3, 16, 0, Math.PI * 2);
    g.fill();
    p.hills.forEach((color, j) => {
      g.fillStyle = color;
      g.beginPath();
      g.moveTo(0, 128);
      for (let x = 0; x <= 128; x++) g.lineTo(x, 70 + j * 18 + Math.sin(x * 0.042 + index + j * 2) * 11);
      g.lineTo(128, 128);
      g.fill();
    });
  });
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeTileTextures(baseHex, groutHex, cells = 6, repeat = 1.5, tileRough = 120) {
  const step = 256 / cells;
  const colorCanvas = makeCanvas(256, 256, (g) => {
    g.fillStyle = baseHex;
    g.fillRect(0, 0, 256, 256);
    g.strokeStyle = groutHex;
    g.lineWidth = 3;
    for (let i = 0; i <= cells; i++) {
      g.beginPath();
      g.moveTo(i * step, 0);
      g.lineTo(i * step, 256);
      g.moveTo(0, i * step);
      g.lineTo(256, i * step);
      g.stroke();
    }
  });
  const bumpCanvas = makeCanvas(256, 256, (g) => {
    g.fillStyle = "#e6e6e6";
    g.fillRect(0, 0, 256, 256);
    g.strokeStyle = "#4a4a4a";
    g.lineWidth = 4;
    for (let i = 0; i <= cells; i++) {
      g.beginPath();
      g.moveTo(i * step, 0);
      g.lineTo(i * step, 256);
      g.moveTo(0, i * step);
      g.lineTo(256, i * step);
      g.stroke();
    }
  });
  const roughCanvas = makeCanvas(256, 256, (g) => {
    g.fillStyle = `rgb(${tileRough},${tileRough},${tileRough})`;
    g.fillRect(0, 0, 256, 256);
    g.strokeStyle = "rgb(244,244,244)";
    g.lineWidth = 4;
    for (let i = 0; i <= cells; i++) {
      g.beginPath();
      g.moveTo(i * step, 0);
      g.lineTo(i * step, 256);
      g.moveTo(0, i * step);
      g.lineTo(256, i * step);
      g.stroke();
    }
  });

  const map = new THREE.CanvasTexture(colorCanvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(repeat, repeat);
  map.colorSpace = THREE.SRGBColorSpace;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(repeat, repeat);

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(repeat, repeat);

  return { map, bumpMap, roughnessMap };
}

function makeRugTexture(bgHex, borderHex, stripeHex) {
  const canvas = makeCanvas(256, 256, (g) => {
    g.fillStyle = bgHex;
    g.fillRect(0, 0, 256, 256);
    g.fillStyle = "rgba(90, 75, 58, 0.06)";
    for (let y = 0; y < 256; y += 4) {
      for (let x = y % 8 === 0 ? 0 : 2; x < 256; x += 6) g.fillRect(x, y, 3, 2);
    }
    g.strokeStyle = borderHex;
    g.lineWidth = 10;
    g.strokeRect(10, 10, 236, 236);
    if (stripeHex) {
      g.strokeStyle = stripeHex;
      g.lineWidth = 3;
      g.strokeRect(20, 20, 216, 216);
    }
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeRugBumpTexture() {
  const canvas = makeCanvas(128, 128, (g) => {
    g.fillStyle = "#b8b8b8";
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = "#e0e0e0";
    for (let y = 0; y < 128; y += 4) {
      for (let x = y % 8 === 0 ? 0 : 2; x < 128; x += 6) g.fillRect(x, y, 3, 2);
    }
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  return tex;
}

// Shared, repeatable albedo details. Keep the base tint editable on each material.
function makeFurnitureTexture(wood) {
  const canvas = makeCanvas(128, 128, (g) => {
    g.fillStyle = "#fff";
    g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 128; i++) {
      if (wood) {
        const y = (i * 37) % 128;
        g.strokeStyle = `rgba(110, 56, 18, ${0.035 + (i % 7) * 0.018})`;
        g.beginPath();
        g.moveTo(0, y);
        g.bezierCurveTo(36, y + i % 6, 88, y - i % 5, 128, y);
        g.stroke();
      } else {
        g.fillStyle = `rgba(68, 55, 50, ${i % 2 ? 0.025 : 0.075})`;
        g.fillRect(i, 0, 1, 128);
        g.fillRect(0, i, 128, 1);
      }
    }
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function makeContactTexture() {
  const canvas = makeCanvas(128, 128, (g) => {
    g.filter = "blur(8px)";
    g.fillStyle = "rgba(35, 23, 16, 0.68)";
    g.fillRect(13, 13, 102, 102);
  });
  return new THREE.CanvasTexture(canvas);
}

function makeBlobShadowTexture() {
  const canvas = makeCanvas(128, 128, (g) => {
    const grad = g.createRadialGradient(64, 64, 2, 64, 64, 62);
    grad.addColorStop(0, "rgba(31, 25, 20, 0.48)");
    grad.addColorStop(0.22, "rgba(31, 25, 20, 0.32)");
    grad.addColorStop(0.62, "rgba(31, 25, 20, 0.10)");
    grad.addColorStop(1, "rgba(31, 25, 20, 0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
  });
  return new THREE.CanvasTexture(canvas);
}

function makeSunGlowTexture() {
  const canvas = makeCanvas(128, 128, (g) => {
    const grad = g.createRadialGradient(64, 64, 4, 64, 64, 62);
    grad.addColorStop(0, "rgba(255, 248, 205, 0.95)");
    grad.addColorStop(0.35, "rgba(255, 224, 130, 0.48)");
    grad.addColorStop(1, "rgba(255, 210, 110, 0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
  });
  return new THREE.CanvasTexture(canvas);
}

function makePetalTexture(leaf) {
  const canvas = makeCanvas(64, 64, g => {
    g.fillStyle = "#fff";
    g.beginPath();
    g.moveTo(10, 54);
    if (leaf) {
      g.bezierCurveTo(5, 22, 32, 14, 55, 8);
      g.bezierCurveTo(51, 39, 40, 55, 10, 54);
    } else {
      g.bezierCurveTo(-4, 12, 41, -4, 41, 17);
      g.bezierCurveTo(67, 15, 52, 59, 10, 54);
    }
    g.fill();
  });
  return new THREE.CanvasTexture(canvas);
}

function makeSoftParticleTexture() {
  const canvas = makeCanvas(64, 64, (g) => {
    const grad = g.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, "rgba(255, 255, 255, 1)");
    grad.addColorStop(0.45, "rgba(255, 255, 255, 0.8)");
    grad.addColorStop(1, "rgba(255, 255, 255, 0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
  });
  return new THREE.CanvasTexture(canvas);
}

function makeSnowflakeTexture() {
  const canvas = makeCanvas(64, 64, (g) => {
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 30);
    grad.addColorStop(0, "rgba(255, 255, 255, 1)");
    grad.addColorStop(0.55, "rgba(255, 255, 255, 0.96)");
    grad.addColorStop(0.8, "rgba(225, 240, 255, 0.78)");
    grad.addColorStop(0.92, "rgba(135, 168, 204, 0.34)");
    grad.addColorStop(1, "rgba(135, 168, 204, 0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeRoomGlowTexture() {
  const canvas = makeCanvas(256, 256, (g) => {
    const grad = g.createRadialGradient(128, 128, 8, 128, 128, 128);
    grad.addColorStop(0, "rgba(255, 255, 255, 0.95)");
    grad.addColorStop(0.5, "rgba(255, 255, 255, 0.55)");
    grad.addColorStop(1, "rgba(255, 255, 255, 0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeEntryShadeTexture() {
  return new THREE.CanvasTexture(makeCanvas(128, 128, g => {
    const edge = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    edge.addColorStop(0, "rgba(51,32,24,.46)");
    edge.addColorStop(.68, "rgba(51,32,24,.34)");
    edge.addColorStop(1, "rgba(51,32,24,0)");
    g.fillStyle = edge;
    g.fillRect(0, 0, 128, 128);
  }));
}

function makeShaftTexture() {
  return new THREE.CanvasTexture(makeCanvas(128, 128, g => {
    const panes = g.createLinearGradient(0, 0, 128, 0);
    for (const [offset, alpha] of [[0, 0], [.18, .8], [.4, 1], [.5, .18], [.62, .9], [.82, .7], [1, 0]]) {
      panes.addColorStop(offset, `rgba(255,255,255,${alpha})`);
    }
    g.fillStyle = panes;
    g.fillRect(0, 0, 128, 128);
    g.globalCompositeOperation = "destination-in";
    const fade = g.createLinearGradient(0, 0, 0, 128);
    fade.addColorStop(0, "transparent");
    fade.addColorStop(.25, "white");
    fade.addColorStop(1, "transparent");
    g.fillStyle = fade;
    g.fillRect(0, 0, 128, 128);
  }));
}

function makeFootprintTexture() {
  return new THREE.CanvasTexture(makeCanvas(128, 64, g => {
    g.fillStyle = "#fff";
    const pad = (x, y, w, h) => {
      g.beginPath();
      g.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
      g.fill();
    };
    pad(32, 21, 17, 16);
    pad(32, 47, 13, 10);
    pad(96, 40, 17, 13);
    for (const x of [-20, -7, 7, 20]) pad(96 + x, Math.abs(x) > 10 ? 23 : 14, 5, 7);
  }));
}

function makeSunbeamTexture() {
  const canvas = makeCanvas(128, 128, (g) => {
    const grad = g.createRadialGradient(64, 64, 6, 64, 64, 62);
    grad.addColorStop(0, "rgba(255, 246, 204, 0.92)");
    grad.addColorStop(0.45, "rgba(255, 240, 190, 0.52)");
    grad.addColorStop(0.82, "rgba(255, 236, 180, 0.14)");
    grad.addColorStop(1, "rgba(255, 236, 180, 0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ``gaps`` names the parts of a side, as fractions of it, that have no wall to darken the floor.
function makeCornerAOTexture(gaps = {}) {
  const canvas = makeCanvas(128, 128, (g) => {
    g.clearRect(0, 0, 128, 128);
    const drawEdge = (side, x0, y0, x1, y1) => {
      g.save();
      if (gaps[side]) {
        const across = side === "north" || side === "south";
        g.beginPath();
        g.rect(0, 0, 128, 128);
        for (const [from, to] of gaps[side]) {
          if (across) g.rect(from * 128, 0, (to - from) * 128, 128);
          else g.rect(0, from * 128, 128, (to - from) * 128);
        }
        g.clip("evenodd");
      }
      const grad = g.createLinearGradient(x0, y0, x1, y1);
      grad.addColorStop(0, "rgba(38, 28, 20, 0.42)");
      grad.addColorStop(0.5, "rgba(38, 28, 20, 0.12)");
      grad.addColorStop(1, "rgba(38, 28, 20, 0)");
      g.fillStyle = grad;
      g.fillRect(0, 0, 128, 128);
      g.restore();
    };
    drawEdge("north", 0, 0, 0, 18);
    drawEdge("south", 0, 128, 0, 110);
    drawEdge("west", 0, 0, 18, 0);
    drawEdge("east", 128, 0, 110, 0);
  });
  return new THREE.CanvasTexture(canvas);
}

export function makeMoonPhaseTexture(phase = 0.18) {
  const normPhase = ((phase % 1) + 1) % 1;
  const k = Math.cos(normPhase * Math.PI * 2);
  const fraction = (1 - k) / 2;
  const waxing = normPhase <= 0.5;
  const R = 26;

  const canvas = makeCanvas(128, 128, (g) => {
    const glowAlpha = 0.14 + 0.42 * fraction;
    const glow = g.createRadialGradient(64, 64, 12, 64, 64, 60);
    glow.addColorStop(0, `rgba(218, 232, 255, ${glowAlpha.toFixed(2)})`);
    glow.addColorStop(1, "rgba(218, 232, 255, 0)");
    g.fillStyle = glow;
    g.fillRect(0, 0, 128, 128);

    // Subtle earthshine on dark side
    g.fillStyle = "rgba(175, 198, 235, 0.16)";
    g.beginPath();
    g.arc(64, 64, R, 0, Math.PI * 2);
    g.fill();

    // Lit lunar mask
    const mask = makeCanvas(128, 128, (mg) => {
      mg.fillStyle = "#f7faff";
      for (let dy = -R; dy <= R; dy++) {
        const halfW = Math.sqrt(Math.max(0, R * R - dy * dy));
        const xStart = waxing ? k * halfW : -halfW;
        const xEnd = waxing ? halfW : -k * halfW;
        const width = xEnd - xStart;
        if (width > 0.2) mg.fillRect(64 + xStart, 64 + dy, width, 1.2);
      }
      mg.globalCompositeOperation = "source-atop";
      mg.fillStyle = "rgba(186, 202, 224, 0.24)";
      mg.beginPath();
      mg.arc(57, 56, 7, 0, Math.PI * 2);
      mg.arc(72, 69, 5, 0, Math.PI * 2);
      mg.arc(68, 52, 4, 0, Math.PI * 2);
      mg.fill();
    });
    g.drawImage(mask, 0, 0);
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function makeSkyTexture(topHex, bottomHex) {
  const canvas = makeCanvas(512, 256, (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, topHex);
    grad.addColorStop(0.62, bottomHex);
    grad.addColorStop(1, bottomHex);
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);

    // Distant ridges use the current sky palette, including twilight and snow.
    for (const [level, phase, tint] of [[132, 0, 0.28], [155, 2, 0.44], [181, 4, 0.62]]) {
      const haze = g.createLinearGradient(0, level - 12, 0, h);
      haze.addColorStop(0, "#" + new THREE.Color(bottomHex).lerp(new THREE.Color(topHex), tint).getHexString());
      haze.addColorStop(1, bottomHex);
      g.fillStyle = haze;
      g.beginPath();
      g.moveTo(0, h);
      for (let x = 0; x <= w; x++) {
        const y = level + 8 * Math.sin(x / 57 + phase) - 4 * Math.cos(x / 26 - phase);
        g.lineTo(x, y);
      }
      g.lineTo(w, h);
      g.fill();
    }
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function makeRoundedPlateGeo(w, d, depth, r, bevel = 0.025) {
  const shape = new THREE.Shape();
  const hw = w / 2;
  const hd = d / 2;
  const rad = Math.min(r, hw * 0.45, hd * 0.45);
  shape.moveTo(-hw + rad, -hd);
  shape.lineTo(hw - rad, -hd);
  shape.quadraticCurveTo(hw, -hd, hw, -hd + rad);
  shape.lineTo(hw, hd - rad);
  shape.quadraticCurveTo(hw, hd, hw - rad, hd);
  shape.lineTo(-hw + rad, hd);
  shape.quadraticCurveTo(-hw, hd, -hw, hd - rad);
  shape.lineTo(-hw, -hd + rad);
  shape.quadraticCurveTo(-hw, -hd, -hw + rad, -hd);
  return new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
    curveSegments: 10,
  });
}

export const PLASTER_NORMAL_SCALE = 0.22;

const REPEAT = THREE.RepeatWrapping;
const CLAMP = THREE.ClampToEdgeWrapping;
const SRGB = THREE.SRGBColorSpace;
const LINEAR = THREE.NoColorSpace;

export const PBR_SURFACE_SETS = {
  oakFloor: {
    normalScale: 0.45,
    maps: {
      albedo: { path: "textures/oak_floor_albedo.webp", colorSpace: SRGB, wrapS: REPEAT, wrapT: REPEAT, repeat: [2.4, 2.4] },
      normal: { path: "textures/oak_floor_normal.webp", colorSpace: LINEAR, wrapS: REPEAT, wrapT: REPEAT, repeat: [2.4, 2.4] },
      rough: { path: "textures/oak_floor_rough.webp", colorSpace: LINEAR, wrapS: REPEAT, wrapT: REPEAT, repeat: [2.4, 2.4] },
    },
  },
  kitchenTile: {
    normalScale: 0.55,
    maps: {
      albedo: { path: "textures/kitchen_tile_albedo.webp", colorSpace: SRGB, wrapS: REPEAT, wrapT: REPEAT, repeat: [1.8, 1.8] },
      normal: { path: "textures/kitchen_tile_normal.webp", colorSpace: LINEAR, wrapS: REPEAT, wrapT: REPEAT, repeat: [1.8, 1.8] },
      rough: { path: "textures/kitchen_tile_rough.webp", colorSpace: LINEAR, wrapS: REPEAT, wrapT: REPEAT, repeat: [1.8, 1.8] },
    },
  },
  bathTile: {
    normalScale: 0.5,
    maps: {
      albedo: { path: "textures/bath_tile_albedo.webp", colorSpace: SRGB, wrapS: REPEAT, wrapT: REPEAT, repeat: [1.5, 1.5] },
      normal: { path: "textures/bath_tile_normal.webp", colorSpace: LINEAR, wrapS: REPEAT, wrapT: REPEAT, repeat: [1.5, 1.5] },
      rough: { path: "textures/bath_tile_rough.webp", colorSpace: LINEAR, wrapS: REPEAT, wrapT: REPEAT, repeat: [1.5, 1.5] },
    },
  },
  balconyTile: {
    normalScale: 0.52,
    maps: {
      albedo: { path: "textures/balcony_tile_albedo.webp", colorSpace: SRGB, wrapS: REPEAT, wrapT: REPEAT, repeat: [1.5, 1.5] },
      normal: { path: "textures/balcony_tile_normal.webp", colorSpace: LINEAR, wrapS: REPEAT, wrapT: REPEAT, repeat: [1.5, 1.5] },
      rough: { path: "textures/balcony_tile_rough.webp", colorSpace: LINEAR, wrapS: REPEAT, wrapT: REPEAT, repeat: [1.5, 1.5] },
    },
  },
  plaster: {
    normalScale: PLASTER_NORMAL_SCALE,
    maps: {
      albedo: { path: "textures/plaster_albedo.webp", colorSpace: SRGB, wrapS: REPEAT, wrapT: REPEAT, repeat: [1, 1] },
      normal: { path: "textures/plaster_normal.webp", colorSpace: LINEAR, wrapS: REPEAT, wrapT: REPEAT, repeat: [1, 1] },
    },
  },
  rugs: {
    normalScale: 0.4,
    maps: {
      creamAlbedo: { path: "textures/rug_cream_albedo.webp", colorSpace: SRGB, wrapS: CLAMP, wrapT: CLAMP },
      runnerAlbedo: { path: "textures/rug_runner_albedo.webp", colorSpace: SRGB, wrapS: CLAMP, wrapT: CLAMP },
      normal: { path: "textures/rug_normal.webp", colorSpace: LINEAR, wrapS: REPEAT, wrapT: REPEAT, repeat: [2, 2] },
    },
  },
  fabric: {
    normalScale: 0.35,
    maps: {
      albedo: { path: "textures/fabric_albedo.webp", colorSpace: SRGB, wrapS: REPEAT, wrapT: REPEAT, repeat: [1, 1] },
      normal: { path: "textures/fabric_normal.webp", colorSpace: LINEAR, wrapS: REPEAT, wrapT: REPEAT, repeat: [1, 1] },
    },
  },
  wood: {
    normalScale: 0.35,
    maps: {
      albedo: { path: "textures/wood_albedo.webp", colorSpace: SRGB, wrapS: REPEAT, wrapT: REPEAT, repeat: [1, 1] },
      normal: { path: "textures/wood_normal.webp", colorSpace: LINEAR, wrapS: REPEAT, wrapT: REPEAT, repeat: [1, 1] },
      rough: { path: "textures/wood_rough.webp", colorSpace: LINEAR, wrapS: REPEAT, wrapT: REPEAT, repeat: [1, 1] },
    },
  },
  turf: {
    normalScale: 0.38,
    maps: {
      albedo: { path: "textures/turf_albedo.webp", colorSpace: SRGB, wrapS: REPEAT, wrapT: REPEAT, repeat: [0.32, 0.32] },
      normal: { path: "textures/turf_normal.webp", colorSpace: LINEAR, wrapS: REPEAT, wrapT: REPEAT, repeat: [0.32, 0.32] },
    },
  },
  stone: {
    normalScale: 0.32,
    maps: {
      albedo: { path: "textures/stone_albedo.webp", colorSpace: SRGB, wrapS: REPEAT, wrapT: REPEAT, repeat: [1.5, 1.5] },
      normal: { path: "textures/stone_normal.webp", colorSpace: LINEAR, wrapS: REPEAT, wrapT: REPEAT, repeat: [1.5, 1.5] },
    },
  },
  plinth: {
    normalScale: 0.34,
    maps: {
      albedo: { path: "textures/plinth_wood_albedo.webp", colorSpace: SRGB, wrapS: REPEAT, wrapT: REPEAT, repeat: [2, 1] },
      normal: { path: "textures/plinth_wood_normal.webp", colorSpace: LINEAR, wrapS: REPEAT, wrapT: REPEAT, repeat: [2, 1] },
    },
  },
  snow: {
    normalScale: 0.3,
    maps: {
      normal: { path: "textures/snow_normal.webp", colorSpace: LINEAR, wrapS: REPEAT, wrapT: REPEAT, repeat: [1.5, 1.5] },
      rough: { path: "textures/snow_rough.webp", colorSpace: LINEAR, wrapS: REPEAT, wrapT: REPEAT, repeat: [1.5, 1.5] },
    },
  },
  wpBlush: {
    normalScale: 0.28,
    maps: {
      albedo: { path: "textures/wp_blush_albedo.webp", colorSpace: SRGB, wrapS: REPEAT, wrapT: REPEAT, repeat: [0.85, 0.85] },
      normal: { path: "textures/wp_blush_normal.webp", colorSpace: LINEAR, wrapS: REPEAT, wrapT: REPEAT, repeat: [0.85, 0.85] },
    },
  },
  wpLavender: {
    normalScale: 0.28,
    maps: {
      albedo: { path: "textures/wp_lavender_albedo.webp", colorSpace: SRGB, wrapS: REPEAT, wrapT: REPEAT, repeat: [0.85, 0.85] },
      normal: { path: "textures/wp_lavender_normal.webp", colorSpace: LINEAR, wrapS: REPEAT, wrapT: REPEAT, repeat: [0.85, 0.85] },
    },
  },
  wpGold: {
    normalScale: 0.28,
    maps: {
      albedo: { path: "textures/wp_gold_albedo.webp", colorSpace: SRGB, wrapS: REPEAT, wrapT: REPEAT, repeat: [0.85, 0.85] },
      normal: { path: "textures/wp_gold_normal.webp", colorSpace: LINEAR, wrapS: REPEAT, wrapT: REPEAT, repeat: [0.85, 0.85] },
    },
  },
  soil: {
    normalScale: 0.7,
    maps: {
      albedo: { path: "textures/soil_albedo.webp", colorSpace: SRGB, wrapS: REPEAT, wrapT: REPEAT, repeat: [1.5, 1.0] },
      normal: { path: "textures/soil_normal.webp", colorSpace: LINEAR, wrapS: REPEAT, wrapT: REPEAT, repeat: [1.5, 1.0] },
    },
  },
  pyeongsangWood: {
    normalScale: 0.45,
    maps: {
      albedo: { path: "textures/pyeongsang_wood_albedo.webp", colorSpace: SRGB, wrapS: REPEAT, wrapT: REPEAT, repeat: [1.0, 1.0] },
      normal: { path: "textures/pyeongsang_wood_normal.webp", colorSpace: LINEAR, wrapS: REPEAT, wrapT: REPEAT, repeat: [1.0, 1.0] },
    },
  },
  ondolHanji: {
    normalScale: 0.35,
    maps: {
      albedo: { path: "textures/ondol_hanji_albedo.webp", colorSpace: SRGB, wrapS: REPEAT, wrapT: REPEAT, repeat: [1.4, 1.2] },
      normal: { path: "textures/ondol_hanji_normal.webp", colorSpace: LINEAR, wrapS: REPEAT, wrapT: REPEAT, repeat: [1.4, 1.2] },
    },
  },
};

export const STUDIO_IBL_ASSET = {
  path: "env/studio_ibl.png",
  colorSpace: SRGB,
};

export const STUDIO_IBL_NIGHT_ASSET = {
  path: "env/studio_ibl_night.png",
  colorSpace: SRGB,
};

export const WALL_ART_ASSETS = [
  { path: "sprites/wall_art_1.webp", colorSpace: SRGB },
  { path: "sprites/wall_art_2.webp", colorSpace: SRGB },
  { path: "sprites/wall_art_3.webp", colorSpace: SRGB },
  { path: "sprites/wall_art_4.webp", colorSpace: SRGB },
  { path: "sprites/wall_art_5.webp", colorSpace: SRGB },
  { path: "sprites/wall_art_6.webp", colorSpace: SRGB },
  { path: "sprites/wall_art_7.webp", colorSpace: SRGB },
  { path: "sprites/wall_art_8.webp", colorSpace: SRGB },
  { path: "sprites/wall_art_9.webp", colorSpace: SRGB },
  { path: "sprites/wall_art_10.webp", colorSpace: SRGB },
  { path: "sprites/wall_art_11.webp", colorSpace: SRGB },
  { path: "sprites/wall_art_12.webp", colorSpace: SRGB },
];

export const EXTRA_PARTICLE_ATLAS_ASSET = {
  path: "sprites/particles_extra_atlas.png",
  colorSpace: SRGB,
  width: 512,
  height: 256,
  cols: 4,
  rows: 2,
  cells: {
    steam: { col: 0, row: 1, spanCols: 1, spanRows: 1 },
    ember: { col: 1, row: 1, spanCols: 1, spanRows: 1 },
    comet: { col: 2, row: 1, spanCols: 1, spanRows: 1 },
    music: { col: 3, row: 1, spanCols: 1, spanRows: 1 },
    heart: { col: 0, row: 0, spanCols: 1, spanRows: 1 },
    sparkle: { col: 1, row: 0, spanCols: 1, spanRows: 1 },
    drop: { col: 2, row: 0, spanCols: 1, spanRows: 1 },
    blossomPetal: { col: 3, row: 0, spanCols: 1, spanRows: 1 },
  },
};

export const MEMORY_BADGES_ATLAS_ASSET = {
  path: "sprites/memory_badges_atlas.webp",
  colorSpace: SRGB,
  width: 864,
  height: 480,
  cols: 9,
  rows: 5,
};

export const PARTICLE_ATLAS_ASSET = {
  path: "sprites/particles_atlas.png",
  colorSpace: SRGB,
  width: 512,
  height: 256,
  cols: 4,
  rows: 2,
  cells: {
    snowflake: { col: 0, row: 1, spanCols: 1, spanRows: 1 },
    petal: { col: 1, row: 1, spanCols: 1, spanRows: 1 },
    leaf: { col: 2, row: 1, spanCols: 1, spanRows: 1 },
    leafAlt: { col: 3, row: 1, spanCols: 1, spanRows: 1 },
    particle: { col: 0, row: 0, spanCols: 1, spanRows: 1 },
    frost: { col: 1, row: 0, spanCols: 1, spanRows: 1 },
  },
};

export const DECAL_ATLAS_ASSET = {
  path: "sprites/decals_atlas.png",
  colorSpace: SRGB,
  width: 512,
  height: 256,
  cols: 4,
  rows: 2,
  cells: {
    footprints: { col: 0, row: 1, spanCols: 2, spanRows: 1 },
    contact: { col: 2, row: 1, spanCols: 1, spanRows: 1 },
    blob: { col: 3, row: 1, spanCols: 1, spanRows: 1 },
    sunbeam: { col: 0, row: 0, spanCols: 1, spanRows: 1 },
    entryShade: { col: 1, row: 0, spanCols: 1, spanRows: 1 },
    shaft: { col: 2, row: 0, spanCols: 1, spanRows: 1 },
    roomGlow: { col: 3, row: 0, spanCols: 1, spanRows: 1 },
  },
};

function makeAtlasSubTexture(atlasTex, cell, spec) {
  const tex = atlasTex.clone();
  tex.source = atlasTex.source;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.flipY = true;
  const imgW = atlasTex.image?.width || spec.width;
  const imgH = atlasTex.image?.height || spec.height;
  const padU = 0.5 / imgW;
  const padV = 0.5 / imgH;
  const u0 = cell.col / spec.cols + padU;
  const v0 = cell.row / spec.rows + padV;
  const uSpan = cell.spanCols / spec.cols - padU * 2;
  const vSpan = cell.spanRows / spec.rows - padV * 2;
  tex.offset.set(u0, v0);
  tex.repeat.set(uSpan, vSpan);
  tex.needsUpdate = true;
  return tex;
}

export function createMaterialKit(maxAnisotropy = 4) {
  const oak = makeOakTextures(["#d4a672", "#c8965f", "#dcaf7d", "#c28f59", "#cfa06c"]);
  const hallOak = makeOakTextures(["#c89763", "#bc8955", "#d1a06c", "#b5814e", "#c4925e"], oak);
  const fallbackOak = oak.map;
  const fallbackHallOak = hallOak.map;
  const fallbackGrass = makeGrassTexture();
  const plaster = makePlasterTextures();
  const fallbackPlaster = plaster.map;
  const fallbackPrints = Array.from({ length: WALL_ART_ASSETS.length }, (_, i) => landscapePrint(i));
  const prints = [...fallbackPrints];
  const bathTile = makeTileTextures("#dbeae7", "#b5cec9", 6, 1.5, 108);
  const kitchenTile = makeTileTextures("#e2dbcf", "#c5b9aa", 5, 1.8, 122);
  const balconyTile = makeTileTextures("#6e7b86", "#505c66", 5, 1.5, 96);
  const fallbackBathTile = bathTile.map;
  const fallbackKitchenTile = kitchenTile.map;
  const fallbackBalconyTile = balconyTile.map;
  const fallbackCreamRug = makeRugTexture("#ebe4d8", "#dcd3c4", null);
  const fallbackRunnerRug = makeRugTexture("#7a8d89", "#c8bfae", "#e8e0cf");
  const fallbackRugBump = makeRugBumpTexture();
  const fallbackBlob = makeBlobShadowTexture();
  const fallbackContact = makeContactTexture();
  const fallbackWood = makeFurnitureTexture(true);
  const fallbackFabric = makeFurnitureTexture(false);
  const texSunGlow = makeSunGlowTexture();
  const fallbackParticle = makeSoftParticleTexture();
  const fallbackPetal = makePetalTexture(false);
  const fallbackLeaf = makePetalTexture(true);
  const fallbackSnowflake = makeSnowflakeTexture();
  const fallbackRoomGlow = makeRoomGlowTexture();
  const fallbackEntryShade = makeEntryShadeTexture();
  const fallbackShaft = makeShaftTexture();
  const fallbackFootprints = makeFootprintTexture();
  const fallbackSunbeam = makeSunbeamTexture();
  const texCornerAO = makeCornerAOTexture();

  const surfaceTextures = [
    fallbackOak, oak.bumpMap, oak.roughnessMap,
    fallbackHallOak, fallbackWood, fallbackFabric,
    fallbackGrass,
    fallbackBathTile, bathTile.bumpMap, bathTile.roughnessMap,
    fallbackKitchenTile, kitchenTile.bumpMap, kitchenTile.roughnessMap,
    fallbackBalconyTile, balconyTile.bumpMap, balconyTile.roughnessMap,
    fallbackCreamRug, fallbackRunnerRug, fallbackRugBump,
  ];
  const textures = [
    ...surfaceTextures,
    fallbackPlaster, plaster.bumpMap, ...fallbackPrints,
    fallbackBlob, fallbackContact, texSunGlow, fallbackParticle, fallbackPetal, fallbackLeaf, fallbackSnowflake,
    fallbackRoomGlow, fallbackEntryShade, fallbackShaft, fallbackFootprints, fallbackSunbeam, texCornerAO,
  ];
  const derivedTextures = [];

  // Loaded PBR maps are owned by assetLoader; kit holds references only.
  const pbr = {
    oakAlbedo: null, oakNormal: null, oakRough: null,
    kitchenAlbedo: null, kitchenNormal: null, kitchenRough: null,
    bathAlbedo: null, bathNormal: null, bathRough: null,
    balconyAlbedo: null, balconyNormal: null, balconyRough: null,
    plasterAlbedo: null, plasterNormal: null,
    rugCreamAlbedo: null, rugRunnerAlbedo: null, rugNormal: null,
    fabricAlbedo: null, fabricNormal: null,
    woodAlbedo: null, woodNormal: null, woodRough: null,
    turfAlbedo: null, turfNormal: null,
    stoneAlbedo: null, stoneNormal: null,
    plinthAlbedo: null, plinthNormal: null,
    snowNormal: null, snowRough: null,
    wpBlushAlbedo: null, wpBlushNormal: null,
    wpLavenderAlbedo: null, wpLavenderNormal: null,
    wpGoldAlbedo: null, wpGoldNormal: null,
    soilAlbedo: null, soilNormal: null,
    pyeongsangWoodAlbedo: null, pyeongsangWoodNormal: null,
    ondolHanjiAlbedo: null, ondolHanjiNormal: null,
  };
  const sprite = {
    snowflake: null,
    petal: null,
    leaf: null,
    leafAlt: null,
    particle: null,
    frost: null,
    steam: null,
    ember: null,
    comet: null,
    music: null,
    heart: null,
    sparkle: null,
    drop: null,
    blossomPetal: null,
    footprints: null,
    contact: null,
    blob: null,
    sunbeam: null,
    entryShade: null,
    shaft: null,
    roomGlow: null,
  };
  const fallbackSteam = makeSoftParticleTexture();
  textures.push(fallbackSteam);
  const fallbackSwaps = new Map([
    [fallbackSnowflake, () => sprite.snowflake ?? fallbackSnowflake],
    [fallbackPetal, () => sprite.petal ?? fallbackPetal],
    [fallbackLeaf, () => sprite.leaf ?? fallbackLeaf],
    [fallbackParticle, () => sprite.particle ?? fallbackParticle],
    [fallbackSteam, () => sprite.steam ?? fallbackSteam],
    [fallbackFootprints, () => sprite.footprints ?? fallbackFootprints],
    [fallbackContact, () => sprite.contact ?? fallbackContact],
    [fallbackBlob, () => sprite.blob ?? fallbackBlob],
    [fallbackSunbeam, () => sprite.sunbeam ?? fallbackSunbeam],
    [fallbackEntryShade, () => sprite.entryShade ?? fallbackEntryShade],
    [fallbackShaft, () => sprite.shaft ?? fallbackShaft],
    [fallbackRoomGlow, () => sprite.roomGlow ?? fallbackRoomGlow],
    ...fallbackPrints.map((fb, idx) => [fb, () => prints[idx]]),
  ]);
  let detailEnabled = true;
  const microVarUniform = { value: 1.0 };

  function attachWorldVariation(mat, macroAmp, roughAmp, tag) {
    if (!mat?.isMeshStandardMaterial) return;
    const prevCompile = mat.onBeforeCompile;
    const key = `homelife-mvar|${tag}`;
    const mAmp = Number(macroAmp).toFixed(4);
    const fAmp = (Number(macroAmp) * 0.36).toFixed(4);
    const rAmp = Number(roughAmp).toFixed(4);
    const rfAmp = (Number(roughAmp) * 0.4).toFixed(4);
    mat.onBeforeCompile = (shader, renderer) => {
      prevCompile?.call(mat, shader, renderer);
      shader.uniforms.uMicroVar = microVarUniform;
      shader.vertexShader = shader.vertexShader
        .replace("void main() {", "varying vec3 vMvWorld;\nvoid main() {")
        .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvMvWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;");
      shader.fragmentShader = shader.fragmentShader
        .replace("void main() {", "uniform float uMicroVar;\nvarying vec3 vMvWorld;\nvoid main() {")
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
           float mvMacro = sin(vMvWorld.x * 1.9 + sin(vMvWorld.z * 1.6)) * cos(vMvWorld.z * 2.1 + vMvWorld.y * 1.4);
           float mvFine = sin(vMvWorld.x * 34.0 + vMvWorld.y * 28.0) * cos(vMvWorld.z * 31.0);
           diffuseColor.rgb *= (1.0 + (mvMacro * ${mAmp} + mvFine * ${fAmp}) * uMicroVar);`,
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `#include <roughnessmap_fragment>
           roughnessFactor = clamp(roughnessFactor + (mvMacro * ${rAmp} + mvFine * ${rfAmp}) * uMicroVar, 0.05, 0.98);`,
        );
    };
    mat.customProgramCacheKey = () => key;
    mat.needsUpdate = true;
  }

  const matOakFloor = new THREE.MeshStandardMaterial({
    map: fallbackOak, bumpMap: oak.bumpMap, bumpScale: 0.014, roughnessMap: oak.roughnessMap, roughness: 0.88, metalness: 0.01,
  });
  const matLivingFloor = new THREE.MeshStandardMaterial({
    map: fallbackOak, bumpMap: oak.bumpMap, bumpScale: 0.014, roughnessMap: oak.roughnessMap, color: "#fff8ee", roughness: 0.88, metalness: 0.01,
  });
  const matHallFloor = new THREE.MeshStandardMaterial({
    map: fallbackHallOak, bumpMap: hallOak.bumpMap, bumpScale: 0.014, roughnessMap: hallOak.roughnessMap, roughness: 0.88, metalness: 0.01,
  });
  const matKitchenFloor = new THREE.MeshStandardMaterial({
    map: fallbackKitchenTile, bumpMap: kitchenTile.bumpMap, bumpScale: 0.012, roughnessMap: kitchenTile.roughnessMap, roughness: 0.9, metalness: 0.03,
  });
  const matBathFloor = new THREE.MeshStandardMaterial({
    map: fallbackBathTile, bumpMap: bathTile.bumpMap, bumpScale: 0.012, roughnessMap: bathTile.roughnessMap, roughness: 0.88, metalness: 0.04,
  });
  const matBalconyFloor = new THREE.MeshStandardMaterial({
    map: fallbackBalconyTile, bumpMap: balconyTile.bumpMap, bumpScale: 0.012, roughnessMap: balconyTile.roughnessMap, roughness: 0.88, metalness: 0.06,
  });
  const matPlaster = new THREE.MeshStandardMaterial({
    color: "#ffecd6", vertexColors: true, map: fallbackPlaster, bumpMap: plaster.bumpMap, bumpScale: 0.024, roughness: 0.9, metalness: 0.0,
  });
  const matCurtain = new THREE.MeshStandardMaterial({
    color: "#fff2df", map: fallbackFabric, roughness: 0.94, vertexColors: true, side: THREE.DoubleSide,
  });
  const matWallCap = new THREE.MeshStandardMaterial({ color: "#e3d4bf", roughness: 0.86 });
  const matCurb = new THREE.MeshStandardMaterial({ color: "#d9dad6", roughness: 0.88 });
  const matSlab = new THREE.MeshStandardMaterial({ color: "#8c939c", roughness: 0.84 });
  const matTurf = new THREE.MeshStandardMaterial({ color: "#77ad64", map: fallbackGrass, roughness: 0.9, metalness: 0.0 });
  const matPlinth = new THREE.MeshStandardMaterial({ color: "#6f4e37", roughness: 0.86 });
  const matPlinthTrim = new THREE.MeshStandardMaterial({ color: "#4a3324", roughness: 0.88 });
  const matSteppingStone = new THREE.MeshStandardMaterial({ color: "#dfd7c9", roughness: 0.76, metalness: 0.03 });
  const matWoodLight = new THREE.MeshStandardMaterial({ color: "#c99a69", map: fallbackWood, roughness: 0.65 });
  const matWoodMid = new THREE.MeshStandardMaterial({ color: "#a5774b", map: fallbackWood, roughness: 0.72 });
  const matMetalDark = new THREE.MeshStandardMaterial({ color: "#3d4550", roughness: 0.52, metalness: 0.35 });
  const matStainless = new THREE.MeshStandardMaterial({ color: "#c3c9ce", roughness: 0.32, metalness: 0.62 });
  const matSnow = new THREE.MeshStandardMaterial({ color: "#f3f8fe", roughness: 0.88 });
  const matGlass = new THREE.MeshStandardMaterial({
    color: "#d4e8f7",
    transparent: true,
    opacity: 0.16,
    roughness: 0.12,
    metalness: 0.15,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  // preserveRoughness keeps weather-controlled roughness (e.g. rain-wet stepping stones, turf) intact.
  const detailBindings = [
    { mat: matOakFloor, fbBump: oak.bumpMap, fbRough: oak.roughnessMap, pbrNormalKey: "oakNormal", pbrRoughKey: "oakRough", normalScale: PBR_SURFACE_SETS.oakFloor.normalScale, hiRough: 0.88, loRough: 0.8 },
    { mat: matLivingFloor, fbBump: oak.bumpMap, fbRough: oak.roughnessMap, pbrNormalKey: "oakNormal", pbrRoughKey: "oakRough", normalScale: PBR_SURFACE_SETS.oakFloor.normalScale, hiRough: 0.88, loRough: 0.8 },
    { mat: matHallFloor, fbBump: hallOak.bumpMap, fbRough: hallOak.roughnessMap, pbrNormalKey: "oakNormal", pbrRoughKey: "oakRough", normalScale: PBR_SURFACE_SETS.oakFloor.normalScale, hiRough: 0.88, loRough: 0.8 },
    { mat: matKitchenFloor, fbBump: kitchenTile.bumpMap, fbRough: kitchenTile.roughnessMap, pbrNormalKey: "kitchenNormal", pbrRoughKey: "kitchenRough", normalScale: PBR_SURFACE_SETS.kitchenTile.normalScale, hiRough: 0.9, loRough: 0.56 },
    { mat: matBathFloor, fbBump: bathTile.bumpMap, fbRough: bathTile.roughnessMap, pbrNormalKey: "bathNormal", pbrRoughKey: "bathRough", normalScale: PBR_SURFACE_SETS.bathTile.normalScale, hiRough: 0.88, loRough: 0.48 },
    { mat: matBalconyFloor, fbBump: balconyTile.bumpMap, fbRough: balconyTile.roughnessMap, pbrNormalKey: "balconyNormal", pbrRoughKey: "balconyRough", normalScale: PBR_SURFACE_SETS.balconyTile.normalScale, hiRough: 0.88, loRough: 0.35 },
    { mat: matPlaster, fbBump: plaster.bumpMap, fbRough: null, pbrNormalKey: "plasterNormal", pbrRoughKey: null, normalScale: PBR_SURFACE_SETS.plaster.normalScale, hiRough: 0.9, loRough: 0.9 },
    { mat: matCurtain, fbBump: null, fbRough: null, pbrNormalKey: "fabricNormal", pbrRoughKey: null, normalScale: PBR_SURFACE_SETS.fabric.normalScale, preserveRoughness: true },
    { mat: matWoodLight, fbBump: null, fbRough: null, pbrNormalKey: "woodNormal", pbrRoughKey: "woodRough", normalScale: PBR_SURFACE_SETS.wood.normalScale, hiRough: 0.88, loRough: 0.65 },
    { mat: matWoodMid, fbBump: null, fbRough: null, pbrNormalKey: "woodNormal", pbrRoughKey: "woodRough", normalScale: PBR_SURFACE_SETS.wood.normalScale, hiRough: 0.96, loRough: 0.72 },
    { mat: matTurf, fbBump: null, fbRough: null, pbrNormalKey: "turfNormal", pbrRoughKey: null, normalScale: PBR_SURFACE_SETS.turf.normalScale, preserveRoughness: true },
    { mat: matSteppingStone, fbBump: null, fbRough: null, pbrNormalKey: "stoneNormal", pbrRoughKey: null, normalScale: PBR_SURFACE_SETS.stone.normalScale, preserveRoughness: true },
    { mat: matSlab, fbBump: null, fbRough: null, pbrNormalKey: "stoneNormal", pbrRoughKey: null, normalScale: PBR_SURFACE_SETS.stone.normalScale, preserveRoughness: true },
    { mat: matCurb, fbBump: null, fbRough: null, pbrNormalKey: "stoneNormal", pbrRoughKey: null, normalScale: PBR_SURFACE_SETS.stone.normalScale, preserveRoughness: true },
    { mat: matPlinth, fbBump: null, fbRough: null, pbrNormalKey: "plinthNormal", pbrRoughKey: null, normalScale: PBR_SURFACE_SETS.plinth.normalScale, preserveRoughness: true },
    { mat: matPlinthTrim, fbBump: null, fbRough: null, pbrNormalKey: "plinthNormal", pbrRoughKey: null, normalScale: PBR_SURFACE_SETS.plinth.normalScale, preserveRoughness: true },
    { mat: matSnow, fbBump: null, fbRough: null, pbrNormalKey: "snowNormal", pbrRoughKey: "snowRough", normalScale: PBR_SURFACE_SETS.snow.normalScale, hiRough: 1.0, loRough: 0.88 },
  ];

  function applyBinding(binding) {
    const { mat, fbBump, fbRough, pbrNormalKey, pbrRoughKey, normalScale, hiRough, loRough, preserveRoughness } = binding;
    if (detailEnabled) {
      const pbrNormal = pbrNormalKey ? pbr[pbrNormalKey] : null;
      const pbrRough = pbrRoughKey ? pbr[pbrRoughKey] : null;
      mat.normalMap = pbrNormal ?? null;
      if (pbrNormal && mat.normalScale) mat.normalScale.set(normalScale, normalScale);
      mat.bumpMap = pbrNormal ? null : fbBump;
      mat.roughnessMap = pbrRough ?? fbRough;
      if (!preserveRoughness) {
        mat.roughness = (pbrRough || fbRough) ? hiRough : loRough;
      }
    } else {
      mat.normalMap = null;
      mat.bumpMap = null;
      mat.roughnessMap = null;
      if (!preserveRoughness) {
        mat.roughness = loRough;
      }
    }
    mat.needsUpdate = true;
  }

  function applyAnisotropy(level) {
    for (const tex of surfaceTextures) {
      tex.anisotropy = level;
      tex.needsUpdate = true;
    }
  }

  function setDetailMapsEnabled(enabled) {
    detailEnabled = Boolean(enabled);
    microVarUniform.value = detailEnabled ? 1.0 : 0.0;
    matPlaster.vertexColors = detailEnabled;
    for (const binding of detailBindings) {
      applyBinding(binding);
    }
  }

  function setVariationStrength(strength) {
    microVarUniform.value = detailEnabled ? Math.max(0, Math.min(1.5, Number(strength) || 0)) : 0.0;
  }

  function applyLoadedAlbedos() {
    if (pbr.oakAlbedo) {
      matOakFloor.map = pbr.oakAlbedo;
      matLivingFloor.map = pbr.oakAlbedo;
      matHallFloor.map = pbr.oakAlbedo;
      matHallFloor.color.set("#e5cfb8");
      matOakFloor.needsUpdate = matLivingFloor.needsUpdate = matHallFloor.needsUpdate = true;
    }
    if (pbr.kitchenAlbedo) { matKitchenFloor.map = pbr.kitchenAlbedo; matKitchenFloor.needsUpdate = true; }
    if (pbr.bathAlbedo) { matBathFloor.map = pbr.bathAlbedo; matBathFloor.needsUpdate = true; }
    if (pbr.balconyAlbedo) { matBalconyFloor.map = pbr.balconyAlbedo; matBalconyFloor.needsUpdate = true; }
    if (pbr.plasterAlbedo) { matPlaster.map = pbr.plasterAlbedo; matPlaster.needsUpdate = true; }
    if (pbr.fabricAlbedo) { matCurtain.map = pbr.fabricAlbedo; matCurtain.needsUpdate = true; }
    if (pbr.woodAlbedo) {
      matWoodLight.map = pbr.woodAlbedo;
      matWoodMid.map = pbr.woodAlbedo;
      matWoodLight.needsUpdate = matWoodMid.needsUpdate = true;
    }
    // Preserve matTurf.map === null during snow weather.
    if (pbr.turfAlbedo && matTurf.map !== null) {
      matTurf.map = pbr.turfAlbedo;
      matTurf.needsUpdate = true;
    }
    if (pbr.stoneAlbedo) {
      matSteppingStone.map = pbr.stoneAlbedo;
      matSlab.map = pbr.stoneAlbedo;
      matCurb.map = pbr.stoneAlbedo;
      matSteppingStone.needsUpdate = matSlab.needsUpdate = matCurb.needsUpdate = true;
    }
    if (pbr.plinthAlbedo) {
      matPlinth.map = pbr.plinthAlbedo;
      matPlinthTrim.map = pbr.plinthAlbedo;
      matPlinth.needsUpdate = matPlinthTrim.needsUpdate = true;
    }
  }

  // Sync dynamic materials outside kit.materials (fabric, rugs, wall prints, sprites, and decals).
  // Never touches mat.color or mat.roughness so user finishes are preserved intact.
  function syncDynamicMaterial(mat) {
    if (!mat) return false;
    if (mat.map && fallbackSwaps.has(mat.map)) {
      const nextMap = fallbackSwaps.get(mat.map)();
      if (nextMap && nextMap !== mat.map) {
        mat.map = nextMap;
        mat.needsUpdate = true;
        return true;
      }
      return false;
    }
    if (!mat.isMeshStandardMaterial) return false;
    const pbrKind = mat.userData?.pbrKind;
    if (pbrKind) {
      const wpTable = {
        wp_blush: ["wpBlushAlbedo", "wpBlushNormal", PBR_SURFACE_SETS.wpBlush.normalScale],
        wp_lavender: ["wpLavenderAlbedo", "wpLavenderNormal", PBR_SURFACE_SETS.wpLavender.normalScale],
        wp_gold: ["wpGoldAlbedo", "wpGoldNormal", PBR_SURFACE_SETS.wpGold.normalScale],
      };
      if (wpTable[pbrKind]) {
        const [aKey, nKey, nScale] = wpTable[pbrKind];
        const usePattern = detailEnabled && Boolean(pbr[aKey]);
        const nextMap = usePattern ? pbr[aKey] : (pbr.plasterAlbedo ?? fallbackPlaster);
        const nextNormal = usePattern ? pbr[nKey] : (detailEnabled ? pbr.plasterNormal : null);
        const nextBump = usePattern ? null : (detailEnabled ? (pbr.plasterNormal ? null : plaster.bumpMap) : null);
        const nextColor = usePattern ? "#ffffff" : (mat.userData.fallbackColor ?? "#ffecd6");
        const nextVC = usePattern ? false : detailEnabled;
        const changed = mat.map !== nextMap || mat.normalMap !== nextNormal || mat.bumpMap !== nextBump || mat.vertexColors !== nextVC;
        mat.map = nextMap;
        mat.normalMap = nextNormal;
        mat.bumpMap = nextBump;
        mat.vertexColors = nextVC;
        mat.color?.set(nextColor);
        if (nextNormal && mat.normalScale) {
          const s = usePattern ? nScale : PBR_SURFACE_SETS.plaster.normalScale;
          mat.normalScale.set(s, s);
        }
        if (changed) mat.needsUpdate = true;
        return changed;
      }
      const auxTable = {
        soil: ["soilAlbedo", "soilNormal", PBR_SURFACE_SETS.soil.normalScale, true],
        pyeongsang_wood: ["pyeongsangWoodAlbedo", "pyeongsangWoodNormal", PBR_SURFACE_SETS.pyeongsangWood.normalScale, false],
        ondol_hanji: ["ondolHanjiAlbedo", "ondolHanjiNormal", PBR_SURFACE_SETS.ondolHanji.normalScale, false],
      };
      if (auxTable[pbrKind]) {
        const [aKey, nKey, nScale, keepTint] = auxTable[pbrKind];
        const useTex = detailEnabled && Boolean(pbr[aKey]);
        const nextMap = useTex ? pbr[aKey] : null;
        const nextNormal = useTex ? pbr[nKey] : null;
        const nextColor = useTex ? (keepTint ? (mat.userData.soilTint ?? "#ffffff") : "#ffffff") : (mat.userData.fallbackColor ?? "#ffffff");
        const changed = mat.map !== nextMap || mat.normalMap !== nextNormal || mat.color?.getHexString() !== new THREE.Color(nextColor).getHexString();
        mat.map = nextMap;
        mat.normalMap = nextNormal;
        mat.color?.set(nextColor);
        if (nextNormal && mat.normalScale) mat.normalScale.set(nScale, nScale);
        if (changed) mat.needsUpdate = true;
        return changed;
      }
    }
    if (mat.map === fallbackFabric || (pbr.fabricAlbedo && mat.map === pbr.fabricAlbedo)) {
      const nextMap = pbr.fabricAlbedo ?? fallbackFabric;
      const nextNormal = detailEnabled ? pbr.fabricNormal : null;
      const changed = mat.map !== nextMap || mat.normalMap !== nextNormal;
      mat.map = nextMap;
      mat.normalMap = nextNormal;
      if (nextNormal && mat.normalScale) {
        const s = PBR_SURFACE_SETS.fabric.normalScale;
        mat.normalScale.set(s, s);
      }
      if (changed) mat.needsUpdate = true;
      return changed;
    }
    const isCreamRug = mat.map === fallbackCreamRug || (pbr.rugCreamAlbedo && mat.map === pbr.rugCreamAlbedo);
    const isRunnerRug = mat.map === fallbackRunnerRug || (pbr.rugRunnerAlbedo && mat.map === pbr.rugRunnerAlbedo);
    if (isCreamRug || isRunnerRug) {
      const nextMap = isCreamRug
        ? (pbr.rugCreamAlbedo ?? fallbackCreamRug)
        : (pbr.rugRunnerAlbedo ?? fallbackRunnerRug);
      const nextNormal = detailEnabled ? pbr.rugNormal : null;
      const nextBump = detailEnabled ? (pbr.rugNormal ? null : fallbackRugBump) : null;
      const changed = mat.map !== nextMap || mat.normalMap !== nextNormal || mat.bumpMap !== nextBump;
      mat.map = nextMap;
      mat.normalMap = nextNormal;
      mat.bumpMap = nextBump;
      if (nextNormal && mat.normalScale) {
        const s = PBR_SURFACE_SETS.rugs.normalScale;
        mat.normalScale.set(s, s);
      }
      if (changed) mat.needsUpdate = true;
      return changed;
    }
    return false;
  }

  function loadSurfaceAssets(assetLoader, onUpdate = null) {
    if (!assetLoader?.loadTexture) return;
    const queue = (slot, spec, fallback = null) => {
      assetLoader.loadTexture(spec.path, {
        fallback,
        colorSpace: spec.colorSpace,
        wrapS: spec.wrapS,
        wrapT: spec.wrapT,
        repeat: spec.repeat ?? null,
        isSurface: true,
        onLoad: (tex) => {
          pbr[slot] = tex;
          applyLoadedAlbedos();
          setDetailMapsEnabled(detailEnabled);
          onUpdate?.();
        },
      });
    };

    const S = PBR_SURFACE_SETS;
    queue("oakAlbedo", S.oakFloor.maps.albedo, fallbackOak);
    queue("oakNormal", S.oakFloor.maps.normal);
    queue("oakRough", S.oakFloor.maps.rough, oak.roughnessMap);

    queue("kitchenAlbedo", S.kitchenTile.maps.albedo, fallbackKitchenTile);
    queue("kitchenNormal", S.kitchenTile.maps.normal);
    queue("kitchenRough", S.kitchenTile.maps.rough, kitchenTile.roughnessMap);

    queue("bathAlbedo", S.bathTile.maps.albedo, fallbackBathTile);
    queue("bathNormal", S.bathTile.maps.normal);
    queue("bathRough", S.bathTile.maps.rough, bathTile.roughnessMap);

    queue("balconyAlbedo", S.balconyTile.maps.albedo, fallbackBalconyTile);
    queue("balconyNormal", S.balconyTile.maps.normal);
    queue("balconyRough", S.balconyTile.maps.rough, balconyTile.roughnessMap);

    queue("plasterAlbedo", S.plaster.maps.albedo, fallbackPlaster);
    queue("plasterNormal", S.plaster.maps.normal);

    queue("rugCreamAlbedo", S.rugs.maps.creamAlbedo, fallbackCreamRug);
    queue("rugRunnerAlbedo", S.rugs.maps.runnerAlbedo, fallbackRunnerRug);
    queue("rugNormal", S.rugs.maps.normal);

    queue("fabricAlbedo", S.fabric.maps.albedo, fallbackFabric);
    queue("fabricNormal", S.fabric.maps.normal);

    queue("woodAlbedo", S.wood.maps.albedo, fallbackWood);
    queue("woodNormal", S.wood.maps.normal);
    queue("woodRough", S.wood.maps.rough);

    queue("turfAlbedo", S.turf.maps.albedo, fallbackGrass);
    queue("turfNormal", S.turf.maps.normal);

    queue("stoneAlbedo", S.stone.maps.albedo);
    queue("stoneNormal", S.stone.maps.normal);

    queue("plinthAlbedo", S.plinth.maps.albedo);
    queue("plinthNormal", S.plinth.maps.normal);

    queue("snowNormal", S.snow.maps.normal);
    queue("snowRough", S.snow.maps.rough);

    queue("wpBlushAlbedo", S.wpBlush.maps.albedo);
    queue("wpBlushNormal", S.wpBlush.maps.normal);
    queue("wpLavenderAlbedo", S.wpLavender.maps.albedo);
    queue("wpLavenderNormal", S.wpLavender.maps.normal);
    queue("wpGoldAlbedo", S.wpGold.maps.albedo);
    queue("wpGoldNormal", S.wpGold.maps.normal);

    queue("soilAlbedo", S.soil.maps.albedo);
    queue("soilNormal", S.soil.maps.normal);
    queue("pyeongsangWoodAlbedo", S.pyeongsangWood.maps.albedo);
    queue("pyeongsangWoodNormal", S.pyeongsangWood.maps.normal);
    queue("ondolHanjiAlbedo", S.ondolHanji.maps.albedo);
    queue("ondolHanjiNormal", S.ondolHanji.maps.normal);
  }

  function loadSpriteAndDecalAssets(assetLoader, onUpdate = null) {
    if (!assetLoader?.loadTexture) return;

    WALL_ART_ASSETS.forEach((spec, idx) => {
      assetLoader.loadTexture(spec.path, {
        fallback: fallbackPrints[idx],
        colorSpace: spec.colorSpace,
        wrapS: CLAMP,
        wrapT: CLAMP,
        isSurface: false,
        onLoad: (tex) => {
          prints[idx] = tex;
          onUpdate?.();
        },
      });
    });

    assetLoader.loadTexture(PARTICLE_ATLAS_ASSET.path, {
      colorSpace: PARTICLE_ATLAS_ASSET.colorSpace,
      wrapS: CLAMP,
      wrapT: CLAMP,
      isSurface: false,
      onLoad: (atlasTex) => {
        for (const [slot, cell] of Object.entries(PARTICLE_ATLAS_ASSET.cells)) {
          const prev = sprite[slot];
          if (prev) {
            const i = derivedTextures.indexOf(prev);
            if (i >= 0) derivedTextures.splice(i, 1);
            prev.dispose?.();
          }
          const sub = makeAtlasSubTexture(atlasTex, cell, PARTICLE_ATLAS_ASSET);
          sprite[slot] = sub;
          derivedTextures.push(sub);
        }
        onUpdate?.();
      },
    });

    assetLoader.loadTexture(DECAL_ATLAS_ASSET.path, {
      colorSpace: DECAL_ATLAS_ASSET.colorSpace,
      wrapS: CLAMP,
      wrapT: CLAMP,
      isSurface: false,
      onLoad: (atlasTex) => {
        for (const [slot, cell] of Object.entries(DECAL_ATLAS_ASSET.cells)) {
          const prev = sprite[slot];
          if (prev) {
            const i = derivedTextures.indexOf(prev);
            if (i >= 0) derivedTextures.splice(i, 1);
            prev.dispose?.();
          }
          const sub = makeAtlasSubTexture(atlasTex, cell, DECAL_ATLAS_ASSET);
          sprite[slot] = sub;
          derivedTextures.push(sub);
        }
        onUpdate?.();
      },
    });

    assetLoader.loadTexture(EXTRA_PARTICLE_ATLAS_ASSET.path, {
      colorSpace: EXTRA_PARTICLE_ATLAS_ASSET.colorSpace,
      wrapS: CLAMP,
      wrapT: CLAMP,
      isSurface: false,
      onLoad: (atlasTex) => {
        for (const [slot, cell] of Object.entries(EXTRA_PARTICLE_ATLAS_ASSET.cells)) {
          const prev = sprite[slot];
          if (prev) {
            const i = derivedTextures.indexOf(prev);
            if (i >= 0) derivedTextures.splice(i, 1);
            prev.dispose?.();
          }
          const sub = makeAtlasSubTexture(atlasTex, cell, EXTRA_PARTICLE_ATLAS_ASSET);
          sprite[slot] = sub;
          derivedTextures.push(sub);
        }
        onUpdate?.();
      },
    });
  }

  attachWorldVariation(matPlaster, 0.024, 0.036, "plaster");
  attachWorldVariation(matOakFloor, 0.022, 0.042, "oak");
  attachWorldVariation(matLivingFloor, 0.022, 0.042, "oak");
  attachWorldVariation(matHallFloor, 0.022, 0.042, "oak");
  attachWorldVariation(matWoodLight, 0.020, 0.035, "wood");
  attachWorldVariation(matWoodMid, 0.020, 0.035, "wood");

  applyAnisotropy(maxAnisotropy);

  const materials = [
    matOakFloor, matLivingFloor, matHallFloor, matKitchenFloor, matBathFloor,
    matBalconyFloor, matPlaster, matCurtain, matWallCap, matCurb, matSlab, matTurf,
    matPlinth, matPlinthTrim, matSteppingStone, matWoodLight, matWoodMid,
    matMetalDark, matStainless, matSnow, matGlass,
  ];

  return {
    materials, prints,
    get detailMapsEnabled() { return detailEnabled; },
    get texFabric() { return pbr.fabricAlbedo ?? fallbackFabric; },
    get texFabricNormal() { return detailEnabled ? pbr.fabricNormal : null; },
    get texWood() { return pbr.woodAlbedo ?? fallbackWood; },
    get texOak() { return pbr.oakAlbedo ?? fallbackOak; },
    get texGrass() { return pbr.turfAlbedo ?? fallbackGrass; },
    get texGrassNormal() { return detailEnabled ? pbr.turfNormal : null; },
    get texSnowNormal() { return detailEnabled ? pbr.snowNormal : null; },
    get texPlaster() { return pbr.plasterAlbedo ?? fallbackPlaster; },
    get texBathTile() { return pbr.bathAlbedo ?? fallbackBathTile; },
    get texKitchenTile() { return pbr.kitchenAlbedo ?? fallbackKitchenTile; },
    get texBalconyTile() { return pbr.balconyAlbedo ?? fallbackBalconyTile; },
    get texCreamRug() { return pbr.rugCreamAlbedo ?? fallbackCreamRug; },
    get texRunnerRug() { return pbr.rugRunnerAlbedo ?? fallbackRunnerRug; },
    get texRugBump() { return fallbackRugBump; },
    get texRugNormal() { return detailEnabled ? pbr.rugNormal : null; },
    get texBlob() { return sprite.blob ?? fallbackBlob; },
    get texContact() { return sprite.contact ?? fallbackContact; },
    texSunGlow,
    get texParticle() { return sprite.particle ?? fallbackParticle; },
    get texPetal() { return sprite.petal ?? fallbackPetal; },
    get texLeaf() { return sprite.leaf ?? fallbackLeaf; },
    get texLeafAlt() { return sprite.leafAlt ?? fallbackLeaf; },
    get texSnowflake() { return sprite.snowflake ?? fallbackSnowflake; },
    get texFrost() { return sprite.frost ?? null; },
    get texSteam() { return sprite.steam ?? fallbackSteam; },
    get texEmber() { return sprite.ember ?? null; },
    get texComet() { return sprite.comet ?? null; },
    get texMusicNote() { return sprite.music ?? null; },
    get texHeart() { return sprite.heart ?? null; },
    get texSparkle() { return sprite.sparkle ?? null; },
    get texDrop() { return sprite.drop ?? null; },
    get texBlossomPetal() { return sprite.blossomPetal ?? fallbackPetal; },
    get texRoomGlow() { return sprite.roomGlow ?? fallbackRoomGlow; },
    get texEntryShade() { return sprite.entryShade ?? fallbackEntryShade; },
    get texShaft() { return sprite.shaft ?? fallbackShaft; },
    get texFootprints() { return sprite.footprints ?? fallbackFootprints; },
    get texSunbeam() { return sprite.sunbeam ?? fallbackSunbeam; },
    texCornerAO,
    makeCornerAO: makeCornerAOTexture,
    matOakFloor, matLivingFloor, matHallFloor, matKitchenFloor, matBathFloor,
    matBalconyFloor, matPlaster, matCurtain, matWallCap, matCurb, matSlab, matTurf,
    matPlinth, matPlinthTrim, matSteppingStone, matWoodLight, matWoodMid,
    matMetalDark, matStainless, matSnow, matGlass,
    applyAnisotropy,
    setDetailMapsEnabled,
    setVariationStrength,
    attachWorldVariation,
    syncDynamicMaterial,
    loadSurfaceAssets,
    loadSpriteAndDecalAssets,
    dispose() {
      derivedTextures.forEach((t) => t.dispose());
      derivedTextures.length = 0;
      textures.forEach((t) => t.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
