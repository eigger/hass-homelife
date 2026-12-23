// The dream of a sleeper and the one recall after waking (LIFE-09). The server says
// which symbol and until when; every screen reads the same. It is drawn unlike the
// "?" and "!" of a resident's real thoughts, and records nothing.
import { hudIcon } from "./hud-icons.js";
import { overlayRect, thoughtPosition } from "./render-policy.js";

const SIZE = 44;
const ICONS = {
  star: "spark", gift: "gift", rainbow: "rainbow", paper: "paper", ball: "ball",
  picture: "picture", book: "book", snow: "snow", rain: "drop", heat: "sun",
  music: "note", food: "bowl", heart: "heart",
};
const ASLEEP = ["sleep", "nap", "charge"];

// The dream this member may show at `now` (server seconds), else null.
export function sleepDream(member, now) {
  const dream = member?.sleep_dream;
  if (!dream || !Object.hasOwn(ICONS, dream.symbol) || !(dream.from <= now && now < dream.until)) return null;
  // A dream belongs to the sleeper, a recall to the one who is up again.
  return ASLEEP.includes(member.activity) === (dream.phase === "dream") ? dream : null;
}

export function sleepDreamText(copy, dream, key = `thought_sleep_${dream?.phase}`) {
  const what = dream && copy?.[`sleep_dream_${dream.symbol}`];
  return what && copy[key] ? copy[key].replace("{what}", () => what) : null;
}

function drop(state) {
  clearTimeout(state.timer);
  state.el.remove();
}

export function clearSleepDreams(bubbles) {
  for (const state of bubbles.values()) drop(state);
  bubbles.clear();
}

export function updateSleepDreams(bubbles, renderer, time, stage, reduced, {
  residents = [], copy, obstacles = [], hidden = false,
} = {}) {
  const now = (renderer.expressionClock ?? NaN) + time / 1000;
  const shown = new Set();
  for (const member of hidden || !copy ? [] : residents) {
    const dream = sleepDream(member, now);
    const actor = renderer.residentGroups?.get(member.id);
    if (!dream || !actor || actor.walk || !actor.group.visible) continue;
    const key = `${dream.phase}:${dream.symbol}:${dream.from}`;
    let state = bubbles.get(member.id);
    if (state?.key !== key) {
      if (state) drop(state);
      const el = document.createElement("div");
      el.className = "sleep-dream";
      el.dataset.phase = dream.phase;
      el.dataset.symbol = dream.symbol;
      el.dataset.resident = member.id;
      el.setAttribute("role", "img");
      el.style.cssText = "position:absolute;top:0;left:0;z-index:5;pointer-events:none;box-sizing:border-box;"
        + `width:${SIZE}px;height:${SIZE}px;display:flex;flex-direction:column;align-items:center;justify-content:center;`
        + "border:2px dashed #6d6aa8;border-radius:45% 55% 50% 50%;color:#2e2b52;font:700 10px/11px sans-serif;"
        + `background:${dream.phase === "dream" ? "#e8e6ff" : "#fff7e8"};box-shadow:0 4px 12px #12171377`;
      const art = document.createElement("span");
      art.innerHTML = hudIcon(ICONS[dream.symbol]);
      art.style.cssText = "display:block;width:20px;height:20px";
      art.firstElementChild.style.display = "block";
      const caption = document.createElement("span");
      el.append(art, caption);
      state = { key, el };
      // Reduced motion can stop rendering between updates.
      state.timer = setTimeout(() => el.remove(), Math.max(0, dream.until - now) * 1000);
      bubbles.set(member.id, state);
      stage.append(el);
      if (!reduced) {
        art.animate?.([{ transform: "translateY(1px)" }, { transform: "translateY(-2px)" }],
          { duration: 1400, iterations: Infinity, direction: "alternate", easing: "ease-in-out" });
      }
    }
    const { el } = state;
    const label = sleepDreamText(copy, dream, `sleep_dream_label_${dream.phase}`)?.replace("{name}", () =>
      member.id === "mori" && (!member.name || member.name === "Mori") ? copy.residentName : member.name);
    if (label && el.getAttribute("aria-label") !== label) el.setAttribute("aria-label", label);
    el.lastElementChild.textContent = copy.sleep_dream_caption ?? "";
    const pos = renderer.projectTargetLabel({ type: "resident", id: member.id });
    const placed = pos?.visible && thoughtPosition(pos.x, pos.y, stage.clientWidth, stage.clientHeight, obstacles, SIZE, SIZE);
    el.hidden = !placed;
    shown.add(member.id);
    if (!placed) continue;
    el.style.transform = `translate3d(${placed.x}px, ${placed.y}px, 0) translate(-50%, -100%)`;
    obstacles.push(overlayRect(placed.x, placed.y, SIZE, SIZE));
  }
  for (const [id, state] of bubbles) {
    if (!shown.has(id)) {
      drop(state);
      bubbles.delete(id);
    }
  }
  return shown;
}
