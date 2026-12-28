import { witnessedEvent, projectText, adaptationLines, localizedHabit, residentActivityText, residentThought, storyText, underwayKey } from "../resident-thought.js";
import { sleepDream, sleepDreamText } from "../sleep-dream.js";
import { portraitIcon } from "../hud-icons.js";
import { RESIDENT_COLORS, options } from "./catalog.js";

const RESIDENT_KINDS = [
  "person_casual",
  "person_cozy",
  "person_glasses",
  "person_formal",
  "person_active",
  "person_classic",
  "person_relaxed",
  "person_maker",
  "cat",
  "dog",
  "dog_shiba",
  "dog_husky",
  "fox",
  "robot",
  "mori",
];
export const PET_KINDS = ["cat", "dog", "dog_shiba", "dog_husky", "fox"];

// The server checks the same choice again (room_snacks.py).
export const snacksFor = (kind) => PET_KINDS.includes(kind) ? ["pet_treat"]
  : kind === "robot" ? ["battery"] : ["cookie", "fruit", "tea"];

export class ViewResidentMethods {
  attendResident() {
    this.visit?.consume();
    this.renderer?.focusResident?.(this.selectedResidentId, () => this.wake());
    this.wake();
  }

  // The label follows the body, so it also changes when a walk ends between two snapshots.
  refreshTravelling() {
    const key = underwayKey(this.renderer, this.world);
    if (key === (this.underwayKey ?? "|")) return;
    this.underwayKey = key;
    this.refreshLiveResident();
    this.refreshStatusLine?.();
    if (this.editing && this.editTab === "residents") this.refreshResidentsPanel();
    if (this.liveEntityTarget?.type === "resident") this.updateEntityBadge();
  }

