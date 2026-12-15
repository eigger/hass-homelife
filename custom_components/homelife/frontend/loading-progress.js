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
