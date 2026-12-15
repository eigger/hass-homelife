import assert from "node:assert/strict";
import { test } from "node:test";
import { ALBUM_LIMIT, readAlbum, savePhoto, deletePhoto } from "../../custom_components/homelife/frontend/memory-album.js";

test("memory album enforces capacity, validates JPEG data URLs, deletes and handles storage errors", () => {
  const data = new Map();
  const storage = { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
  const photo = "data:image/jpeg;base64,YQ==";
  for (let i = 0; i < ALBUM_LIMIT; i++) savePhoto(storage, photo, i);
  assert.equal(readAlbum(storage).length, ALBUM_LIMIT);
  assert.throws(() => savePhoto(storage, photo, 9));
  deletePhoto(storage, 0);
  assert.equal(readAlbum(storage).length, ALBUM_LIMIT - 1);
  assert.throws(() => savePhoto(storage, "data:image/png;base64,YQ==", 10));
  assert.throws(() => savePhoto({ getItem() { throw new Error("blocked"); } }, photo, 10));
});