  refreshLiveResident() {
    const { copy, world, room } = this;
    // What the labels drawn now were drawn from: a walk over by the next frame redraws them.
    this.underwayKey = underwayKey(this.renderer, world);
    const hud = this.find(".live-residents");
    if (this.renderer?.residentFocus && (
      !this.residentCardOpen || this.editing || !room ||
      !world?.residents?.some((member) => member.id === this.renderer.residentFocus.id && !member.away)
    )) {
      this.renderer.focusResident(null);
      this.wake();
    }
    hud.hidden = this.editing || !world || !room;
    if (hud.hidden || !copy) {
      this.find(".diorama-stage").removeAttribute("data-resident-open");
      return;
    }
    const residents = world.residents ?? [];
    if (!residents.length) this.residentCardOpen = false;
    if (!residents.some((r) => r.id === this.selectedResidentId)) {
      this.selectedResidentId = residents[0]?.id ?? null;
    }
    if (this.renderer) {
      const id = this.residentCardOpen ? this.selectedResidentId : null;
      if (id !== this.renderer.highlightResidentId) {
        this.renderer.highlightResidentId = id;
        this.wake();
      }
    }
    const portraits = this.find(".resident-portraits");
    const members = residents.map((member) => ({ ...member, name: this.residentName(member) }));
    const ids = new Set(members.map((item) => item.id));
    for (const [id, button] of this.portraitButtons) {
      if (!ids.has(id)) { button.remove(); this.portraitButtons.delete(id); }
    }
    for (const item of members) {
      let button = this.portraitButtons.get(item.id);
      if (!button) {
        button = document.createElement("button");
        button.type = "button";
        button.className = "resident-portrait";
        button.dataset.dioramaAction = "select-live-resident";
        button.dataset.residentId = item.id;
        button.setAttribute("aria-controls", "resident-card");
        this.portraitButtons.set(item.id, button);
        portraits.append(button);
      }
      if (button.dataset.kind !== item.kind) {
        button.dataset.kind = item.kind;
        button.innerHTML = portraitIcon(item.kind);
        const initial = document.createElement("span");
        initial.className = "portrait-initial";
        initial.setAttribute("aria-hidden", "true");
        button.append(initial);
      }
      button.querySelector(".portrait-initial").textContent = Array.from(item.name || "?")[0].toLocaleUpperCase();
      button.style.setProperty("--resident-color", item.color || "#6c92b8");
      button.setAttribute("aria-label", `${item.name} · ${copy[`char_${item.kind}`] ?? item.kind}`);
      button.title = item.name;
      button.setAttribute("aria-pressed", String(item.id === this.selectedResidentId));
      button.setAttribute("aria-expanded", String(item.id === this.selectedResidentId && this.residentCardOpen));
    }
    const member = residents.find((r) => r.id === this.selectedResidentId);
    const cardOpen = this.residentCardOpen && Boolean(member);
    this.find(".live-resident-card").hidden = !cardOpen;
    this.find(".diorama-stage").toggleAttribute("data-resident-open", cardOpen);
    const roomId = member ? member.current_room_id : room.id;
    const space = world.spaces.find((s) => s.id === roomId);
    const underway = underwayKey(this.renderer, world).split(/[|,]/).includes(member?.id);
    const action = member ? residentActivityText(copy, member, { renderer: this.renderer, world, roomName: (s) => this.roomName(s) }) ?? member.activity : "";
    const activity = !underway && member?.social_peer_id && member.activity !== "social"
      ? [action, copy.act_social].join(" · ") : action;
    const temperature = room.environment?.room_temperatures?.[roomId];
    const player = member?.player;
    const toldStory = storyText(copy, member?.daily_story);
    const away = Boolean(member?.away);
    // Somebody linked to a real person is just out: no library, no book.
    const real = member?.activity === "family_away";
    const snack = member?.snack, waiting = Boolean(member?.treats?.waiting);
    const dialog = away ? (real ? copy.familyDialog : copy.outingDialog)
      : player?.reaction ? (copy[`dialog_${player.reaction}`] ?? "")
      : snack ? copy[snack.full ? "snackFull" : snack.liked ? "snackLiked" : "snackThanks"]
      : waiting ? copy.snackWaiting
      : member?.daily_talk ? (toldStory ?? copy[`thought_recall_${member.memory_recall}`] ?? copy[`dailyTalk_${member.daily_talk}`])
      : player && !player.can_interact ? copy.interactionWait : copy.interactionPrompt;
    this.setText(".player-dialog", dialog);
    const thoughtKey = residentThought(member);
    const thoughtStory = thoughtKey?.startsWith("story_") ? member.daily_story : null;
    const thoughtText = thoughtStory ? toldStory : null;
    const fallbackKey = thoughtStory && !thoughtText ? residentThought({ ...member, daily_story: null }) : thoughtKey;
    const thought = this.find(".live-resident-thought");
    const event = cardOpen && witnessedEvent(member, room);
    const sighting = event ? copy[`${event.live ? "seeing" : "saw"}_${event.kind}`] : null;
    const now = (this.renderer?.expressionClock ?? NaN) + performance.now() / 1000;
    const dreamLine = sleepDreamText(copy, sleepDream(member, now));
    const thoughtLine = sighting ?? dreamLine ?? thoughtText ?? copy[`thought_${fallbackKey}`];
    thought.hidden = !thoughtLine || thoughtLine === dialog || (!sighting && !dreamLine && fallbackKey === "resting");
    this.setText(".live-resident-thought", thought.hidden ? "" : thoughtLine);
    for (const button of this.root.querySelectorAll('[data-diorama-action="interact-resident"]')) {
      button.hidden = button.dataset.interaction === "pet" && !PET_KINDS.includes(member?.kind);
      button.disabled = this.pending || !this.live || away || !player?.can_interact;
    }
    const snacks = this.find(".resident-snacks");
    const offering = cardOpen && !away && this.snackResident === this.selectedResidentId;
    snacks.hidden = !offering;
    this.find('[data-diorama-action="toggle-snacks"]').setAttribute("aria-expanded", String(offering));
    this.find('[data-diorama-action="toggle-snacks"]').disabled = away || !this.live;
    const choices = member ? snacksFor(member.kind) : [];
    for (const button of snacks.querySelectorAll('[data-diorama-action="give-snack"]')) {
      button.hidden = !choices.includes(button.dataset.snack);
      button.disabled = this.pending || !this.live || Boolean(snack) || waiting;
    }
    const note = this.find(".resident-snack-note");
    const favorite = member?.treats?.favorite;
    note.hidden = !favorite;
    this.setText(".resident-snack-note", favorite ? `${copy.snackFavorite}: ${copy[`snack_${favorite}`]}` : "");
    this.setText(".live-resident-name", member ? this.residentName(member) : "");
    this.setText(".live-resident-kind", copy[`char_${member?.kind}`] ?? member?.kind ?? "");
    const where = away ? (real ? copy.familyPlace : copy.outingPlace) : space ? this.roomName(space) : copy.liveResidentUnknown;
    this.setText(".live-resident-room", `${copy.liveResidentRoom}: ${where}`);
    this.setText(".live-resident-activity", `${copy.liveResidentActivity}: ${activity || copy.liveResidentUnknown}`);
    this.setText(".live-resident-project", projectText(copy, member?.project, member?.dish, member?.id, member?.lesson));
    this.find(".live-resident-activity").title = copy.residentActivityLabel;
    this.setText(".live-resident-temperature", !away && Number.isFinite(temperature) ? `${copy.liveResidentTemperature}: ${this.formatRoomTemp(temperature)}` : "");
    const needs = this.find(".live-resident-needs");
    needs.hidden = !["energy", "hunger", "fun"].every((key) => Number.isFinite(member?.needs?.[key]));
    for (const key of ["energy", "hunger", "fun"]) {
      const value = Number.isFinite(member?.needs?.[key]) ? Math.max(0, Math.min(100, member.needs[key])) : 0;
      needs.querySelector(`.need-${key}`).value = value;
      needs.querySelector(`.need-${key}-value`).textContent = `${value}%`;
    }
    this.setText(".live-resident-personality", member ? `${copy.personality}: ${copy[`personality_${member.personality}`] ?? copy.liveResidentUnknown}` : "");
    const habit = member && Object.entries(member.habits ?? {}).filter(([key, count]) => key !== "rest" && count >= 4).sort((a, b) => b[1] - a[1])[0];
    this.setText(".live-resident-habit", habit ? `${copy.habit}: ${localizedHabit(copy, habit[0])}` : "");
    const affinity = member && Object.entries(member.affinity ?? {}).filter(([id]) => residents.some((r) => r.id === id)).sort((a, b) => b[1] - a[1])[0];
    const friend = affinity && residents.find((r) => r.id === affinity[0]);
    this.setText(".live-resident-affinity", friend ? `${copy.sharedTime}: ${this.residentName(friend)} · ${Math.floor(affinity[1] / 60)} ${copy.minutes}` : "");
    const [learned = "", asks = ""] = member ? adaptationLines(member.adaptation, copy) : [];
    this.setText(".live-resident-adaptation", learned);
    this.setText(".live-resident-adaptation-asks", asks);
    this.find('[data-diorama-action="focus-resident"]').disabled = away || !space || !this.renderer;
    this.refreshHomeConditions();
    this.refreshHomeNotices();
    this.refreshRequests();
    this.refreshAway();
  }

