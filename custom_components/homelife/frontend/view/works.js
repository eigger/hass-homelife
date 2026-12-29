import { songTitle, workArt } from "../work-art.js";
import { options } from "./catalog.js";

export function refreshWorks(view) {
  const { world, copy, manageWorks, pending } = view;
  const section = view.find(".works");
  if (!section) return;
  section.hidden = !Array.isArray(world?.works);
  if (section.hidden) return;
  const works = [...world.works].sort((a, b) => b.created_at - a.created_at);
  const desks = world.furniture.filter(item => item.kind === "desk");
  const labels = new Map(desks.map((item, i) => {
    const room = world.spaces.find(s => s.id === item.room_id);
    const label = world.labels?.["furniture:" + item.id] || copy.furniture_desk;
    return [item.id, [room?.name, label, i + 1].filter(Boolean).join(" ")];
  }));
  const work = works.find(w => w.id === view.workId) ?? works[0];
  view.workId = work?.id;
  const gallery = section.querySelector(".work-gallery");
  const sig = JSON.stringify([works, work?.id, [...labels], world.display_slots, world.auto_display,
    manageWorks, pending, view.language]);
  if (gallery.dataset.sig === sig) return;
  gallery.dataset.sig = sig;
  section.querySelector("summary").textContent = copy.worksTitle + " · " + works.length;
  gallery.replaceChildren();
  const note = document.createElement("small");
  note.textContent = copy.worksLimit;
  gallery.append(note);
  if (manageWorks) {
    const label = document.createElement("label");
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.checked = world.auto_display;
    toggle.disabled = pending;
    toggle.onchange = () => view.request("set_auto_display", { enabled: toggle.checked });
    label.append(toggle, copy.worksAuto);
    gallery.append(label);
  }
  if (!work) return;

  const name = w => w.author === "mori" && w.name === "Mori" ? copy.residentName : w.name;
  const person = (id, who) => name({ author: id, name: who });
  const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => values[key]);
  const credits = w => [
    w.coauthor && fill(copy.worksCredits, { writer: name(w), friend: person(w.coauthor, w.coauthor_name) }),
    w.given && fill(copy.worksGiven, { from: person(w.given.from, w.given.from_name), to: person(w.given.to, w.given.to_name) }),
  ].filter(Boolean);
  const workName = w => (w.kind === "mini_game" && ({ bird: copy.gameBird, snow: copy.gameSnow })[w.topic]) || copy["project_" + w.kind];
  const title = w => name(w) + " · " + workName(w) + " 〈"
    + (w.result === "score" ? songTitle(copy, w.seed) : copy["project_" + w.topic]) + "〉";
  const select = document.createElement("select");
  select.setAttribute("aria-label", copy.worksTitle);
  options(select, works.map(w => [w.id, title(w) + " · " + (labels.get(w.display) ?? copy.worksStored) + " #" + w.id.split(":").at(-1)]), work.id);
  select.onchange = () => view.openWork(select.value);
  const metadata = document.createElement("div");
  const created = new Date(work.created_at * 1000).toLocaleString(view.language, { dateStyle: "medium", timeStyle: "short" });
  metadata.textContent = [title(work), ...credits(work), created,
    work.result === "score" && copy["project_" + work.topic], work.topic === "harvest" ? copy.worksHarvest
    : { daily: copy.worksDaily, season: copy.worksSeason, weather: copy.worksWeather }[work.cause] ?? null,
    labels.get(work.display) ?? copy.worksStored, work.first ? copy.worksFirst : null].filter(Boolean).join(" · ");
  gallery.append(select, workArt(work), metadata);
  if (!manageWorks) return;
  const controls = document.createElement("div");
  const action = (label, destination) => {
    const button = document.createElement("button");
    button.type = "button";
    button.disabled = pending;
    button.textContent = label;
    button.onclick = () => view.request("place_work", { work_id: work.id, expected: work.display, desk: destination() });
    controls.append(button);
  };
  if (world.display_slots?.length) {
    const slot = document.createElement("select");
    slot.setAttribute("aria-label", copy.furniture_desk);
    options(slot, world.display_slots.map(id => [id, labels.get(id)]));
    controls.append(slot);
    action(copy.worksDisplay, () => slot.value);
  } else if (!work.display) controls.append(copy.worksFull);
  if (work.display) action(copy.worksStore, () => null);
  gallery.append(controls);
}
