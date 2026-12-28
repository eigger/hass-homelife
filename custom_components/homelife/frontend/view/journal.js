import { ALBUM_LIMIT, readAlbum, savePhoto } from "../memory-album.js";
import { journalParticipants, matchesParticipant, todayHighlights } from "../journal-filter.js";
import { frameFeather } from "./auto-camera.js";
import { refreshWorks } from "./works.js";
import { refreshNewsletter } from "./newsletter.js";
import { mealVariant } from "../resident-thought.js";
import { options } from "./catalog.js";

export class ViewJournalMethods {
  openWork(id) {
    if (!this.world?.works?.some(w => w.id === id)) return;
    this.workId = id;
    this.journalTab = "journal";
    this.journalOpen = true;
    this.find(".highlights").open = false;
    this.find(".newsletter").open = false;
    this.find(".works").open = true;
    this.refresh();
    this.journalDrawerEl.scrollTop = 0;
  }

  formatJournalEvent(entry, { fallbackToEvent = true } = {}) {
    if (!entry || !this.copy) return null;
    const meal = entry.event === "resident_ate_homegrown" ? mealVariant(entry.resident_id, entry.cook, entry.grower)
      : entry.event === "resident_ate_dish" && entry.cook === entry.resident_id ? "_ownDish" : "";
    const template = this.copy[`journal_${entry.event}${meal}`];
    if (!template) return fallbackToEvent ? entry.event : null;
    let text = template;
    if (text.includes("{work}")) text = text.replace("{work}", this.copy["project_" + entry.detail] ?? entry.detail);
    if (text.includes("{field}")) text = text.replace("{field}", this.copy["project" + String(entry.detail).replace(/^./, c => c.toUpperCase())] ?? entry.detail);
    if (text.includes("{pick}")) text = text.replace("{pick}", this.copy["dolPick_" + entry.detail] ?? entry.detail);
    if (text.includes("{present}")) text = text.replace("{present}", this.copy["present_" + entry.detail] ?? entry.detail);
    if (text.includes("{ambition}")) text = text.replace("{ambition}", this.copy["ambition_" + entry.detail] ?? entry.detail);
    // Harvests and dishes name who grew and who cooked, as recorded at the time.
    const person = (id, name) => id === "mori" && (!name || name === "Mori") ? this.copy.residentName : name;
    text = text.replace("{dish}", () => this.copy["dish_" + entry.detail] ?? entry.detail)
      .replace("{crop}", () => this.copy["crop_" + (entry.crop ?? entry.detail)] ?? entry.crop ?? entry.detail)
      .replace("{grower}", () => person(entry.grower, entry.grower_name) ?? "")
      .replace("{cook}", () => person(entry.cook, entry.cook_name) ?? "");
    if (entry.event === "habit_memory") text = text.replace("{habit}", this.copy[`habit_${entry.detail}`] ?? entry.detail);
    if (text.includes("{friend}")) {
      const peer = entry.peer_id === "mori" && (!entry.peer_name || entry.peer_name === "Mori")
        ? this.copy.residentName
        : (entry.peer_name || entry.detail);
      text = text.replace("{friend}", peer);
    }
    if (entry.event.startsWith("request_")) text = text.replace("{request}", this.copy[`request_kind_${entry.detail}`] ?? entry.detail);
    return text;
  }