  refreshResidentsPanel() {
    const { copy, world, room } = this;
    if (!copy || !world || !room) return;
    const listEl = this.find(".resident-list");
    const residents = world.residents ?? [];
    const listSig = JSON.stringify([
      this.pending,
      copy.editTabResidents,
      residents.map((r) => [r.id, r.name, r.kind, r.color, r.current_room_id, residentActivityText(copy, r, { renderer: this.renderer, world, roomName: (s) => this.roomName(s) })]),
      world.spaces.map((s) => [s.id, s.name]),
    ]);
    if (listEl && listEl.dataset.sig !== listSig) {
      listEl.dataset.sig = listSig;
      listEl.replaceChildren(
        ...residents.map((member) => {
          const row = document.createElement("div");
          row.className = "resident-item";
          const info = document.createElement("div");
          info.className = "resident-item-info";
          const swatch = document.createElement("span");
          swatch.className = "resident-swatch";
          swatch.style.background = member.color || "#6c92b8";
          const text = document.createElement("div");
          text.className = "resident-item-text";
          const nameEl = document.createElement("strong");
          nameEl.textContent = this.residentName(member);
          const subEl = document.createElement("span");
          const sp = world.spaces.find((s) => s.id === member.current_room_id);
          subEl.textContent = [
            copy[`char_${member.kind}`] ?? member.kind,
            // The activity of a real absence already says where they are.
            member.away ? (member.activity === "family_away" ? null : copy.outingPlace) : sp ? this.roomName(sp) : null,
            residentActivityText(copy, member, { renderer: this.renderer, world, roomName: (s) => this.roomName(s) }) ?? member.activity,
          ].filter(Boolean).join(" · ");
          text.append(nameEl, subEl);
          info.append(swatch, text);

          const actions = document.createElement("div");
          actions.className = "resident-item-actions";
          const editBtn = document.createElement("button");
          editBtn.type = "button";
          editBtn.dataset.dioramaAction = "edit-resident";
          editBtn.dataset.residentId = member.id;
          editBtn.textContent = copy.editMode;
          editBtn.disabled = this.pending;
          const delBtn = document.createElement("button");
          delBtn.type = "button";
          delBtn.className = "danger";
          delBtn.dataset.dioramaAction = "remove-resident";
          delBtn.dataset.residentId = member.id;
          delBtn.textContent = copy.deleteObject;
          delBtn.disabled = this.pending;
          actions.append(editBtn, delBtn);

          row.append(info, actions);
          return row;
        }),
      );
    }

    const addBtn = this.find("[data-diorama-action=new-resident]");
    const form = this.find(".plan-resident-form");
    const formOpen = this.editingResidentId !== null;
    if (addBtn) {
      addBtn.hidden = formOpen;
      addBtn.disabled = this.pending || residents.length >= 8;
    }
    if (form) {
      form.hidden = !formOpen;
      if (formOpen) {
        const kindSel = this.residentDraftKind || form.elements.resKind.value;
        const roomSel = this.residentDraftRoomId || form.elements.resRoom.value;
        options(form.elements.resKind, RESIDENT_KINDS.map((k) => [k, copy[`char_${k}`] ?? k]), kindSel);
        // Nobody lives in the yard.
        options(form.elements.resRoom, world.spaces.filter((s) => s.kind !== "yard").map((s) => [s.id, this.roomName(s)]), roomSel);
        this.residentDraftKind = null;
        this.residentDraftRoomId = null;
        const swatchBox = form.querySelector(".color-swatches");
        const swSig = this.residentColor;
        if (swatchBox.dataset.sig !== swSig || !swatchBox.childElementCount) {
          swatchBox.dataset.sig = swSig;
          swatchBox.replaceChildren(
            ...RESIDENT_COLORS.map((col) => {
              const btn = document.createElement("button");
              btn.type = "button";
              btn.className = "color-swatch-btn";
              btn.dataset.dioramaAction = "pick-color";
              btn.dataset.color = col;
              btn.style.background = col;
              btn.setAttribute("aria-pressed", String(col === this.residentColor));
              btn.setAttribute("aria-label", copy[`color_${col.slice(1)}`] ?? col);
              return btn;
            }),
          );
        }
        const submit = form.querySelector("[type=submit]");
        submit.textContent = copy[this.editingResidentId === "new" ? "saveResident" : "updateResident"];
        submit.disabled = this.pending;
      }
    }
  }

