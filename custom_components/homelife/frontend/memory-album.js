// Photos stay on this browser; bounded before reaching localStorage.
export const ALBUM_KEY = "homelife.album.v1";
export const ALBUM_LIMIT = 8;
const PHOTO_LIMIT = 200000;

export function readAlbum(storage) {
  const raw = storage.getItem(ALBUM_KEY);
  if (!raw) return [];
  const photos = JSON.parse(raw);
  if (!Array.isArray(photos)) throw new Error("invalid album");
  return photos.filter((photo) => Number.isFinite(photo.at)
    && typeof photo.data === "string" && photo.data.startsWith("data:image/jpeg;base64,")
    && photo.data.length <= PHOTO_LIMIT).slice(-ALBUM_LIMIT);
}

export function savePhoto(storage, data, at, memoryId = null) {
  if (!data.startsWith("data:image/jpeg;base64,") || data.length > PHOTO_LIMIT) throw new Error("photo too large");
  const photos = readAlbum(storage);
  if (photos.length >= ALBUM_LIMIT) throw new Error("album full");
  photos.push({ at, data, ...(typeof memoryId === "string" && memoryId ? { memory_id: memoryId } : {}) });
  storage.setItem(ALBUM_KEY, JSON.stringify(photos));
  return photos;
}

export function deletePhoto(storage, index) {
  const photos = readAlbum(storage);
  if (!Number.isInteger(index) || index < 0 || index >= photos.length) return photos;
  photos.splice(index, 1);
  storage.setItem(ALBUM_KEY, JSON.stringify(photos));
  return photos;
}
