import { portraitIcon } from "../hud-icons.js";
import {
  DECLINE_REASONS,
  DEFER_CHOICES,
  activeRequests,
  awayModel,
  requestCardModel,
  requestSignature,
  unseenNotices,
} from "../request-card.js";
import { options } from "./catalog.js";
import { PET_KINDS } from "./residents.js";

const NOTICE_MS = 15_000;
// The same choices as ../../snowman.py.
export const SNOWMAN_PARTS = {
  hat: ["beanie", "bucket", "straw"], scarf: ["red", "blue", "green"], nose: ["carrot", "pinecone", "button"],
};
const DEFER_LABEL = { "30m": "requestLater30", "1h": "requestLater1h", tonight: "requestLaterTonight" };
const REASON_LABEL = { not_now: "requestDeclineNotNow", i_like_it: "requestDeclineLike" };

export class ViewRequestMethods {
  requestModel(request) {
    const { copy, world } = this;
    const space = world?.spaces?.find((item) => item.id === request.room_id);
    const member = world?.residents?.find((item) => item.id === request.resident_id);
    const locale = this.language === "ko" ? "ko-KR" : "en-US";
    return requestCardModel(request, copy, {
      residentName: member ? this.residentName(member) : request.resident_name,
      roomName: space ? this.roomName(space) : "",
      formatTemperature: (value) => this.formatRoomTemp(value),
      error: this.requestErrors?.get(request.id) ?? "",
      formatTime: (at) => new Date(at * 1000).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }),
    });
  }

  // The snowman that stands in the yard may be dressed by hand; what is not chosen, its
  // builders choose.
  refreshSnowman() {
    const host = this.find(".snowman-card");
    if (!host) return;
    const { copy, room } = this;
    const snow = room?.apartment?.event_props?.find((item) => item.snow)?.snow;
    host.hidden = !copy || !snow || snow.gone || !this.live || this.editing || this.viewingMode || !this.manageWorks;
    if (host.hidden) return;
    const signature = `${this.language}:${this.pending}:${Object.keys(SNOWMAN_PARTS).map((part) => snow[part])}`;
    if (host.dataset.signature === signature) return;
    host.dataset.signature = signature;
    const title = document.createElement("summary");
    title.textContent = copy.snowmanTitle;
    const hint = document.createElement("p");
    hint.textContent = copy.snowmanHint;
    const fields = Object.entries(SNOWMAN_PARTS).map(([part, values]) => {
      const label = document.createElement("label");
      const select = document.createElement("select");
      select.dataset.snowmanPart = part;
      select.disabled = this.pending;
      for (const value of values) select.add(new Option(copy[`snowman_${value}`], value, false, value === snow[part]));
      select.addEventListener("change", async () => {
        await this.request("decorate_snowman", { [part]: select.value });
        this.refreshSnowman();
      });
      label.append(copy[`snowman${part[0].toUpperCase()}${part.slice(1)}`], select);
      return label;
    });
    host.replaceChildren(title, hint, ...fields);
    this.overlayCache = null;
    this.wake();
  }

  // Active requests with answer buttons, plus a short notice once one has ended well or been declined.
  refreshRequests() {
    this.refreshSnowman();
    const host = this.find(".resident-requests");
    const { copy, room } = this;
    if (!host) return;
    if (!copy || !room || !this.live || this.editing || this.viewingMode) {
      host.hidden = true;
      return;
    }
    const requests = room.requests ?? [];
    const seen = (this.requestNoticesSeen ??= new Set());
    const notices = (this.requestNotices ??= new Map());
    if (!this.requestsPrimed) {
      // What had already ended before this view opened is old news.
      this.requestsPrimed = true;
      for (const request of requests) if (!activeRequests([request]).length) seen.add(request.id);
    }
    const now = Date.now();
    for (const request of unseenNotices(requests, seen)) {
      seen.add(request.id);
      notices.set(request.id, { request, until: now + NOTICE_MS });
    }
    for (const [id, notice] of notices) if (notice.until <= now) notices.delete(id);
    clearTimeout(this.requestNoticeTimer);
    this.requestNoticeTimer = undefined;
    if (notices.size) {
      const nextExpiry = Math.min(...[...notices.values()].map((item) => item.until));
      this.requestNoticeTimer = setTimeout(() => this.refreshRequests(), Math.max(0, nextExpiry - now) + 50);
    }

    const cards = activeRequests(requests).map((request) => this.requestModel(request));
    const noticeCards = [...notices.values()]
      .map(({ request }) => this.requestModel(request))
      .filter((model) => model.reaction);
    host.hidden = !cards.length && !noticeCards.length;
    const signature = `${this.language}:${this.pending}:${requestSignature([...cards, ...noticeCards])}`;
    if (host.dataset.signature === signature) return;
    host.dataset.signature = signature;
    host.replaceChildren(
      ...cards.map((model) => this.requestCardElement(model)),
      ...noticeCards.map((model) => this.requestNoticeElement(model)),
    );
    this.overlayCache = null;
    this.wake();
  }

  requestCardElement(model) {
    const { copy } = this;
    const card = document.createElement("article");
    card.className = "resident-request";
    card.dataset.requestId = model.id;
    card.dataset.state = model.state;
    const head = document.createElement("div");
    head.className = "request-head";
    const portrait = document.createElement("span");
    portrait.className = "request-portrait";
    portrait.setAttribute("aria-hidden", "true");
    if (model.residentKind) portrait.innerHTML = portraitIcon(model.residentKind);
    const who = document.createElement("strong");
    who.textContent = copy.requestFrom.replace("{name}", model.residentName).replace("{room}", model.roomName);
    head.append(portrait, who);
    const text = document.createElement("p");
    text.className = "request-text";
    text.textContent = model.text;
    card.append(head, text);
    if (model.reaction && model.state === "accepted") {
      const reaction = document.createElement("p");
      reaction.className = "request-reaction";
      reaction.textContent = model.reaction;
      card.append(reaction);
    }
    if (model.error) {
      const error = document.createElement("p");
      error.className = "request-error";
      error.setAttribute("role", "alert");
      error.textContent = model.error;
      card.append(error);
    }
    if (model.status) {
      const status = document.createElement("p");
      status.className = "request-status";
      status.setAttribute("role", "status");
      status.textContent = model.status;
      card.append(status);
    }
    if (model.answerable) {
      const actions = document.createElement("div");
      actions.className = "request-actions";
      const button = (label, action, data = {}) => {
        const element = document.createElement("button");
        element.type = "button";
        element.dataset.dioramaAction = action;
        element.dataset.requestId = model.id;
        Object.assign(element.dataset, data);
        element.textContent = label;
        return element;
      };
      const later = document.createElement("details");
      later.className = "request-choices";
      const laterSummary = document.createElement("summary");
      laterSummary.textContent = copy.requestLater;
      later.append(laterSummary, ...DEFER_CHOICES.map((choice) => button(copy[DEFER_LABEL[choice]], "request-defer", { defer: choice })));
      const decline = document.createElement("details");
      decline.className = "request-choices";
      const declineSummary = document.createElement("summary");
      declineSummary.textContent = copy.requestDecline;
      decline.append(
        declineSummary,
        button(copy.requestDecline, "request-decline"),
        ...DECLINE_REASONS.map((reason) => button(copy[REASON_LABEL[reason]], "request-decline", { reason })),
      );
      if (model.canApply) actions.append(button(copy.requestApply, "request-apply"));
      actions.append(button(copy.requestAccept, "request-accept"), later, decline);
      card.append(actions);
    }
    return card;
  }

  requestNoticeElement(model) {
    const notice = document.createElement("div");
    notice.className = "request-notice";
    notice.dataset.requestId = model.id;
    const text = document.createElement("span");
    text.textContent = `${model.residentName} · ${model.reaction}`;
    const close = document.createElement("button");
    close.type = "button";
    close.dataset.dioramaAction = "dismiss-request-notice";
    close.dataset.requestId = model.id;
    close.setAttribute("aria-label", this.copy.requestDismiss);
    close.textContent = "×";
    notice.append(text, close);
    return notice;
  }

  dismissRequestNotice(id) {
    this.requestNotices?.delete(id);
    this.refreshRequests();
  }

  // Answer a request; a failure is shown on its card (not as a room-wide error) and nothing changes.
  async respondRequest(requestId, action, extras = {}) {
    if (!this.live || this.pending || !requestId) return;
    const errors = (this.requestErrors ??= new Map());
    errors.delete(requestId);
    const done = await this.request("respond_request", { request_id: requestId, action, ...extras }, "card");
    if (!done) errors.set(requestId, this.requestError?.() || "failed");
    this.refreshRequests();
  }

  // What ended while the user was away, as short dismissible lines (at most five).
  async loadAwaySummary(expectedWorldId = this.room?.world_id) {
    const worldId = expectedWorldId;
    try {
      const result = await this.awaySummary?.();
      if (this.root?.isConnected === false) return;
      const currentWorldId = this.room?.world_id;
      if (worldId !== undefined && currentWorldId !== undefined && worldId !== currentWorldId) return;
      const fresh = Array.isArray(result?.items) ? result.items : [];
      const known = new Set(fresh.map(({ id }) => id));
      this.awayItems = [...fresh, ...(this.awayItems ?? []).filter(({ id }) => !known.has(id))].slice(0, 5);
    } catch {
      return;
    }
    this.refreshAway();
  }

  dismissAway(id) {
    this.awayItems = (this.awayItems ?? []).filter((item) => item.id !== id);
    this.refreshAway();
  }

  refreshAway() {
    const host = this.find(".resident-away");
    const { copy, world } = this;
    if (!host) return;
    const models = !copy || !world || !this.live || this.editing || this.viewingMode ? []
      : (this.awayItems ?? []).map((item) => {
        const member = world.residents?.find(({ id }) => id === item.resident_id);
        return awayModel(item, copy, { residentName: member ? this.residentName(member) : item.resident_name });
      }).filter(Boolean);
    host.hidden = !models.length;
    const signature = JSON.stringify([this.language, models]);
    if (host.dataset.signature === signature) return;
    host.dataset.signature = signature;
    host.replaceChildren();
    if (!models.length) return;
    const title = document.createElement("strong");
    title.textContent = copy.awayTitle;
    host.append(title);
    for (const model of models) {
      const row = document.createElement("div");
      row.className = "away-item";
      const text = document.createElement("span");
      text.textContent = model.text;
      const close = document.createElement("button");
      close.type = "button";
      close.dataset.dioramaAction = "dismiss-away";
      close.dataset.awayId = model.id;
      close.setAttribute("aria-label", copy.awayDismiss);
      close.textContent = "×";
      row.append(text, close);
      host.append(row);
    }
    this.overlayCache = null;
    this.wake();
  }

  // The "residents may ask about this" switch for the selected object.
  refreshRequestable(info) {
    const row = this.find(".object-requestable");
    if (!row) return;
    const key = info && ["furniture", "opening", "shade", "fixture"].includes(info.targetType)
      ? `${info.targetType === "fixture" ? "light" : info.targetType}:${info.id}` : null;
    const eligible = key ? (this.world?.request_eligible?.[key] ?? []) : [];
    const hidden = !this.editing || !eligible.length;
    row.hidden = hidden;
    this.find(".object-requestable-help").hidden = hidden;
    if (hidden) return;
    const input = row.querySelector("input");
    input.dataset.key = key;
    input.checked = (this.world?.requestable?.[key] ?? []).length > 0;
    input.disabled = this.pending;
  }

  async toggleRequestable(input) {
    if (this.pending || !input.dataset.key) return;
    const key = input.dataset.key;
    const kinds = input.checked ? (this.world?.request_eligible?.[key] ?? []) : [];
    const done = await this.request("set_requestable", { key, kinds });
    if (!done) input.checked = !input.checked;
  }

  // House-level settings in the editor's settings tab.
  refreshRequestSettings() {
    const form = this.find(".request-settings-form");
    if (!form || !this.copy) return;
    const settings = this.room?.request_settings;
    form.hidden = !this.editing || !settings;
    if (form.hidden) return;
    if (
      this.editTab === "settings"
      && this.live
      && !this.pending
      && !this.requestSettingsLoading
      && !this.requestCandidates
      && !this.requestSettingsFailed
    ) {
      const token = (this.requestSettingsToken = (this.requestSettingsToken ?? 0) + 1);
      this.requestSettingsLoading = true;
      void this.request("request_settings").then((data) => {
        if (token !== this.requestSettingsToken || this.root?.isConnected === false) return;
        this.requestSettingsLoading = false;
        if (data) {
          this.requestCandidates = data.presence_candidates ?? [];
          this.outdoorCandidates = data.outdoor_pm25_candidates ?? [];
          this.mowerCandidates = data.lawn_mower_candidates ?? [];
          this.requestSettingsFailed = false;
          form.dataset.signature = "";
          this.refreshRequestSettings();
        } else {
          this.requestSettingsFailed = true;
        }
      });
    }
    const { copy } = this;
    const candidates = this.requestCandidates ?? [];
    const signature = JSON.stringify([this.language, settings, candidates.map((item) => item.entity_id), (this.outdoorCandidates ?? []).map((item) => item.entity_id), (this.mowerCandidates ?? []).map((item) => item.entity_id)]);
    if (form.dataset.signature === signature || form.contains(this.root.getRootNode?.()?.activeElement ?? document.activeElement)) return;
    form.dataset.signature = signature;
    form.elements.quietFrom.value = settings.quiet_hours[0];
    form.elements.quietTo.value = settings.quiet_hours[1];
    form.elements.dailyLimit.value = settings.daily_limit;
    form.elements.welcomeHome.checked = settings.welcome_home === true;
    form.elements.eventProps.checked = settings.event_props !== false;
    form.elements.roomOccupancy.checked = settings.room_occupancy === true;
    form.elements.climateMin.value = settings.climate_min;
    form.elements.climateMax.value = settings.climate_max;
    const entries = candidates.map((item) => [item.entity_id, `${item.name} (${item.entity_id})`]);
    if (settings.presence_entity && !entries.some(([id]) => id === settings.presence_entity)) {
      entries.push([settings.presence_entity, settings.presence_entity]);
    }
    options(form.elements.presenceEntity, [["", copy.requestPresenceNone], ...entries], settings.presence_entity ?? "");
    const outdoor = (this.outdoorCandidates ?? []).map((item) => [item.entity_id, `${item.name} (${item.entity_id})`]);
    if (settings.outdoor_pm25_entity && !outdoor.some(([id]) => id === settings.outdoor_pm25_entity)) {
      outdoor.push([settings.outdoor_pm25_entity, settings.outdoor_pm25_entity]);
    }
    options(form.elements.outdoorPm25Entity, [["", copy.requestPresenceNone], ...outdoor], settings.outdoor_pm25_entity ?? "");
    const mowers = (this.mowerCandidates ?? []).map((item) => [item.entity_id, `${item.name} (${item.entity_id})`]);
    if (settings.lawn_mower_entity && !mowers.some(([id]) => id === settings.lawn_mower_entity)) {
      mowers.push([settings.lawn_mower_entity, settings.lawn_mower_entity]);
    }
    options(form.elements.lawnMowerEntity, [["", copy.requestPresenceNone], ...mowers], settings.lawn_mower_entity ?? "");
  }

  // Which resident stands for which real person, in the settings tab.
  refreshFamilyLinks() {
    const host = this.find(".family-links");
    if (!host) return;
    const { copy, world, room } = this;
    host.hidden = !copy || !this.editing || !world || !this.live;
    if (host.hidden || this.editTab !== "settings") return;
    const members = (world.residents ?? []).filter((member) => !PET_KINDS.includes(member.kind) && member.kind !== "robot");
    // The server drops links with their residents, so a changed household is read again.
    const wanted = JSON.stringify([room.world_id, members.map((member) => member.id)]);
    if (this.familyRequested !== wanted && !this.pending) {
      this.familyRequested = wanted;
      void this.request("family_links").then((data) => {
        if (!data || this.familyRequested !== wanted || this.root?.isConnected === false) return;
        this.familyData = data;
        this.refreshFamilyLinks();
      });
    }
    const data = this.familyData;
    const rows = this.find(".family-link-rows");
    const signature = JSON.stringify([this.language, data, members.map((member) => [member.id, this.residentName(member)])]);
    if (!data || rows.dataset.signature === signature) return;
    rows.dataset.signature = signature;
    rows.replaceChildren(...members.map((member) => {
      const label = document.createElement("label");
      const name = document.createElement("span");
      name.textContent = this.residentName(member);
      const select = document.createElement("select");
      select.dataset.residentId = member.id;
      const linked = data.links[member.id];
      const entries = data.candidates.map((item) => [item.entity_id, `${item.name} (${item.entity_id})`]);
      // A person who was removed stays listed until the administrator unlinks them.
      if (linked && !entries.some(([id]) => id === linked)) entries.push([linked, linked]);
      options(select, [["", copy.familyNone], ...entries], linked ?? "");
      for (const option of select.options) {
        option.disabled = Object.entries(data.links).some(([who, id]) => who !== member.id && id === option.value);
      }
      label.append(name, select);
      return label;
    }));
  }

  async saveFamilyLink(select) {
    if (this.pending || !select.dataset.residentId) return;
    const data = await this.request("set_family_link", {
      resident_id: select.dataset.residentId,
      person_entity: select.value || null,
    });
    // On failure the rows go back to what the server holds.
    if (data) this.familyData = data;
    else this.find(".family-link-rows").dataset.signature = "";
    this.refreshFamilyLinks();
  }

  async saveRequestSettings(event) {
    event.preventDefault();
    if (this.pending) return;
    const { quietFrom, quietTo, dailyLimit, presenceEntity, outdoorPm25Entity, lawnMowerEntity, welcomeHome, roomOccupancy, eventProps, climateMin, climateMax } = event.currentTarget.elements;
    const done = await this.request("set_request_settings", {
      quiet_hours: [quietFrom.value, quietTo.value],
      daily_limit: Number(dailyLimit.value),
      presence_entity: presenceEntity.value || null,
      outdoor_pm25_entity: outdoorPm25Entity.value || null,
      lawn_mower_entity: lawnMowerEntity.value || null,
      welcome_home: welcomeHome.checked,
      event_props: eventProps.checked,
      room_occupancy: roomOccupancy.checked,
      climate_min: Number(climateMin.value),
      climate_max: Number(climateMax.value),
    });
    this.find(".request-settings-status").textContent = done ? this.copy.requestSettingsSaved : "";
  }
}
