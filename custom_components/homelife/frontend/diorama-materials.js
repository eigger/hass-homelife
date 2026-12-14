import * as THREE from "./vendor/three.module.min.js";

function makeCanvas(width, height, draw) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d"), width, height);
  return canvas;
}

function makeOakTexture(tones) {
  const canvas = makeCanvas(512, 512, (g) => {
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
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2.4, 2.4);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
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

function makePlasterTexture() {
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
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeTileTexture(baseHex, groutHex, cells = 6, repeat = 1.5) {
  const canvas = makeCanvas(256, 256, (g) => {
    g.fillStyle = baseHex;
    g.fillRect(0, 0, 256, 256);
    const step = 256 / cells;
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
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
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
  // Crisp bright core + cool blue outer rim so snowflakes remain clearly visible against sky & snow.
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

export function createMaterialKit() {
  const texOak = makeOakTexture(["#d4a672", "#c8965f", "#dcaf7d", "#c28f59", "#cfa06c"]);
  const texHallOak = makeOakTexture(["#c89763", "#bc8955", "#d1a06c", "#b5814e", "#c4925e"]);
  const texGrass = makeGrassTexture();
  const texPlaster = makePlasterTexture();
  const texBathTile = makeTileTexture("#dbeae7", "#b5cec9", 6, 1.5);
  const texKitchenTile = makeTileTexture("#ede5d6", "#d5cbb9", 5, 1.8);
  const texBalconyTile = makeTileTexture("#6e7b86", "#505c66", 5, 1.5);
  const texCreamRug = makeRugTexture("#ebe4d8", "#dcd3c4", null);
  const texRunnerRug = makeRugTexture("#7a8d89", "#c8bfae", "#e8e0cf");
  const texBlob = makeBlobShadowTexture();
  const texSunGlow = makeSunGlowTexture();
  const texMoon = makeCrescentMoonTexture();
  const texParticle = makeSoftParticleTexture();
  const texSnowflake = makeSnowflakeTexture();
  const texRoomGlow = makeRoomGlowTexture();

  const textures = [
    texOak, texHallOak, texGrass, texPlaster, texBathTile, texKitchenTile,
    texBalconyTile, texCreamRug, texRunnerRug, texBlob, texSunGlow, texMoon,
    texParticle, texSnowflake, texRoomGlow,
  ];

  const matOakFloor = new THREE.MeshStandardMaterial({ map: texOak, roughness: 0.8, metalness: 0.01 });
  const matLivingFloor = new THREE.MeshStandardMaterial({ map: texOak, color: "#fff8ee", roughness: 0.8, metalness: 0.01 });
  const matHallFloor = new THREE.MeshStandardMaterial({ map: texHallOak, roughness: 0.8, metalness: 0.01 });
  const matKitchenFloor = new THREE.MeshStandardMaterial({ map: texKitchenTile, roughness: 0.56, metalness: 0.04 });
  const matBathFloor = new THREE.MeshStandardMaterial({ map: texBathTile, roughness: 0.48, metalness: 0.05 });
  const matBalconyFloor = new THREE.MeshStandardMaterial({ map: texBalconyTile, roughness: 0.35, metalness: 0.08 });
  const matPlaster = new THREE.MeshStandardMaterial({ map: texPlaster, roughness: 0.88, metalness: 0.0 });
  const matWallCap = new THREE.MeshStandardMaterial({ color: "#4d5560", roughness: 0.72 });
  const matCurb = new THREE.MeshStandardMaterial({ color: "#d9dad6", roughness: 0.85 });
  const matSlab = new THREE.MeshStandardMaterial({ color: "#8c939c", roughness: 0.8 });
  const matTurf = new THREE.MeshStandardMaterial({ color: "#7bb553", map: texGrass, roughness: 0.88, metalness: 0.0 });
  const matPlinth = new THREE.MeshStandardMaterial({ color: "#6f4e37", roughness: 0.86 });
  const matPlinthTrim = new THREE.MeshStandardMaterial({ color: "#4a3324", roughness: 0.88 });
  const matSteppingStone = new THREE.MeshStandardMaterial({ color: "#dfd7c9", roughness: 0.72, metalness: 0.04 });
  const matWoodLight = new THREE.MeshStandardMaterial({ color: "#c99a69", roughness: 0.75 });
  const matWoodMid = new THREE.MeshStandardMaterial({ color: "#a5774b", roughness: 0.76 });
  const matMetalDark = new THREE.MeshStandardMaterial({ color: "#2d333b", roughness: 0.45, metalness: 0.45 });
  const matStainless = new THREE.MeshStandardMaterial({ color: "#c3c9ce", roughness: 0.3, metalness: 0.68 });
  const matSnow = new THREE.MeshStandardMaterial({ color: "#f3f8fe", roughness: 0.85 });
  const matGlass = new THREE.MeshPhysicalMaterial({
    color: "#d4e8f7",
    transparent: true,
    opacity: 0.14,
    roughness: 0.1,
    metalness: 0.05,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const materials = [
    matOakFloor, matLivingFloor, matHallFloor, matKitchenFloor, matBathFloor,
    matBalconyFloor, matPlaster, matWallCap, matCurb, matSlab, matTurf,
    matPlinth, matPlinthTrim, matSteppingStone, matWoodLight, matWoodMid,
    matMetalDark, matStainless, matSnow, matGlass,
  ];

  return {
    texOak, texGrass, texPlaster, texBathTile, texKitchenTile, texBalconyTile,
    texCreamRug, texRunnerRug, texBlob, texSunGlow, texMoon, texParticle, texSnowflake,
    texRoomGlow,
    matOakFloor, matLivingFloor, matHallFloor, matKitchenFloor, matBathFloor,
    matBalconyFloor, matPlaster, matWallCap, matCurb, matSlab, matTurf,
    matPlinth, matPlinthTrim, matSteppingStone, matWoodLight, matWoodMid,
    matMetalDark, matStainless, matSnow, matGlass,
    dispose() {
      textures.forEach((t) => t.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
