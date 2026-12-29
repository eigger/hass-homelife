import { lightingEntityType } from "../lighting.js";
import { rankAreaMatches } from "../ha-area.js";
import { vacuumPhase } from "../appliance-state.js";
import { entityStateText } from "../entity-state-text.js";
import { TOGGLEABLE_DOMAINS, options } from "./catalog.js";
import { residentActivityText } from "../resident-thought.js";

const LINK_DOMAINS = [
  "light",
  "switch",
  "sensor",
  "binary_sensor",
  "climate",
  "fan",
  "media_player",
  "cover",
  "lock",
  "humidifier",
  "vacuum",
  "event",
  "calendar",
  "weather",
  "todo",
  "water_heater",
];

// The energy and pet objects take only what they read, and show it without any control.
const SHOWN_ONLY_DOMAINS = {
  pet_feeder: ["sensor", "binary_sensor", "switch"],
  litter_box: ["sensor", "binary_sensor", "switch", "vacuum"],
  energy_meter: ["sensor"],
  solar_panel: ["sensor"],
  ev_charger: ["sensor", "binary_sensor", "switch"],
};

// Only a bathtub or shower booth takes a water heater (HA-14).
const HEATED_KINDS = ["bathtub", "shower_booth"];

const DEFAULT_DOMAIN_BY_KIND = {
  floor_lamp: "light",
  window: "binary_sensor",
  patio_door: "cover",
  entry_door: "lock",
  door: "binary_sensor",
  air_conditioner: "climate",
  wall_air_conditioner: "climate",
  air_purifier: "fan",
  thermometer: "sensor",
  humidifier: "humidifier",
  fan: "fan",
  circulator: "fan",
  heater: "climate",
  thermostat: "climate",
  electric_blanket: "switch",
  charging_station: "sensor",
  robot_vacuum: "vacuum",
  dryer: "sensor",
  dishwasher: "sensor",
  doorbell: "event",
  mailbox: "binary_sensor",
  wall_calendar: "calendar",
  memo_board: "todo",
  energy_meter: "sensor",
  solar_panel: "sensor",
  ev_charger: "sensor",
  pet_feeder: "sensor",
  litter_box: "sensor",
  alarm_clock: "sensor",
  umbrella_stand: "weather",
  battery_box: "sensor",
  tv: "media_player",
  plant: "sensor",
};

function toggleActionLabel(binding, copy) {
  if (!binding) return copy.turnOnCeiling;
  if (binding.domain === "lock") {
    if (binding.code_required) return copy.lockDetails;
    return binding.state === "locked" ? copy.lockUnlock : copy.lockLock;
  }
  if (binding.domain === "cover") {
    return ["open", "opening"].includes(binding.state) ? copy.coverClose : copy.coverOpen;
  }
  const active = ["on", "playing", "paused"].includes(binding.state);
  return copy[active ? "turnOffCeiling" : "turnOnCeiling"];
}

// The controls a linked vacuum supports, each with whether it does anything right now.
export function vacuumControls(binding) {
  if (binding?.domain !== "vacuum" || !binding.actions?.length) return null;
  const phase = vacuumPhase(binding.domain, binding.state);
  const usable = {
    start: phase !== "cleaning",
    pause: ["cleaning", "returning"].includes(phase),
    return: !["docked", "returning"].includes(phase),
  };
  return Object.fromEntries(binding.actions.filter((action) => action in usable).map((action) => [action, usable[action]]));
}

