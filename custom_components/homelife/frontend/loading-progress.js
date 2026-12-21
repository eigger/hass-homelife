export function computeLoadingState({
  hasRoom = false,
  firstFrameRendered = false,
  rendererFailed = false,
  contextLost = false,
  hasError = false,
  assetProgress = null,
} = {}) {
  const loaded = Math.max(0, Number(assetProgress?.loaded) || 0);
  const total = Math.max(0, Number(assetProgress?.total) || 0);
  const pending = Math.max(0, Number(assetProgress?.pending) || 0);
  if (hasError || rendererFailed || contextLost) {
    return { showOverlay: false, showAssetPill: false, stage: "error", percent: 0, loaded, total };
  }
  if (!hasRoom) {
    return { showOverlay: true, showAssetPill: false, stage: "connecting", percent: 20, loaded, total };
  }
  if (!firstFrameRendered) {
    return { showOverlay: true, showAssetPill: false, stage: "scene", percent: 60, loaded, total };
  }
  if (pending > 0 && total > 0) {
    const ratio = Math.min(1, loaded / total);
    return {
      showOverlay: false,
      showAssetPill: true,
      stage: "assets",
      percent: Math.round(60 + 40 * ratio),
      loaded,
      total,
    };
  }
  return { showOverlay: false, showAssetPill: false, stage: "ready", percent: 100, loaded, total };
}

export function loadingStageLabel(stage, copy) {
  return stage === "connecting"
    ? (copy?.loadingConnecting ?? "Connecting…")
    : (copy?.loadingScene ?? "Preparing 3D diorama…");
}

// Shared by the panel's startup loader and the in-stage diorama overlay so the
// first load reads as one continuous card. Inlined in the panel shadow root,
// it styles the loader before room.css and diorama.css arrive.
export const loadingOverlayStyles = `
  .panel-loading,
  .diorama-loading {
    position: absolute;
    inset: 0;
    z-index: 6;
    display: grid;
    place-items: center;
    padding: 16px;
    background: radial-gradient(circle at 50% 42%, #242e27d6, #161d18eb);
    backdrop-filter: blur(4px);
    pointer-events: none;
  }
  .panel-loading { z-index: 20; }
  .panel-loading[hidden], .diorama-loading[hidden] { display: none; }
  .loading-card {
    box-sizing: border-box;
    display: grid;
    gap: 8px;
    width: min(290px, 100%);
    padding: 16px 18px;
    border: 1px solid #d8e3ef44;
    border-radius: 14px;
    background: #202923f2;
    color: #f2ebda;
    font: 500 15px/1.5 var(--paper-font-body1_-_font-family, system-ui), sans-serif;
    text-align: center;
    box-shadow: 0 10px 28px #00000055;
  }
  .loading-title { font-size: 15px; }
  .loading-label { font-size: 13px; color: #cbd5c0; }
  .loading-bar {
    width: 100%;
    height: 7px;
    border: 0;
    border-radius: 999px;
    overflow: hidden;
    accent-color: #cde09c;
    background: #38443a;
  }
  .loading-bar::-webkit-progress-bar { background: #38443a; border-radius: 999px; }
  .loading-bar::-webkit-progress-value { background: #cde09c; border-radius: 999px; }
`;