  refreshJournalDrawer() {
    if (!this.journalDrawerEl || !this.copy) return;
    const visible = !this.editing && this.journalOpen && !this.viewingMode;
    this.journalDrawerEl.hidden = !visible;
    if (!visible) return;
    const filter = this.find(".journal-filter-select");
    options(filter, [["all", this.copy.journalAll], ["residents", this.copy.journalResidents], ["memories", this.copy.journalMemories]], this.journalFilter);
    const participants = journalParticipants(this.room?.journal ?? [], this.room?.memories ?? [], this.copy.residentName);
    if (this.journalResident && !participants.some(([id]) => id === this.journalResident)) this.journalResident = "";
    options(this.find(".journal-resident-select"), [["", this.copy.journalAllResidents], ...participants], this.journalResident);
    const source = this.journalFilter === "memories" ? (this.room?.memories ?? []) : (this.room?.journal ?? []);
    const entries = [...source].reverse().filter((entry) => {
      const date = new Date(entry.at * 1000);
      const localDate = Number.isFinite(date.getTime())
        ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}` : "";
      return (!this.journalDate || localDate === this.journalDate)
        && (this.journalFilter !== "residents" || entry.event.startsWith("resident_"))
        && matchesParticipant(entry, this.journalResident);
    });
    const emptyEl = this.find(".journal-empty");
    const listEl = this.find(".journal-list");
    emptyEl.hidden = entries.length > 0;
    emptyEl.textContent = this.journalDate || this.journalResident || this.journalFilter !== "all" ? this.copy.journalNoMatches : this.copy.journalEmpty;
    refreshWorks(this);
    const ids = new Set(this.world?.works?.map(w => w.id));
    this.renderJournalList(listEl, entries, ids);
    const highlights = todayHighlights(this.room, this.homeTimeZone);
    this.find(".highlights-empty").hidden = highlights.length > 0;
    this.renderJournalList(this.find(".highlight-list"), highlights, ids, "highlights");
    refreshNewsletter(this, ids);
    this.refreshAlbum();
    this.refreshSharedPhotos();
    this.refreshJournalTabs();
  }

  highlightFeather(entry) {
    if (entry.event !== "resident_saw_bird") return;
    const now = this.renderer?.eventClock != null
      ? this.renderer.eventClock + performance.now() / 1000 : this.room.event_time;
    return this.room.events?.traces?.find(trace => trace.kind === "feather" &&
      trace.id === entry.detail && trace.expires > now &&
      this.world?.openings?.some(o => o.id === trace.target && o.room_id === trace.room && o.kind === "window"));
  }

  renderJournalList(listEl, entries, ids, mode) {
    const highlights = mode === "highlights";
    // Scenes and newsletters are about days at the home, not where the browser is.
    const timeZone = mode ? this.homeTimeZone : undefined;
    const feathers = highlights ? entries.map(entry => this.highlightFeather(entry)?.id) : [];
    const sig = JSON.stringify([this.copy.journalTitle, entries, [...ids], feathers, this.homeTimeZone]);
    if (listEl.dataset.sig !== sig) {
      listEl.dataset.sig = sig;
      listEl.replaceChildren(...entries.map((entry, index) => {
        const li = document.createElement("li");
        const timeEl = document.createElement("time");
        timeEl.className = "journal-time";
        const dt = new Date(entry.at * 1000);
        if (Number.isFinite(dt.getTime())) {
          timeEl.dateTime = dt.toISOString();
          const locale = this.language === "ko" ? "ko-KR" : "en-US";
          timeEl.textContent = dt.toLocaleString(locale, {
            dateStyle: highlights ? undefined : "medium",
            timeStyle: mode === "newsletter" ? undefined : "short",
            timeZone,
          });
        }
        const textEl = document.createElement("span");
        const who = entry.resident_id === "mori" && (!entry.resident_name || entry.resident_name === "Mori")
          ? this.copy.residentName
          : entry.resident_name;
        const text = this.formatJournalEvent(entry);
        textEl.textContent = entry.event.startsWith("season_") || entry.event === "world_reset" ? text : `${who}${this.language === "ko" ? "" : " "}${text}`;
        if (entry.kind) {
          li.classList.add("memory-card");
          if (entry.count > 1) textEl.textContent += ` · ${this.copy.memoryTimes.replace("{count}", String(entry.count))}`;
        }
        li.append(timeEl, textEl);
        if (ids.has(entry.work_id)) {
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = this.copy.worksOpen;
          button.onclick = () => this.openWork(entry.work_id);
          li.append(button);
        }
        if (feathers[index]) {
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = this.copy.highlightsFeather;
          button.onclick = () => {
            const trace = this.highlightFeather(entry);
            if (!trace) return this.refreshJournalDrawer();
            this.journalOpen = false;
            this.selectRoom(trace.room);
            this.focusRoomView(trace.room);
            frameFeather(this.renderer, trace);
            this.liveEntityTarget = { type: "feather", id: trace.id, roomId: trace.room, openingId: trace.target };
            this.updateEntityBadge();
          };
          li.append(button);
        }
        return li;
      }));
    }
  }

  refreshPhotoShutter() {
    const button = this.find('[data-diorama-action="take-shared-photo"]');
    button.hidden = this.editing || this.viewingMode || !this.manageWorks;
    button.disabled = !this.live || this.pending || !this.renderer || this.contextLost || !this.firstFrameRendered;
    if (button.hidden) this.find(".photo-shutter-status").textContent = "";
  }

  refreshSharedPhotos() {
    const album = this.find(".shared-photo-album");
    album.hidden = !this.manageWorks;
    if (album.hidden) return;
    const list = this.find(".shared-photo-list");
    const photos = this.room?.photos ?? [];
    const sig = JSON.stringify([this.language, this.homeTimeZone, photos]);
    if (list.dataset.sig === sig) return;
    list.dataset.sig = sig;
    list.replaceChildren(...photos.map((photo) => {
      const row = document.createElement("li");
      const open = document.createElement("button");
      open.type = "button";
      open.dataset.dioramaAction = "replay-photo";
      open.dataset.photoReplay = photo.id;
      const stamp = new Date(photo.at * 1000).toLocaleString(this.language === "ko" ? "ko-KR" : "en-US", {
        dateStyle: "medium", timeStyle: "medium", timeZone: this.homeTimeZone,
      });
      open.textContent = `${photo.name || this.copy.sharedPhotoTitle} · ${stamp}`;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.dataset.dioramaAction = "remove-shared-photo";
      remove.dataset.photoId = photo.id;
      remove.textContent = this.copy.deletePhoto;
      remove.setAttribute("aria-label", `${this.copy.deletePhoto} · ${open.textContent}`);
      row.append(open, remove);
      return row;
    }));
  }

  showSharedPhotoAlbum(message) {
    this.journalOpen = true;
    this.journalTab = "journal";
    this.refresh();
    this.find(".shared-photo-album-status").textContent = message;
    this.find("#shared-photo-title").focus();
  }

  async takeSharedPhoto() {
    const button = this.find('[data-diorama-action="take-shared-photo"]');
    if (button.disabled || button.hidden) return;
    const { renderer } = this;
    const roomId = renderer.focusedRoomId ?? this.roomId;
    const angle = Math.atan2(Math.sin(renderer.theta), Math.cos(renderer.theta));
    const status = this.find(".photo-shutter-status");
    clearTimeout(this.photoStatusTimer);
    status.textContent = "";
    const worldId = this.room?.world_id;
    const saved = await this.request("take_photo", { room_id: roomId, angle }, "card");
    if (!this.live || this.room?.world_id !== worldId) return;
    if (!saved && this.requestError() === "photo_album_full") {
      this.showSharedPhotoAlbum(this.copy.photo_album_full);
      return;
    }
    status.textContent = saved ? this.copy.sharedPhotoSaved
      : this.copy[this.requestError()] || this.copy.sharedPhotoFailed;
    this.photoStatusTimer = setTimeout(() => { status.textContent = ""; }, 3800);
  }

  async removeSharedPhoto(id) {
    const photo = this.room?.photos?.find((entry) => entry.id === id);
    if (!photo || !(await this.confirmAction(this.copy.sharedPhotoConfirm, this.copy.deletePhoto))) return;
    const saved = await this.request("delete_photo", { photo_id: id }, "card");
    this.showSharedPhotoAlbum(saved ? "" : this.copy.sharedPhotoFailed);
  }

  refreshAlbum() {
    const container = this.find(".album-photos");
    const captureBtn = this.find('[data-diorama-action="capture-photo"]');
    const photoSig = `${this.albumVersion ?? 0}:${this.language}:${JSON.stringify(this.room?.memories ?? [])}:${this.copy.albumPhoto}:${this.copy.deletePhoto}:${Boolean(this.renderer)}:${this.contextLost}`;
    if (container.dataset.sig === photoSig) {
      return;
    }
    try {
      const photos = readAlbum(localStorage);
      const renderedSig = `${photoSig}:${photos.map((p) => `${p.at}:${p.data.length}`).join(",")}`;
      if (container.dataset.renderedSig !== renderedSig) {
        container.dataset.renderedSig = renderedSig;
        container.replaceChildren(...photos.map((photo, index) => {
          const figure = document.createElement("figure");
          const img = document.createElement("img");
          img.src = photo.data;
          img.alt = this.copy.albumPhoto;
          const caption = document.createElement("figcaption");
          const memory = (this.room?.memories ?? []).find((item) => item.id === photo.memory_id);
          const label = memory ? this.formatJournalEvent(memory, { fallbackToEvent: false }) : null;
          caption.textContent = new Date(photo.at).toLocaleString(this.language === "ko" ? "ko-KR" : "en-US") + (label ? ` · ${label}` : "");
          const remove = document.createElement("button");
          remove.type = "button";
          remove.dataset.dioramaAction = "delete-photo";
          remove.dataset.photoIndex = String(index);
          remove.textContent = this.copy.deletePhoto;
          figure.append(img, caption, remove);
          return figure;
        }));
      }
      container.dataset.sig = photoSig;
      captureBtn.disabled = !this.renderer || this.contextLost || photos.length >= ALBUM_LIMIT;
    } catch {
      container.replaceChildren();
      this.find(".album-status").textContent = this.copy.albumError;
    }
  }

  capturePhoto() {
    try {
      if (!this.renderer || this.contextLost) throw new Error("renderer unavailable");
      this.renderer.render(performance.now(), 0, !this.reducedMotion.matches);
      const canvas = document.createElement("canvas");
      const scale = Math.min(1, 480 / Math.max(this.canvas.width, this.canvas.height));
      canvas.width = Math.max(1, Math.round(this.canvas.width * scale));
      canvas.height = Math.max(1, Math.round(this.canvas.height * scale));
      canvas.getContext("2d").drawImage(this.canvas, 0, 0, canvas.width, canvas.height);
      const now = Date.now();
      const memory = [...(this.room?.memories ?? [])].reverse().find((item) => item.id && now - item.at * 1000 >= 0 && now - item.at * 1000 <= 86400000);
      savePhoto(localStorage, canvas.toDataURL("image/jpeg", 0.72), now, memory?.id);
      this.albumVersion = (this.albumVersion ?? 0) + 1;
      this.find(".album-status").textContent = this.copy.albumSaved;
      this.refreshAlbum();
    } catch {
      this.find(".album-status").textContent = this.copy.albumError;
    }
  }
}
