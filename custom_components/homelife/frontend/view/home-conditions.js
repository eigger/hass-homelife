import { options } from "./catalog.js";

const RAIN_NOTICE_KEY = "homelife:rain-notice-date";
const FORECAST_REFRESH_MS = 10 * 60 * 1000;
const WINDOW_REPEAT_MS = 30_000;

export function homeNoticeSpeaker(residents, selectedId, roomId) {
  const awake = residents.filter(({ activity }) => !["sleep", "nap"].includes(activity));
  const selected = awake.find(({ id }) => id === selectedId);
  if (selected && (!roomId || selected.current_room_id === roomId || selected.personality === "social")) {
    return selected;
  }
  if (!roomId) return awake.find(({ personality }) => personality === "playful");
  return awake.find(({ current_room_id }) => current_room_id === roomId)
    ?? awake.find(({ personality }) => personality === "social");
}

function windowReadings(rooms) {
  const windows = new Map();
  for (const [roomId, readings] of Object.entries(rooms ?? {})) {
    for (const reading of readings) {
      if (reading.device_class === "window" && !windows.has(reading.entity_id)) {
        windows.set(reading.entity_id, { roomId, ...reading });
      }
    }
  }
  return [...windows.values()];
}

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
      this.refreshHomeNotices();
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
    const current = member ? member.current_room_id : (room.resident?.visit?.room_id ?? room.id);
    const selected = this.homeConditionsRoom ?? current ?? "";
    const scope = this.find(".home-conditions-room");
    options(scope, [["", copy.wholeHome], ...world.spaces.map((space) => [space.id, this.roomName(space)])],
      world.spaces.some(({ id }) => id === selected) ? selected : "");
    const groups = world.spaces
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

  refreshHomeNotices() {
    const { copy, room, world } = this;
    const list = this.find(".resident-home-notices");
    if (!copy || !room || !world || !this.live || this.editing || this.viewingMode) {
      list.hidden = true;
      return;
    }
    const windows = this.homeWindows ??= new Map();
    const readings = windowReadings(room.room_sensors);
    const active = new Set();
    const now = Date.now();
    const residents = world.residents ?? [];
    for (const reading of readings) {
      const key = reading.entity_id;
      active.add(key);
      const previous = windows.get(key);
      if (reading.state === "closed" && previous) {
        previous.open = false;
        previous.dismissed = true;
      } else if (reading.state === "open" && !previous?.open) {
        if (!previous || now - previous.at >= WINDOW_REPEAT_MS) {
          const speaker = homeNoticeSpeaker(residents, this.selectedResidentId, reading.roomId);
          windows.set(key, { open: true, at: now, speaker });
        } else {
          previous.open = true;
        }
      }
    }
    for (const key of windows.keys()) {
      if (!active.has(key)) windows.delete(key);
    }

    const forecast = this.residentForecast;
    if (forecast?.rain && this.rainNotice?.date !== forecast.date) {
      let dismissed = false;
      try { dismissed = localStorage.getItem(RAIN_NOTICE_KEY) === forecast.date; } catch {}
      this.rainNotice = {
        date: forecast.date,
        dismissed,
        speaker: homeNoticeSpeaker(residents, this.selectedResidentId),
      };
      if (!dismissed) {
        try { localStorage.setItem(RAIN_NOTICE_KEY, forecast.date); } catch {}
      }
    }
    const notices = [];
    if (forecast?.rain && this.rainNotice && !this.rainNotice.dismissed) {
      const { speaker } = this.rainNotice;
      const text = copy[`homeRain_${speaker?.personality}`] ?? copy.homeRainTomorrow;
      notices.push({ key: "rain", text, speaker, entityId: forecast.entity_id });
    }
    for (const reading of readings) {
      if (reading.state !== "open") continue;
      const key = reading.entity_id;
      const notice = windows.get(key);
      if (!notice || notice.dismissed) continue;
      const space = world.spaces.find(({ id }) => id === reading.roomId);
      if (!space) continue;
      const { speaker } = notice;
      const template = ["rainy", "pouring", "lightning-rainy", "snowy-rainy"].includes(room.environment?.weather)
        ? copy.homeWindowRain
        : (copy[`homeWindow_${speaker?.personality}`] ?? copy.homeWindowOpen);
      const text = template.replace("{room}", () => this.roomName(space));
      notices.push({ key, text, speaker, entityId: reading.entity_id });
      if (notices.length === 2) break;
    }

    list.hidden = !notices.length;
    const signature = JSON.stringify([this.language, notices.map(({ key, text, speaker, entityId }) => [
      key, text, speaker?.name, entityId,
    ])]);
    if (list.dataset.signature === signature) return;
    list.dataset.signature = signature;
    list.replaceChildren();
    for (const { key, text, speaker, entityId } of notices) {
      const notice = document.createElement("div");
      const message = document.createElement("button");
      message.type = "button";
      message.dataset.dioramaAction = "inspect-home-sensor";
      message.dataset.entityId = entityId;
      message.textContent = `${speaker?.name ?? copy.residentName} · ${text}`;
      const close = document.createElement("button");
      close.type = "button";
      close.dataset.dioramaAction = "dismiss-home-notice";
      close.dataset.noticeKey = key;
      close.setAttribute("aria-label", copy.homeDismissNotice);
      close.textContent = "×";
      notice.append(message, close);
      list.append(notice);
    }
    this.overlayCache = null;
    this.wake();
  }
}