  openResidentForm(member = null) {
    const form = this.find(".plan-resident-form");
    if (!form) return;
    if (member) {
      this.editingResidentId = member.id;
      form.elements.resName.value = member.name;
      this.residentDraftKind = member.kind;
      this.residentDraftRoomId = member.room_id;
      this.residentColor = member.color || RESIDENT_COLORS[0];
    } else {
      this.editingResidentId = "new";
      form.elements.resName.value = "";
      this.residentDraftKind = null;
      this.residentDraftRoomId = this.roomId;
      this.residentColor = RESIDENT_COLORS[(this.world?.residents?.length ?? 0) % RESIDENT_COLORS.length];
    }
    this.refresh();
  }

  async saveResident(event) {
    event.preventDefault();
    if (this.pending || !this.editingResidentId) return;
    const form = event.currentTarget;
    const name = form.elements.resName.value.trim();
    const kind = form.elements.resKind.value;
    const room_id = form.elements.resRoom.value;
    if (!name) return;
    const ok = this.editingResidentId === "new"
      ? await this.request("add_resident", { name, kind, room_id, color: this.residentColor })
      : await this.request("update_resident", { resident_id: this.editingResidentId, name, kind, room_id, color: this.residentColor });
    if (ok) {
      this.editingResidentId = null;
      this.refresh();
    }
  }
}