export class ViewObjectMethods {
  openMoreInfo(entityId) {
    if (entityId) this.root.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId }, bubbles: true, composed: true }));
  }

  domainLabel(domain) {
    if (!domain) return "";
    return this.copy[`domain_${domain}`] ?? domain;
  }

  readRoles(binding) {
    if (!binding.read_roles?.length) return "";
    const roles = binding.read_roles.map((role) => this.copy["role_" + role] ?? role);
    return " · " + this.copy.readRoles.replace("{roles}", roles.join(" · "));
  }

  formatEntityState(binding) {
    return entityStateText(this.copy, binding);
  }

  selectedObjectInfo() {
    const { copy, world, room } = this;
    if (!copy || !world || !room) return null;
    const current = this.fixture;
    if (current) {
      const space = world.spaces.find((s) => s.id === current.room_id);
      const domain = current.entity_id?.split(".")[0];
      const customName = world.labels?.[`fixture:${current.id}`];
      const baseLabel = current.name ?? copy.ceilingLight;
      return {
        targetType: "fixture",
        id: current.id,
        iconKind: "ceiling_light",
        customName,
        label: customName || baseLabel,
        meta: [customName ? baseLabel : null, space ? this.roomName(space) : null, copy[current.state]].filter(Boolean).join(" · "),
        domainLabel: domain ? this.domainLabel(domain) : null,
        haText: current.entity_id
          ? `${current.name ?? current.entity_id} (${current.entity_id}) · ${copy[current.state]}`
          : copy.haVirtualLight,
        canRotate: false,
        canRename: true,
        canLink: true,
        hasLink: Boolean(current.entity_id),
        canUnlink: Boolean(current.entity_id),
        controls: current.controls,
        link: current.link,
        canToggle: true,
        toggleLabel: copy[current.state === "on" ? "turnOffCeiling" : "turnOnCeiling"],
        toggleDisabled: current.state === "unavailable",
      };
    }
    if (this.lampSelected && !room.lamp?.hidden) {
      const space = world.spaces.find((s) => s.id === (room.lamp.room_id || room.id));
      const domain = room.lamp.entity_id?.split(".")[0];
      return {
        targetType: "lamp",
        id: "lamp",
        iconKind: "lamp",
        customName: "",
        label: copy.deskLamp,
        meta: [space ? this.roomName(space) : null, room.lamp.entity_id ? copy[room.lamp.state] : null].filter(Boolean).join(" · "),
        domainLabel: domain ? this.domainLabel(domain) : null,
        haText: room.lamp.entity_id
          ? `${room.lamp.name} (${room.lamp.entity_id}) · ${copy[room.lamp.state]}`
          : copy.haUnlinked,
        canRotate: false,
        canRename: false,
        canLink: true,
        hasLink: Boolean(room.lamp.entity_id),
        canUnlink: false,
        controls: room.lamp.controls,
        link: room.lamp.link,
        canToggle: Boolean(room.lamp.entity_id),
        toggleLabel: copy[room.lamp.state === "on" ? "turnOffCeiling" : "turnOnCeiling"],
        toggleDisabled: room.lamp.state === "unavailable",
      };
    }
    const item = this.furniture;
    if (item) {
      const space = world.spaces.find((s) => s.id === item.room_id);
      const binding = world.bindings?.[`furniture:${item.id}`];
      const canToggle = Boolean(binding && !binding.energy && !binding.pet && TOGGLEABLE_DOMAINS.has(binding.domain));
      const customName = world.labels?.[`furniture:${item.id}`];
      const baseLabel = this.furnitureName(item.kind);
      const rot = world.rotations?.[item.id];
      return {
        targetType: "furniture",
        id: item.id,
        kind: item.kind,
        iconKind: item.kind,
        customName,
        label: customName || baseLabel,
        meta: [customName ? baseLabel : null, space ? this.roomName(space) : null, rot ? `${rot}°` : null].filter(Boolean).join(" · "),
        domainLabel: binding ? this.domainLabel(binding.domain) : null,
        haText: binding
          ? `${binding.name} (${binding.entity_id}) · ${this.formatEntityState(binding)}${this.readRoles(binding)}${item.kind === "energy_meter" ? ` · ${copy.energySignRule}` : ""}`
          : copy.haUnlinked,
        canRotate: true,
        canRename: true,
        canLink: true,
        hasLink: Boolean(binding),
        canUnlink: Boolean(binding),
        controls: binding?.controls,
        link: binding?.link,
        soilThreshold: ["plant", "planter_box"].includes(item.kind) ? binding?.soil_threshold ?? null : null,
        vacuumActions: vacuumControls(binding),
        canToggle,
        toggleLabel: toggleActionLabel(binding, copy),
        toggleDisabled: !binding || ["unavailable", "unknown"].includes(binding.state),
      };
    }
    const op = this.opening;
    if (op) {
      const space = world.spaces.find((s) => s.id === op.room_id);
      // A window is looked at as its glass, or as one layer of its curtain or blind.
      const layer = this.selectedShadeLayer();
      const targetType = layer ? "shade" : "opening";
      const targetId = layer ? `${op.id}:${layer}` : op.id;
      const binding = world.bindings?.[`${targetType}:${targetId}`];
      const canToggle = Boolean(binding && TOGGLEABLE_DOMAINS.has(binding.domain));
      const customName = world.labels?.[`opening:${op.id}`];
      const baseLabel = this.openingName(op.kind);
      return {
        targetType,
        id: targetId,
        kind: op.kind,
        iconKind: op.kind,
        customName,
        label: (customName || baseLabel) + (layer ? ` · ${copy[`layer_${layer}`]}` : ""),
        meta: [customName ? baseLabel : null, space ? this.roomName(space) : null, copy[op.side]].filter(Boolean).join(" · "),
        domainLabel: binding ? this.domainLabel(binding.domain) : null,
        haText: binding
          ? `${binding.name} (${binding.entity_id}) · ${this.formatEntityState(binding)}${this.readRoles(binding)}`
          : copy.haUnlinked,
        canRotate: false,
        canRename: !layer,
        canLink: true,
        hasLink: Boolean(binding),
        canUnlink: Boolean(binding),
        controls: binding?.controls,
        link: binding?.link,
        canToggle,
        toggleLabel: toggleActionLabel(binding, copy),
        toggleDisabled: !binding || ["unavailable", "unknown"].includes(binding.state),
      };
    }
    const doorSel = this.doorSelection;
    if (doorSel) {
      const roomNames = (doorSel.rooms ?? [])
        .map((id) => world.spaces.find((s) => s.id === id))
        .filter(Boolean)
        .map((s) => this.roomName(s));
      return {
        targetType: "door",
        id: doorSel.key,
        iconKind: "door",
        customName: "",
        label: this.openingName("door"),
        meta: roomNames.join(" ↔ "),
        domainLabel: null,
        haText: copy.haStructuralDoorNote,
        canRotate: false,
        canRename: false,
        canLink: false,
        hasLink: false,
        canUnlink: false,
        canToggle: false,
        toggleLabel: "",
        toggleDisabled: true,
      };
    }
    return null;
  }

  updateEntityBadge() {
    if (this.renderer) {
      const hit = this.liveEntityTarget;
      const highlight = !this.editing && hit?.key && this.world?.bindings?.[hit.key] ? hit : null;
      if (this.renderer.liveHighlight !== highlight) {
        this.renderer.liveHighlight = highlight;
        this.wake();
      }
    }
    if (!this.entityBadgeEl) return;
    if (this.editing || !this.liveEntityTarget || !this.copy) {
      this.entityBadgeEl.hidden = true;
      return;
    }
    const feather = this.liveEntityTarget.type === "feather";
    this.entityBadgeEl.style.whiteSpace = feather ? "normal" : "";
    if (this.liveEntityTarget.type === "stray") {
      const visit = this.room?.events?.active?.find(({ id }) => id === this.liveEntityTarget.id);
      if (!visit) this.liveEntityTarget = null;
      else this.entityBadgeEl.textContent = this.copy.strayVisit.replace("{count}", String(visit.visit));
      this.entityBadgeEl.hidden = !visit;
      return;
    }
    if (this.liveEntityTarget.type === "nest") {
      const nest = this.room?.events?.nest;
      const leaving = this.room?.events?.active?.some(({ kind }) => kind === "fledge");
      const stage = leaving ? "flying" : nest?.stage;
      if (!stage) this.liveEntityTarget = null;
      else this.entityBadgeEl.textContent = this.copy[`nest_${stage}`];
      this.entityBadgeEl.hidden = !stage;
      return;
    }
    if (feather) {
      const trace = this.room?.events?.traces?.find(({ id }) => id === this.liveEntityTarget.id);
      if (!trace) {
        this.liveEntityTarget = null;
        this.entityBadgeEl.hidden = true;
        return;
      }
      const names = this.world.residents.filter(({ id }) => Object.hasOwn(trace.witnesses, id))
        .map((member) => this.residentName(member));
      const time = new Date(trace.started * 1000).toLocaleTimeString(this.language, { hour: "2-digit", minute: "2-digit" });
      this.entityBadgeEl.textContent = [this.copy.birdVisit, time, names.join(", ") || this.copy.birdUnseen].join(" · ");
      return;
    }
    if (this.liveEntityTarget.type === "resident") {
      const member = this.world?.residents?.find((r) => r.id === this.liveEntityTarget.id);
      if (!member) {
        this.entityBadgeEl.hidden = true;
        return;
      }
      const act = residentActivityText(this.copy, member, { renderer: this.renderer, world: this.world, roomName: (s) => this.roomName(s) }) ?? member.activity;
      const temp = this.room?.environment?.room_temperatures?.[member.current_room_id];
      this.entityBadgeEl.textContent = Number.isFinite(temp)
        ? `${this.residentName(member)} · ${act} (${this.formatRoomTemp(temp)})`
        : `${this.residentName(member)} · ${act}`;
      return;
    }
    const binding = this.world?.bindings?.[this.liveEntityTarget.key];
    if (!binding) {
      this.entityBadgeEl.hidden = true;
      return;
    }
    const customName = this.world?.labels?.[this.liveEntityTarget.key];
    this.entityBadgeEl.textContent = `${customName || binding.name} · ${this.formatEntityState(binding)}`;
  }

  selectedShadeLayer() {
    const op = this.opening;
    if (!op?.shade || this.shadeChoice?.openingId !== op.id) return null;
    return this.shadeChoice.layer in op.shade.layers ? this.shadeChoice.layer : null;
  }

  async saveWindowShade(type) {
    const op = this.opening;
    if (!op) return;
    const shade = type === "plain" ? null : type;
    const kept = { curtain: ["curtain"], blinds: ["blinds"], double: ["sheer", "blackout"] }[shade] ?? [];
    const lost = Object.keys(op.shade?.layers ?? {})
      .filter((layer) => !kept.includes(layer))
      .map((layer) => this.world?.bindings?.[`shade:${op.id}:${layer}`]?.name)
      .filter(Boolean);
    if (lost.length && !(await this.confirmAction(this.copy.confirmShadeUnlink.replace("{names}", lost.join(", ")), this.copy.applyFinish))) return;
    await this.request("set_window_shade", { opening_id: op.id, shade });
  }

  bindingTargetIsCurrent() {
    const target = this.bindingTarget;
    if (!target || !this.world?.spaces.some((room) => room.id === target.roomId)) return false;
    if (target.mode === "connect-existing") return this.roomId === target.roomId;
    if (target.mode === "bind") {
      return Boolean(
        this.roomId === target.roomId
        && this.lightId === target.lightId
        && this.world.lights.some((light) => light.id === target.lightId && light.room_id === target.roomId),
      );
    }
    if (target.mode === "bind-lamp") return Boolean(this.lampSelected && !this.room?.lamp?.hidden);
    if (target.mode === "bind-object") {
      if (target.targetType === "furniture") return Boolean(this.itemId === target.targetId && this.furniture);
      if (target.targetType === "opening") return Boolean(this.openingId === target.targetId && this.opening);
      if (target.targetType === "shade") {
        const layer = this.selectedShadeLayer();
        return Boolean(layer && target.targetId === `${this.openingId}:${layer}`);
      }
    }
    return false;
  }

  async showBindings(mode = "bind") {
    const isObjectMode = mode === "bind-object";
    const isLampMode = mode === "bind-lamp";
    const light = this.fixture;
    const roomId = this.roomId;
    const layer = this.furniture ? null : this.selectedShadeLayer();
    const targetType = this.furniture ? "furniture" : layer ? "shade" : this.opening ? "opening" : null;
    const targetId = targetType === "furniture" ? this.furniture.id
      : layer ? `${this.opening.id}:${layer}` : this.opening?.id ?? null;
    this.bindingTarget = {
      mode,
      roomId,
      lightId: mode === "bind" ? light?.id : null,
      targetType,
      targetId,
    };
    const token = (this.bindingToken = (this.bindingToken ?? 0) + 1);
    this.mode = mode;
    this.loadingBindings = true;
    this.bindingLights = null;
    const status = this.find(".binding-status");
    this.find(".binding-details").textContent = "";
    const domainRow = this.find(".binding-domain-row");
    const domainSelect = this.find(".plan-binding [name=domain]");
    domainRow.hidden = !isObjectMode;
    if (isObjectMode) {
      const existing = this.world?.bindings?.[`${targetType}:${targetId}`];
      options(
        domainSelect,
        [["", this.copy.haAllDomains], ...LINK_DOMAINS.map((d) => [d, this.domainLabel(d)])],
        existing?.domain ?? "",
      );
      domainSelect.disabled = true;
    }
    const select = this.find(".plan-binding [name=entity]");
    this.find(".plan-binding [name=search]").value = "";
    select.disabled = true;
    options(select, [["", this.copy[isObjectMode ? "selectEntity" : "selectLight"]]], "");
    status.textContent = this.copy.loading;
    this.refresh();
    try {
      let entities = isObjectMode ? await this.listEntities() : await this.listLights();
      if (isObjectMode && !(targetType === "furniture" && HEATED_KINDS.includes(this.furniture?.kind))) {
        entities = entities.filter((e) => (e.domain || e.entity_id.split(".")[0]) !== "water_heater");
      }
      const only = isObjectMode && targetType === "furniture" ? SHOWN_ONLY_DOMAINS[this.furniture?.kind] : null;
      if (targetType === "shade") {
        entities = entities.filter((e) => (e.domain || e.entity_id.split(".")[0]) === "cover");
      }
      if (only) {
        entities = entities.filter((e) => only.includes(e.domain || e.entity_id.split(".")[0]));
        options(domainSelect, [["", this.copy.haAllDomains], ...only.map((d) => [d, this.domainLabel(d)])],
          this.world?.bindings?.[`${targetType}:${targetId}`]?.domain ?? "");
      }
      if (this.bindingToken !== token || !this.bindingTargetIsCurrent() || this.mode !== mode) return;
      this.bindingLights = entities;
      if (mode === "bind" && light?.entity_id && !entities.some(({ entity_id }) => entity_id === light.entity_id)) {
        this.bindingLights = [...entities, { entity_id: light.entity_id, name: light.entity_id, state: "unavailable" }];
      }
      if (isObjectMode) {
        const existing = this.world?.bindings?.[`${targetType}:${targetId}`];
        if (existing && !entities.some(({ entity_id }) => entity_id === existing.entity_id)) {
          this.bindingLights = [...entities, existing];
        }
        if (!existing) {
          const objKind = targetType === "furniture" ? this.furniture?.kind : this.opening?.kind;
          const suggested = objKind ? DEFAULT_DOMAIN_BY_KIND[objKind] : "";
          if (suggested && entities.some((e) => (e.domain || e.entity_id.split(".")[0]) === suggested)) {
            domainSelect.value = suggested;
          }
        }
        domainSelect.disabled = false;
      }
      this.loadingBindings = false;
      const preferred = mode === "bind"
        ? (light.entity_id ?? "__virtual__")
        : isLampMode
          ? (this.room?.lamp?.entity_id ?? "")
          : isObjectMode
            ? (this.world?.bindings?.[`${targetType}:${targetId}`]?.entity_id ?? "__virtual__")
            : "";
      this.updateBindingOptions(preferred);
      this.find(".plan-binding [name=search]").focus({ preventScroll: true });
    } catch {
      if (this.bindingToken === token && this.mode === mode && this.roomId === roomId) {
        this.loadingBindings = false;
        status.textContent = this.copy.failed;
      }
    } finally {
      if (this.bindingToken === token && this.mode === mode && this.roomId === roomId) {
        this.loadingBindings = false;
        this.refresh();
      }
    }
  }

  updateBindingOptions(preferred) {
    if (!this.bindingLights) return;
    const isObjectMode = this.mode === "bind-object";
    const domainFilter = isObjectMode ? this.find(".plan-binding [name=domain]").value : "";
    const query = this.find(".plan-binding [name=search]").value.trim().toLocaleLowerCase();
    const filtered = this.bindingLights.filter((item) => {
      const domain = item.domain || item.entity_id.split(".")[0];
      if (isObjectMode && domainFilter && domain !== domainFilter) return false;
      const typeLabel = isObjectMode ? this.domainLabel(domain) : lightingEntityType(item.entity_id, this.copy);
      return [item.name, item.entity_id, item.area, domain, typeLabel].some((value) =>
        value?.toLocaleLowerCase().includes(query),
      );
    });
    const areaId = this.world.spaces.find((room) => room.id === this.roomId)?.area_id;
    const ranked = rankAreaMatches(filtered, areaId);
    const items = [["", this.copy[isObjectMode ? "selectEntity" : "selectLight"]]];
    if (this.mode === "bind") items.push(["__virtual__", this.copy.haVirtualLight]);
    if (isObjectMode) items.push(["__virtual__", this.copy.haUnlinked]);
    for (const item of ranked) {
      const domain = item.domain || item.entity_id.split(".")[0];
      const typeLabel = isObjectMode ? this.domainLabel(domain) : lightingEntityType(item.entity_id, this.copy);
      const stateLabel = isObjectMode
        ? this.formatEntityState({ ...item, domain })
        : (this.copy[item.state] || this.copy.unavailable);
      const assigned = !isObjectMode
        ? this.world.lights
            .filter((fixture) => fixture.entity_id === item.entity_id && (this.mode !== "bind" || fixture.id !== this.lightId))
            .map((fixture) => this.world.spaces.find((room) => room.id === fixture.room_id))
            .filter(Boolean)
            .map((room) => this.roomName(room))
        : [];
      const label = [
        areaId && item.area_id === areaId ? this.copy.areaRecommended : null,
        typeLabel,
        item.name,
        item.entity_id,
        item.area,
        stateLabel,
        assigned.length ? `${this.copy.assignedTo}: ${[...new Set(assigned)].join(", ")}` : null,
      ]
        .filter(Boolean)
        .join(" · ");
      items.push([item.entity_id, label]);
    }
    const select = this.find(".plan-binding [name=entity]");
    options(select, items, preferred);
    select.disabled = this.pending || this.loadingBindings || (this.mode === "connect-existing" && !filtered.length);
    this.updateBindingStatus();
  }

  updateBindingStatus() {
    if (this.loadingBindings || !this.bindingLights) return;
    const isObjectMode = this.mode === "bind-object";
    const select = this.find(".plan-binding [name=entity]");
    const entityId = select.value;
    select.disabled = this.pending || this.loadingBindings || (this.mode === "connect-existing" && select.options.length <= 1);
    this.find(".plan-binding [name=search]").disabled = this.pending || this.loadingBindings;
    this.find(".plan-binding [name=domain]").disabled = this.pending || this.loadingBindings || !isObjectMode;
    const selected = this.bindingLights.find((item) => item.entity_id === entityId);
    const rooms = !isObjectMode && selected
      ? this.world.lights
          .filter((light) => light.entity_id === entityId)
          .map((light) => this.world.spaces.find((room) => room.id === light.room_id))
          .filter(Boolean)
          .map((room) => this.roomName(room))
      : [];
    if (!isObjectMode && selected && this.room.lamp?.entity_id === entityId) {
      const bedroom = this.world.spaces.find((room) => room.id === (this.room.lamp.room_id || this.room.id));
      if (bedroom) rooms.push(`${this.roomName(bedroom)} (${this.copy.lamp})`);
    }
    const selDomain = selected ? (selected.domain || selected.entity_id.split(".")[0]) : "";
    this.find(".binding-details").textContent = selected
      ? [
          isObjectMode ? this.domainLabel(selDomain) : lightingEntityType(selected.entity_id, this.copy),
          selected.name,
          selected.entity_id,
          selected.area,
          isObjectMode ? this.formatEntityState({ ...selected, domain: selDomain }) : (this.copy[selected.state] || this.copy.unavailable),
          rooms.length ? `${this.copy.assignedTo}: ${[...new Set(rooms)].join(", ")}` : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : "";
    const duplicate =
      !isObjectMode
      && this.mode !== "bind-lamp"
      && entityId
      && entityId !== "__virtual__"
      && this.world.lights.some(
        (light) => light.room_id === this.roomId && light.entity_id === entityId && (this.mode !== "bind" || light.id !== this.lightId),
      );
    const hasVirtual = this.mode === "bind" || isObjectMode;
    const noResults = select.options.length <= (hasVirtual ? 2 : 1);
    this.find(".binding-status").textContent = duplicate
      ? this.copy.duplicate_room_light
      : noResults
        ? (this.bindingLights.length
            ? this.copy[isObjectMode ? "noMatchingEntities" : "noMatchingLights"]
            : this.copy[isObjectMode ? "noEntities" : "noLights"])
        : "";
    this.find(".plan-binding button[type=submit]").disabled =
      this.pending || this.loadingBindings || Boolean(duplicate) || !entityId;
  }

  async bindFixture(event) {
    event.preventDefault();
    if (!this.bindingTargetIsCurrent()) {
      this.bindingToken = (this.bindingToken ?? 0) + 1;
      this.loadingBindings = false;
      this.bindingTarget = null;
      this.mode = "";
      this.refresh();
      return;
    }
    if (this.loadingBindings) return;
    const { entity } = event.currentTarget.elements;
    if (entity.disabled || !entity.value || event.currentTarget.querySelector("button[type=submit]").disabled) return;
    const value = entity.value === "__virtual__" ? null : entity.value;
    let result;
    if (this.mode === "connect-existing") {
      if (!value) return;
      result = await this.request("add_fixture", {
        room_id: this.bindingTarget.roomId,
        x: 50,
        y: 50,
        entity_id: value,
      });
      if (result) {
        this.nextLightId = result.light_id;
        this.objectCatalogOpen = false;
        this.itemId = undefined;
        this.openingId = undefined;
        this.doorSelection = null;
        this.lampSelected = false;
      }
    } else if (this.mode === "bind") {
      result = await this.request("bind_fixture", {
        light_id: this.bindingTarget.lightId,
        entity_id: value,
      });
    } else if (this.mode === "bind-lamp") {
      if (!value) return;
      result = await this.request("bind", { entity_id: value });
    } else if (this.mode === "bind-object") {
      result = await this.request("bind_object", {
        target_type: this.bindingTarget.targetType,
        target_id: this.bindingTarget.targetId,
        entity_id: value,
      });
    }
    if (result) {
      this.mode = "";
      this.refresh();
    }
  }

  async unlinkSelectedEntity() {
    if (this.pending) return;
    if (this.fixture && this.fixture.entity_id) {
      await this.request("bind_fixture", { light_id: this.fixture.id, entity_id: null });
    } else if (this.furniture) {
      await this.request("bind_object", { target_type: "furniture", target_id: this.furniture.id, entity_id: null });
    } else if (this.opening) {
      const layer = this.selectedShadeLayer();
      await this.request("bind_object", {
        target_type: layer ? "shade" : "opening",
        target_id: layer ? `${this.opening.id}:${layer}` : this.opening.id,
        entity_id: null,
      });
    }
  }

  async toggleBoundObject(target_type, target_id) {
    const key = target_type + ":" + target_id;
    const binding = this.world?.bindings?.[key];
    if (!binding || this.pending) return;
    const data = { target_type, target_id };
    if (binding.domain === "lock") {
      if (binding.code_required) return this.openMoreInfo(binding.entity_id);
      if (binding.state === "locked") {
        const id = binding.entity_id;
        if (!(await this.confirmAction(this.copy.confirmUnlock.replace("{name}", binding.name || id), this.copy.lockUnlock))) return;
        const current = this.world?.bindings?.[key];
        if (current?.entity_id !== id || current.state !== "locked" || current.code_required) return;
        data.confirmed_unlock = id;
      } else if (binding.state !== "unlocked") return;
    }
    await this.request("toggle_object", data);
  }

  async toggleLinkedEntity() {
    if (this.pending) return;
    if (this.fixture) {
      if (this.fixture.state === "unavailable") return;
      await this.request("set_fixture", {
        light_id: this.fixture.id,
        entity_id: this.fixture.entity_id,
        on: this.fixture.state !== "on",
      });
    } else if (this.lampSelected) {
      await this.toggleLamp();
    } else if (this.furniture) {
      await this.toggleBoundObject("furniture", this.furniture.id);
    } else if (this.opening) {
      const layer = this.selectedShadeLayer();
      await this.toggleBoundObject(layer ? "shade" : "opening", layer ? `${this.opening.id}:${layer}` : this.opening.id);
    }
  }

  async controlVacuum(action) {
    const item = this.furniture;
    const binding = item && this.world?.bindings?.[`furniture:${item.id}`];
    if (this.pending || !vacuumControls(binding)?.[action]) return;
    await this.request("control_vacuum", { item_id: item.id, entity_id: binding.entity_id, control: action });
  }

  async saveSoilThreshold(event) {
    event.preventDefault();
    const item = this.furniture;
    const threshold = Number(event.currentTarget.elements.threshold.value);
    if (this.pending || !item || !Number.isInteger(threshold)) return;
    await this.request("set_soil_threshold", { item_id: item.id, threshold });
  }

  async renameSelectedObject(event) {
    event.preventDefault();
    if (this.pending) return;
    const info = this.selectedObjectInfo();
    if (!info || !info.canRename) return;
    const name = event.currentTarget.elements.objectName.value.trim();
    await this.request("rename_object", {
      target_type: info.targetType,
      target_id: info.id,
      name,
    });
  }
}
