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
  const canvas = makeCanvas(128, 128, (g) => {
    g.fillStyle = "#fcf2dd";
    g.fillRect(0, 0, 128, 128);
    g.beginPath();
    g.rect(12, 12, 104, 104);
    g.clip();
    g.fillStyle = ["#e9c996", "#efdfbb", "#c6d6cd"][index];
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = ["#e78348", "#f7b669", "#fff5cd"][index];
    g.beginPath();
    g.arc(74 - index * 16, 42 + index * 3, 16, 0, Math.PI * 2);
    g.fill();
    const hills = [
      ["#c29462", "#7c927c", "#305658"],
      ["#c6794b", "#a74f38", "#663d32"],
      ["#96b4ad", "#5d818a", "#2e505b"],
    ];
    hills[index].forEach((color, j) => {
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

function makeCornerAOTexture() {
  const canvas = makeCanvas(128, 128, (g) => {
    g.clearRect(0, 0, 128, 128);
    const drawEdge = (x0, y0, x1, y1) => {
      const grad = g.createLinearGradient(x0, y0, x1, y1);
      grad.addColorStop(0, "rgba(38, 28, 20, 0.42)");
      grad.addColorStop(0.5, "rgba(38, 28, 20, 0.12)");
      grad.addColorStop(1, "rgba(38, 28, 20, 0)");
      g.fillStyle = grad;
      g.fillRect(0, 0, 128, 128);
    };
    drawEdge(0, 0, 0, 18);
    drawEdge(0, 128, 0, 110);
    drawEdge(0, 0, 18, 0);
    drawEdge(128, 0, 110, 0);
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

export function createMaterialKit(maxAnisotropy = 4) {
  const oak = makeOakTextures(["#d4a672", "#c8965f", "#dcaf7d", "#c28f59", "#cfa06c"]);
  const hallOak = makeOakTextures(["#c89763", "#bc8955", "#d1a06c", "#b5814e", "#c4925e"], oak);
  const texOak = oak.map;
  const texHallOak = hallOak.map;
  const texGrass = makeGrassTexture();
  const plaster = makePlasterTextures();
  const texPlaster = plaster.map;
  const prints = [0, 1, 2].map(landscapePrint);
  const bathTile = makeTileTextures("#dbeae7", "#b5cec9", 6, 1.5, 108);
  const kitchenTile = makeTileTextures("#e2dbcf", "#c5b9aa", 5, 1.8, 122);
  const balconyTile = makeTileTextures("#6e7b86", "#505c66", 5, 1.5, 96);
  const texBathTile = bathTile.map;
  const texKitchenTile = kitchenTile.map;
  const texBalconyTile = balconyTile.map;
  const texCreamRug = makeRugTexture("#ebe4d8", "#dcd3c4", null);
  const texRunnerRug = makeRugTexture("#7a8d89", "#c8bfae", "#e8e0cf");
  const texRugBump = makeRugBumpTexture();
  const texBlob = makeBlobShadowTexture();
  const texContact = makeContactTexture();
  const texWood = makeFurnitureTexture(true);
  const texFabric = makeFurnitureTexture(false);
  const texSunGlow = makeSunGlowTexture();
  const texParticle = makeSoftParticleTexture();
  const texPetal = makePetalTexture(false);
  const texLeaf = makePetalTexture(true);
  const texSnowflake = makeSnowflakeTexture();
  const texRoomGlow = makeRoomGlowTexture();
  const texEntryShade = makeEntryShadeTexture();
  const texShaft = makeShaftTexture();
  const texFootprints = makeFootprintTexture();
  const texSunbeam = makeSunbeamTexture();
  const texCornerAO = makeCornerAOTexture();

  const surfaceTextures = [
    texOak, oak.bumpMap, oak.roughnessMap,
    texHallOak, texWood, texFabric,
    texGrass,
    texBathTile, bathTile.bumpMap, bathTile.roughnessMap,
    texKitchenTile, kitchenTile.bumpMap, kitchenTile.roughnessMap,
    texBalconyTile, balconyTile.bumpMap, balconyTile.roughnessMap,
    texCreamRug, texRunnerRug, texRugBump,
  ];
  const textures = [
    ...surfaceTextures,
    texPlaster, plaster.bumpMap, ...prints,
    texBlob, texContact, texSunGlow, texParticle, texPetal, texLeaf, texSnowflake, texRoomGlow,
    texEntryShade, texShaft, texFootprints, texSunbeam, texCornerAO,
  ];

  const matOakFloor = new THREE.MeshStandardMaterial({
    map: texOak, bumpMap: oak.bumpMap, bumpScale: 0.014, roughnessMap: oak.roughnessMap, roughness: 0.88, metalness: 0.01,
  });
  const matLivingFloor = new THREE.MeshStandardMaterial({
    map: texOak, bumpMap: oak.bumpMap, bumpScale: 0.014, roughnessMap: oak.roughnessMap, color: "#fff8ee", roughness: 0.88, metalness: 0.01,
  });
  const matHallFloor = new THREE.MeshStandardMaterial({
    map: texHallOak, bumpMap: hallOak.bumpMap, bumpScale: 0.014, roughnessMap: hallOak.roughnessMap, roughness: 0.88, metalness: 0.01,
  });
  const matKitchenFloor = new THREE.MeshStandardMaterial({
    map: texKitchenTile, bumpMap: kitchenTile.bumpMap, bumpScale: 0.012, roughnessMap: kitchenTile.roughnessMap, roughness: 0.9, metalness: 0.03,
  });
  const matBathFloor = new THREE.MeshStandardMaterial({
    map: texBathTile, bumpMap: bathTile.bumpMap, bumpScale: 0.012, roughnessMap: bathTile.roughnessMap, roughness: 0.88, metalness: 0.04,
  });
  const matBalconyFloor = new THREE.MeshStandardMaterial({
    map: texBalconyTile, bumpMap: balconyTile.bumpMap, bumpScale: 0.012, roughnessMap: balconyTile.roughnessMap, roughness: 0.88, metalness: 0.06,
  });
  const matPlaster = new THREE.MeshStandardMaterial({
    color: "#ffecd6", vertexColors: true, map: texPlaster, bumpMap: plaster.bumpMap, bumpScale: 0.024, roughness: 0.9, metalness: 0.0,
  });
  const matCurtain = new THREE.MeshStandardMaterial({
    color: "#fff2df", map: texFabric, roughness: 0.94, vertexColors: true, side: THREE.DoubleSide,
  });
  const matWallCap = new THREE.MeshStandardMaterial({ color: "#e3d4bf", roughness: 0.86 });
  const matCurb = new THREE.MeshStandardMaterial({ color: "#d9dad6", roughness: 0.88 });
  const matSlab = new THREE.MeshStandardMaterial({ color: "#8c939c", roughness: 0.84 });
  const matTurf = new THREE.MeshStandardMaterial({ color: "#77ad64", map: texGrass, roughness: 0.9, metalness: 0.0 });
  const matPlinth = new THREE.MeshStandardMaterial({ color: "#6f4e37", roughness: 0.86 });
  const matPlinthTrim = new THREE.MeshStandardMaterial({ color: "#4a3324", roughness: 0.88 });
  const matSteppingStone = new THREE.MeshStandardMaterial({ color: "#dfd7c9", roughness: 0.76, metalness: 0.03 });
  const matWoodLight = new THREE.MeshStandardMaterial({ color: "#c99a69", map: texWood, roughness: 0.65 });
  const matWoodMid = new THREE.MeshStandardMaterial({ color: "#a5774b", map: texWood, roughness: 0.72 });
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

  const detailBindings = [
    [matOakFloor, oak.bumpMap, oak.roughnessMap, 0.88, 0.8],
    [matLivingFloor, oak.bumpMap, oak.roughnessMap, 0.88, 0.8],
    [matHallFloor, hallOak.bumpMap, hallOak.roughnessMap, 0.88, 0.8],
    [matKitchenFloor, kitchenTile.bumpMap, kitchenTile.roughnessMap, 0.9, 0.56],
    [matBathFloor, bathTile.bumpMap, bathTile.roughnessMap, 0.88, 0.48],
    [matBalconyFloor, balconyTile.bumpMap, balconyTile.roughnessMap, 0.88, 0.35],
    [matPlaster, plaster.bumpMap, null, 0.9, 0.9],
  ];

  function applyAnisotropy(level) {
    for (const tex of surfaceTextures) {
      tex.anisotropy = level;
      tex.needsUpdate = true;
    }
  }

  function setDetailMapsEnabled(enabled) {
    matPlaster.vertexColors = enabled;
    for (const [mat, bumpMap, roughnessMap, hiRough, loRough] of detailBindings) {
      mat.bumpMap = enabled ? bumpMap : null;
      mat.roughnessMap = enabled ? roughnessMap : null;
      mat.roughness = enabled ? hiRough : loRough;
      mat.needsUpdate = true;
    }
  }

  applyAnisotropy(maxAnisotropy);

  const materials = [
    matOakFloor, matLivingFloor, matHallFloor, matKitchenFloor, matBathFloor,
    matBalconyFloor, matPlaster, matCurtain, matWallCap, matCurb, matSlab, matTurf,
    matPlinth, matPlinthTrim, matSteppingStone, matWoodLight, matWoodMid,
    matMetalDark, matStainless, matSnow, matGlass,
  ];

  return {
    materials, prints, texFabric, texOak, texGrass, texPlaster, texBathTile, texKitchenTile, texBalconyTile,
    texCreamRug, texRunnerRug, texRugBump, texBlob, texContact, texSunGlow, texParticle, texPetal, texLeaf, texSnowflake,
    texRoomGlow, texEntryShade, texShaft, texFootprints, texSunbeam, texCornerAO,
    matOakFloor, matLivingFloor, matHallFloor, matKitchenFloor, matBathFloor,
    matBalconyFloor, matPlaster, matCurtain, matWallCap, matCurb, matSlab, matTurf,
    matPlinth, matPlinthTrim, matSteppingStone, matWoodLight, matWoodMid,
    matMetalDark, matStainless, matSnow, matGlass,
    applyAnisotropy,
    setDetailMapsEnabled,
    dispose() {
      textures.forEach((t) => t.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
