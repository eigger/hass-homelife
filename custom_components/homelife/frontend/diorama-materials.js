import * as THREE from "./vendor/three.module.min.js";

function makeCanvas(width, height, draw) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d"), width, height);
  return canvas;
}

function makeOakTextures(tones) {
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

  const map = new THREE.CanvasTexture(colorCanvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2.4, 2.4);
  map.colorSpace = THREE.SRGBColorSpace;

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
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 420; i++) {
      const x = (i * 89 + 17) % 256;
      const y = (i * 53 + 31) % 256;
      g.fillStyle = i % 2 === 0 ? "rgba(0, 0, 0, 0.055)" : "rgba(255, 255, 255, 0.07)";
      g.fillRect(x, y, 4, 2);
    }
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(0.32, 0.32);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makePlasterTextures() {
  const canvas = makeCanvas(256, 256, (g) => {
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, "#ede4d7");
    grad.addColorStop(0.18, "#f5eee4");
    grad.addColorStop(0.84, "#f1e8dc");
    grad.addColorStop(1, "#ddd1c2");
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);
    g.fillStyle = "rgba(120, 102, 85, 0.03)";
    for (let i = 0; i < 650; i++) {
      g.fillRect((i * 97) % 256, (i * 53) % 256, 2, 2);
    }
  });
  const bumpCanvas = makeCanvas(256, 256, (g) => {
    g.fillStyle = "#c8c8c8";
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 900; i++) {
      g.fillStyle = i % 2 === 0 ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.08)";
      g.fillRect((i * 97) % 256, (i * 53) % 256, 2, 2);
    }
  });
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  return { map, bumpMap };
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

function makeCrescentMoonTexture() {
  const canvas = makeCanvas(128, 128, (g) => {
    const glow = g.createRadialGradient(64, 64, 12, 64, 64, 60);
    glow.addColorStop(0, "rgba(218, 232, 255, 0.48)");
    glow.addColorStop(1, "rgba(218, 232, 255, 0)");
    g.fillStyle = glow;
    g.fillRect(0, 0, 128, 128);

    const cut = makeCanvas(128, 128, (mg) => {
      mg.fillStyle = "#f5f8ff";
      mg.beginPath();
      mg.arc(64, 64, 24, 0, Math.PI * 2);
      mg.fill();
      mg.globalCompositeOperation = "destination-out";
      mg.beginPath();
      mg.arc(74, 57, 20, 0, Math.PI * 2);
      mg.fill();
    });
    g.drawImage(cut, 0, 0);
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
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
  const canvas = makeCanvas(32, 256, (g) => {
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, topHex);
    grad.addColorStop(1, bottomHex);
    g.fillStyle = grad;
    g.fillRect(0, 0, 32, 256);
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
  const hallOak = makeOakTextures(["#c89763", "#bc8955", "#d1a06c", "#b5814e", "#c4925e"]);
  const texOak = oak.map;
  const texHallOak = hallOak.map;
  const texGrass = makeGrassTexture();
  const plaster = makePlasterTextures();
  const texPlaster = plaster.map;
  const bathTile = makeTileTextures("#dbeae7", "#b5cec9", 6, 1.5, 108);
  const kitchenTile = makeTileTextures("#ede5d6", "#d5cbb9", 5, 1.8, 122);
  const balconyTile = makeTileTextures("#6e7b86", "#505c66", 5, 1.5, 96);
  const texBathTile = bathTile.map;
  const texKitchenTile = kitchenTile.map;
  const texBalconyTile = balconyTile.map;
  const texCreamRug = makeRugTexture("#ebe4d8", "#dcd3c4", null);
  const texRunnerRug = makeRugTexture("#7a8d89", "#c8bfae", "#e8e0cf");
  const texRugBump = makeRugBumpTexture();
  const texBlob = makeBlobShadowTexture();
  const texSunGlow = makeSunGlowTexture();
  const texMoon = makeCrescentMoonTexture();
  const texParticle = makeSoftParticleTexture();
  const texSnowflake = makeSnowflakeTexture();
  const texRoomGlow = makeRoomGlowTexture();
  const texSunbeam = makeSunbeamTexture();
  const texCornerAO = makeCornerAOTexture();

  const surfaceTextures = [
    texOak, oak.bumpMap, oak.roughnessMap,
    texHallOak, hallOak.bumpMap, hallOak.roughnessMap,
    texGrass,
    texBathTile, bathTile.bumpMap, bathTile.roughnessMap,
    texKitchenTile, kitchenTile.bumpMap, kitchenTile.roughnessMap,
    texBalconyTile, balconyTile.bumpMap, balconyTile.roughnessMap,
    texCreamRug, texRunnerRug, texRugBump,
  ];
  const textures = [
    ...surfaceTextures,
    texPlaster, plaster.bumpMap,
    texBlob, texSunGlow, texMoon, texParticle, texSnowflake, texRoomGlow,
    texSunbeam, texCornerAO,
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
    map: texPlaster, bumpMap: plaster.bumpMap, bumpScale: 0.006, roughness: 0.9, metalness: 0.0,
  });
  const matWallCap = new THREE.MeshStandardMaterial({ color: "#4d5560", roughness: 0.78 });
  const matCurb = new THREE.MeshStandardMaterial({ color: "#d9dad6", roughness: 0.88 });
  const matSlab = new THREE.MeshStandardMaterial({ color: "#8c939c", roughness: 0.84 });
  const matTurf = new THREE.MeshStandardMaterial({ color: "#7bb553", map: texGrass, roughness: 0.9, metalness: 0.0 });
  const matPlinth = new THREE.MeshStandardMaterial({ color: "#6f4e37", roughness: 0.86 });
  const matPlinthTrim = new THREE.MeshStandardMaterial({ color: "#4a3324", roughness: 0.88 });
  const matSteppingStone = new THREE.MeshStandardMaterial({ color: "#dfd7c9", roughness: 0.76, metalness: 0.03 });
  const matWoodLight = new THREE.MeshStandardMaterial({ color: "#c99a69", roughness: 0.8 });
  const matWoodMid = new THREE.MeshStandardMaterial({ color: "#a5774b", roughness: 0.82 });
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
    matBalconyFloor, matPlaster, matWallCap, matCurb, matSlab, matTurf,
    matPlinth, matPlinthTrim, matSteppingStone, matWoodLight, matWoodMid,
    matMetalDark, matStainless, matSnow, matGlass,
  ];

  return {
    texOak, texGrass, texPlaster, texBathTile, texKitchenTile, texBalconyTile,
    texCreamRug, texRunnerRug, texRugBump, texBlob, texSunGlow, texMoon, texParticle, texSnowflake,
    texRoomGlow, texSunbeam, texCornerAO,
    matOakFloor, matLivingFloor, matHallFloor, matKitchenFloor, matBathFloor,
    matBalconyFloor, matPlaster, matWallCap, matCurb, matSlab, matTurf,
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
