import { hudIcon } from "./hud-icons.js";
import { overlayRect, thoughtPosition } from "./render-policy.js";

const icons = new Map();
for (const [icon, activities] of Object.entries({
  spark: "cat_inspect safety_look plant_cheer welcome_home pet_welcome outing_prepare outing_return family_leave family_return",
  snow: "snow_throw snow_dodge",
  drop: "rain_walk pet_breeze enjoy_mist wash wash_dishes shower bathe refill_water empty_tank water_plant check_soil stuffy household_water shared_azalea_water",
  bowl: "pet_gather refill_bowl eat_bowl snack shared_meal shared_ondol_peel shared_ondol_feed shared_ondol_taste household_pick_ice_cream household_ice_cream household_scrape_plate household_check_jars household_cover_jars shared_kimjang_feed shared_kimjang_taste shared_pyeongsang_slice shared_pyeongsang_wait shared_pyeongsang_eat shared_pyeongsang_tidy shared_seollal_eat shared_chuseok_fill shared_chuseok_shape shared_chuseok_show shared_chuseok_laugh shared_chuseok_feed shared_chuseok_taste shared_holiday_clear shared_holiday_wipe shared_stew_wait shared_stew_eat shared_pork_wait shared_pork_eat shared_pork_feed shared_pork_taste shared_floor_clear shared_floor_wipe pet_care_wait_meal pet_care_feed shared_birthday_wait shared_birthday_serve shared_birthday_soup shared_birthday_clear shared_birthday_wipe shared_cake_wait shared_cake_light shared_cake_blow shared_cake_eat shared_cake_clear shared_cake_wipe shared_dol_feed shared_dol_taste shared_dol_eat shared_dol_clear shared_dol_wipe",
  shirt: "await_finish laundry unload_laundry fold_laundry household_collect household_load household_hang household_fold household_store household_choose_outfit household_cut_cloth household_sew household_show_sewing household_lay_shirt household_iron household_show_shirt shared_seollal_bow shared_seollal_receive shared_seollal_give shared_seollal_thank shared_dol_look shared_dol_offer shared_dol_pick shared_dol_cheer shared_dol_raise shared_dol_clap",
  pot: "wait_cooking cooking_done cook peek_fridge shared_kimjang_salt shared_kimjang_season shared_kimjang_rub shared_kimjang_pack shared_kimjang_store shared_kimjang_tidy shared_stew_cook shared_pork_grill",
  cup: "smell_coffee coffee drink shared_tea shared_camp_cocoa household_blend household_juice",
  display: "computer_design computer_coding computer_debug computer_launch computer_trial game_watch watch_game pet_watch_tv watch_cover device_start computer tv shared_console shared_popcorn shared_popcorn_share shared_popcorn_take shared_movie shared_movie_laugh shared_movie_scare shared_movie_clap",
  camera: "household_frame_shot household_take_photo household_check_photo shared_booth_pose shared_booth_heart shared_booth_print shared_booth_look",
  note: "music_practice music_recital music_listening music_nod pet_groove dance_together music shared_cake_sing shared_hammock_hum household_music household_piano household_guitar household_headphones_pick household_headphones household_headphones_groove shared_karaoke_sing shared_karaoke_clap shared_karaoke_duet shared_karaoke_bow",
  moon: "pet_bask nap sleep doze shared_pyeongsang_nap shared_pyeongsang_lull shared_ondol_doze shared_fire_drowse shared_hammock_sway shared_hammock_nap shared_hammock_push",
  journal: "shared_frame_look shared_frame_hold shared_frame_listen shared_frame_return shared_frame_smile read create household_paint household_comic household_comic_laugh look_calendar take_memo check_meter",
})) {
  for (const activity of activities.split(" ")) icons.set(activity, icon);
}

// An unmapped activity uses the default spark.
export function activityIconName(activity) {
  return icons.get(activity);
}

const duration = 1600;

function hide(state) {
  clearTimeout(state.timer);
  state.el?.remove();
  state.el = null;
}

// Keep the last activity after expiry so repeated snapshots cannot restart the icon.
export function clearActivityIcons(activityIcons) {
  for (const state of activityIcons.values()) hide(state);
  activityIcons.clear();
}

export function updateActivityIcons(activityIcons, renderer, time, stage, reduced, {
  obstacles = [], selectedResidentId, hidden = false,
} = {}) {
  const groups = renderer.residentGroups;
  for (const [id, state] of activityIcons) {
    if (!groups?.has(id)) {
      hide(state);
      activityIcons.delete(id);
    }
  }
  if (!groups) return;
  for (const [id, resident] of groups) {
    const activity = resident.walk ? null : resident.activity;
    let state = activityIcons.get(id);
    const changed = !state || state.activity !== activity || state.target !== resident.furnitureId;
    if (!changed && !state.el) continue;
    if (changed) {
      if (state) hide(state);
      state = { activity, target: resident.furnitureId, start: time };
      activityIcons.set(id, state);
    }
    const age = time - state.start;
    if (!activity || activity === "rest" || activity === "social" || activity === "toilet" ||
        age >= duration || id === selectedResidentId || hidden || resident.reaction ||
        renderer.viewerGreeting?.id === id || resident.group.userData.rig?.talking || !resident.group.visible) {
      if (state.el) hide(state);
      continue;
    }
    if (changed) {
      const el = document.createElement("div");
      el.className = "activity-icon";
      el.setAttribute("aria-hidden", "true");
      el.innerHTML = hudIcon(activityIconName(activity) ?? "spark");
      el.style.cssText = "position:absolute;top:0;left:0;z-index:5;pointer-events:none;"
        + "box-sizing:border-box;width:22px;height:22px;padding:2px;border:1px solid #8e7a5d;"
        + "border-radius:50%;background:#fff7e8;color:#352b22;box-shadow:0 4px 12px #12171377";
      el.firstElementChild.style.display = "block";
      stage.append(el);
      state.el = el;
      // Reduced motion can stop rendering entirely between updates.
      state.timer = setTimeout(() => hide(state), duration);
    }
    const el = state.el;
    const pos = renderer.projectTargetLabel({ type: "resident", id });
    const placed = pos?.visible && thoughtPosition(pos.x, pos.y, stage.clientWidth, stage.clientHeight, obstacles);
    el.hidden = !placed;
    if (!placed) continue;
    el.style.opacity = reduced ? "1" : String(Math.min(1, age / 140, (duration - age) / 240));
    el.style.transform = `translate3d(${placed.x}px, ${placed.y}px, 0) translate(-50%, -100%)`;
    obstacles.push(overlayRect(placed.x, placed.y, 22, 22));
  }
}
