import { noticeModel, noticeSignature, visibleNotices } from "../request-card.js";
import { options } from "./catalog.js";

const FORECAST_REFRESH_MS = 10 * 60 * 1000;

export class ViewHomeConditionMethods {
  syncResidentForecast(hass, source) {
    const key = this.live && this.room && source
      ? `${source}/${this.room.local_date ?? ""}` : null;
    if (key === this.forecastKey) return;
    this.stopResidentForecast();
    this.forecastKey = key;
    if (!key) return;
    const token = this.forecastToken;

    const read = async () => {
      this.forecastLoading = true;
      this.refreshHomeConditions();
      try {
        const forecast = await hass.callWS({ type: "homelife/tomorrow_forecast" });
        if (token !== this.forecastToken) return;
        this.residentForecast = forecast?.entity_id === source ? forecast : null;
      } catch {
        if (token !== this.forecastToken) return;
        this.residentForecast = null;
      }
      this.forecastLoading = false;
      this.refreshHomeConditions();
      this.forecastTimer = setTimeout(read, FORECAST_REFRESH_MS);
    };
    void read();
  }

  stopResidentForecast() {
    clearTimeout(this.forecastTimer);
    this.forecastToken = (this.forecastToken ?? 0) + 1;
    this.forecastKey = null;
    this.forecastLoading = false;
    this.residentForecast = null;
  }

  refreshHomeConditions() {
    const { copy, room, world } = this;
    if (!copy || !world || !room) return;
    const open = this.residentCardOpen && this.homeQuestionResident === this.selectedResidentId;
    const button = this.find('[data-diorama-action="ask-home-conditions"]');
    const response = this.find(".resident-home-conditions");
    button.disabled = !this.live;
    button.setAttribute("aria-expanded", String(open));
    response.hidden = !open;
    if (!open) return;

    const member = world.residents?.find(({ id }) => id === this.selectedResidentId);
    const current = member ? member.current_room_id : room.id;
    const selected = this.homeConditionsRoom ?? current ?? "";
    const scope = this.find(".home-conditions-room");
    options(scope, [["", copy.wholeHome], ...world.spaces.filter((space) => space.kind !== "yard").map((space) => [space.id, this.roomName(space)])],
      world.spaces.some(({ id }) => id === selected) ? selected : "");
    const groups = world.spaces.filter((space) => space.kind !== "yard")
      .filter(({ id }) => !scope.value || scope.value === id)
      .map((space) => [this.roomName(space), room.room_sensors?.[space.id] ?? []]);
    const readings = scope.value && this.live ? (groups[0]?.[1] ?? []) : [];
    const measured = readings.filter(({ device_class, state }) =>
        ["temperature", "humidity"].includes(device_class) && Number.isFinite(Number(state)),
    );
    const temperature = measured.find(({ device_class }) => device_class === "temperature");
    const humidity = measured.find(({ device_class }) => device_class === "humidity");
    const summaryText = temperature && humidity ? copy.homeTemperatureHumidity
      : temperature ? copy.homeTemperature : humidity ? copy.homeHumidity : "";
    this.setText(".home-conditions-summary", summaryText
      .replace("{temperature}", () => this.formatEntityState(temperature))
      .replace("{humidity}", () => this.formatEntityState(humidity)));
    const forecast = this.residentForecast;
    const forecastText = forecast?.rain === true ? copy.homeRainTomorrow
      : forecast?.rain === false ? copy.homeDryTomorrow
        : this.forecastLoading ? copy.homeForecastLoading : copy.homeForecastMissing;
    this.setText(".home-conditions-forecast", forecastText);
    const list = this.find(".home-conditions-readings");
    const signature = JSON.stringify([this.language, this.live, groups.map(([name, sensors]) => [
      name, sensors.map(({ entity_id, name, state, unit }) => [entity_id, name, state, unit]),
    ])]);
    if (list.dataset.signature === signature) return;
    list.dataset.signature = signature;
    list.replaceChildren();
    if (!this.live) {
      list.textContent = copy.unavailable;
      return;
    }
    for (const [name, sensors] of groups) {
      const group = document.createElement("div");
      const heading = document.createElement("strong");
      heading.textContent = name;
      group.append(heading);
      if (!sensors.length) {
        const empty = document.createElement("p");
        empty.textContent = copy.homeSensorsMissing;
        group.append(empty);
      }
      for (const reading of sensors) {
        const sensor = document.createElement("button");
        sensor.type = "button";
        sensor.dataset.dioramaAction = "inspect-home-sensor";
        sensor.dataset.entityId = reading.entity_id;
        sensor.textContent = `${reading.name} · ${this.formatEntityState(reading)}`;
        sensor.title = reading.entity_id;
        group.append(sensor);
      }
      list.append(group);
    }
  }

  // Resident messages (rain tomorrow, an open window) are made and de-duplicated by the backend;
  // every browser shows the same list and a dismissal is for everyone.
  refreshHomeNotices() {
    const { copy, room, world } = this;
    const list = this.find(".resident-home-notices");
    if (!copy || !room || !world || !this.live || this.editing || this.viewingMode) {
      list.hidden = true;
      return;
    }
    const roomName = (id) => {
      const space = world.spaces.find((item) => item.id === id);
      return space ? this.roomName(space) : "";
    };
    const notices = visibleNotices((room.notices ?? [])
      .map((notice) => noticeModel(notice, copy, { residents: world.residents ?? [], roomName }))
      .filter(Boolean));

    list.hidden = !notices.length;
    const signature = `${this.language}:${noticeSignature(notices)}`;
    if (list.dataset.signature === signature) return;
    list.dataset.signature = signature;
    list.replaceChildren();
    for (const { id, kind, text, speaker, entityId } of notices) {
      const safety = kind === "hazard";
      const notice = document.createElement("div");
      const message = document.createElement("button");
      message.type = "button";
      if (entityId) {
        message.dataset.dioramaAction = "inspect-home-sensor";
        message.dataset.entityId = entityId;
      }
      message.textContent = safety ? text : `${speaker ? this.residentName(speaker) : copy.residentName} · ${text}`;
      if (safety) notice.className = "hazard-notice";
      const close = document.createElement("button");
      close.type = "button";
      close.dataset.dioramaAction = "dismiss-home-notice";
      close.dataset.noticeId = id;
      close.setAttribute("aria-label", safety ? copy.homeDismissHazard : copy.homeDismissNotice);
      close.textContent = "×";
      notice.append(message, close);
      list.append(notice);
    }
    this.overlayCache = null;
    this.wake();
  }
}
