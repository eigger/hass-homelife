<!-- hass-standards:header:start -->
# HomeLife for Home Assistant

A room simulation that reacts to a real Home Assistant light.

**English** | [한국어](README.ko.md)

<!-- hass-standards:badges:start -->
[![HACS Custom](https://img.shields.io/badge/HACS-Custom-41BDF5?style=flat)](#installation)
[![Home Assistant minimum](https://img.shields.io/badge/HA-%E2%89%A5%202026.9.3-41BDF5?style=flat)](hacs.json)
[![Tests](https://img.shields.io/github/actions/workflow/status/eigger/hass-homelife/tests.yml?branch=main&style=flat&label=Tests)](https://github.com/eigger/hass-homelife/actions/workflows/tests.yml)
[![Validate](https://img.shields.io/github/actions/workflow/status/eigger/hass-homelife/validate.yml?branch=main&style=flat&label=Validate)](https://github.com/eigger/hass-homelife/actions/workflows/validate.yml)
[![License](https://img.shields.io/github/license/eigger/hass-homelife?style=flat)](LICENSE)
[![Downloads](https://img.shields.io/github/downloads/eigger/hass-homelife/latest/total?style=flat&color=41BDF5&label=Downloads)](https://github.com/eigger/hass-homelife/releases)
<!-- hass-standards:badges:end -->
<!-- hass-standards:header:end -->

## Installation

<!-- hass-standards:installation:start -->
[![Open your Home Assistant instance and open a repository inside the Home Assistant Community Store.](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=eigger&repository=hass-homelife&category=integration)
<!-- hass-standards:installation:end -->

1. Copy `custom_components/homelife` into the `custom_components` directory of your Home Assistant configuration. Use Home Assistant 2026.9.3 or later.
2. Restart Home Assistant. Go to **Settings → Devices & services → Add integration** and choose **HomeLife**.
3. As an administrator, open **HomeLife** from the sidebar. The full-width 3D diorama opens directly in **Live** mode. Switch to **Edit** at the top right to select the bedroom and connect a light to the bedside lamp, then return to **Live** (or click the bedside lamp / 3D fixtures directly) to toggle the real light and test turning it off with your physical switch.
4. Turn the light back on. After about 45 seconds the resident starts reading at the desk. Leave the panel, turn the light off at home, then return and click the glowing 3D book (or **Look at the book**).

Manual installation is available from this repository. HACS ZIP installation requires a published release.

## 3D diorama home and layout

Quick start: open HomeLife as an administrator, connect a light if desired, and use Live to explore or Edit to arrange the home. Camera settings contain graphics and sound controls; the journal holds seasonal events and challenges. If graphics are interrupted, the scene resumes when the browser restores its graphics context. For local frontend checks run `npm ci`, `npm test`, `npx playwright install chromium`, and `npm run test:browser`.

Camera settings offer persistent Low, Balanced and High graphics presets. Low reduces resolution and disables shadows and weather particles; Balanced keeps shadows and weather particles; High adds night particles and higher resolution.

The garden changes with the local season and Home Assistant’s configured latitude, including southern hemisphere seasons. The journal records each season once. Open camera settings to opt in to a quiet synthesized breeze; use the same control to mute it. Sound pauses when the scene is hidden and is off when the panel is reopened.

Open the journal to see three gentle challenges: interact with a resident, help a habit develop, and let two residents become friends. Each unlocks a wallpaper for room editing. Earned wallpapers stay available even if a resident is removed or Home Assistant restarts. Existing memories and bonds count when upgrading.

Add a read-only dashboard card by registering the versioned JavaScript module in **Settings → Dashboards → Resources** as a JavaScript module. Update the version in the resource URL after upgrading HomeLife. The card requires an administrator because it uses the same admin-only live subscription as the sidebar.

```yaml
# Resource URL (JavaScript module): /homelife_frontend/2.0.0/lovelace-card.js
type: custom:homelife-card
mini: true             # optional; compact card
quality: low           # optional: low, balanced (default), high
room: home             # optional virtual room ID; omit for whole home
```

The room selector changes the camera view, and the card shows resident activities. Drag to orbit; use the zoom buttons or mouse wheel. It pauses rendering and unsubscribes while hidden or off-screen. It never edits the home or controls devices.

In Edit mode, explicitly link a virtual room to a Home Assistant area and optionally use its name. Entity pickers suggest matches from that area, including entities that inherit their area from a device. In Live mode, hold a linked object to open its Home Assistant details without toggling it; Edit mode also offers a details button.

Open a resident card to greet or play with them; cats and dogs can also be petted. Interactions build a persistent bond, and awake companions gain fun from play or petting. Each resident has a short cooldown, and sleeping or reading residents respond appropriately without changing Mori’s reading routine or controlling devices.

In Edit mode, drag furniture to start placement. Edge snapping can be turned off in the placement controls. Undo and redo cover ordinary furniture additions, moves, rotations and deletions, including saved finishes and links; the special reading chair supports move history only.

In Edit mode, choose wallpaper and flooring for each room, and an accent color and surface finish for furniture. Select **Default** to restore the original appearance; finishes are saved with the home.

Choose a resident portrait to open their card, including needs meters and focus and thought controls. Camera options and frame rate are grouped under the camera button; zoom, sensors and journal stay within reach.

Residents use articulated walking poses, subtle blinking and gaze, and return to their activity poses on arrival. Reduced-motion settings keep the poses still.

Residents’ needs and habits follow their selected activities. Solitary furniture is reserved for one resident at a time, with alternatives when available. Residents can nap or have a snack without furniture, and urgent needs take priority over passive reactions. While Home Assistant is offline, needs use a deterministic routine because past device states are unavailable.

Additional residents walk toward reachable activities through room doors, navigating around furniture. If no route is available, they stay in place. Reduced motion moves them to the reachable destination without walking animation.

Residents update independently as they move or change activity, keeping the home responsive during live updates.

A first-run guide helps connect a light and find Edit mode. The camera bar offers 15, 30 or 60 frames per second (30 by default); lower rates can reduce work on wall tablets. The scene pauses when hidden or off-screen.

The journal shows dated entries with date, category and resident filters. Habit and friendship milestones are collected in the album. Take a diorama photo from the journal to save it in this browser only; the album holds up to eight photos, which can be deleted locally.

Additional residents have stable personalities and build routine habits over time. Residents who share a room build affinity and may spend time together; the Live card shows personality, a developed habit and time together. These simulated traits persist across restarts.

Additional residents can react to bound devices in their current room, including playing music, a cleaning vacuum, active airflow and open windows. These reactions read Home Assistant states and never issue device commands.

When a room is focused, **Auto cutaway** lowers solid walls between the camera and that room as you orbit. Turn it off with the camera controls; Edit mode keeps walls full height for placement and selection.

Soft contact shadows, warm reflected light and textured materials add depth to the diorama. Scene lighting continues to respond to weather and connected Home Assistant lights.

The selected resident can show a thought bubble based on their current needs, comfort and activity. Use **Resident thoughts** to toggle it; viewing mode hides it.

Additional residents adopt poses for activities such as sitting, sleeping, reading, cooking and play near their chosen furniture. Animation follows your reduced-motion preference.

Added residents follow a daily routine based on local time, energy, fullness and fun. They choose furniture for their activities without controlling Home Assistant devices. Their needs appear in the Live resident card and persist across restarts; up to seven days of offline time is simulated. Mori keeps the original reading routine.

On phones and wall panels, **Editor tools** expands or collapses the bottom editor panel. Drag to orbit, pinch or use the zoom buttons to zoom. In Live mode, **Viewing mode** hides the scene controls and ignores taps on objects; use **Exit viewing mode** to restore them.

HomeLife renders the entire house inside a single interactive 3D cutaway diorama on a garden base with separate **Live** and **Edit** modes at the top. **Live** mode presents an uncluttered full-width 3D view with only the weather badge, a compact Mori/lighting status pill, and camera controls: click any 3D ceiling light or the bedside lamp to toggle your Home Assistant light or switch in 1 click while external Home Assistant changes reflect in real time, drag to rotate 360°, scroll or pinch to zoom, switch between **Top view** and **Front view**, or double-click a room to zoom smoothly inside. Open **3D** wall-cutout windows reveal the real 3D yard and sky behind them. Switch to **Edit** mode to reveal the sidebar and management controls for adding, renaming, moving, or deleting rooms, objects, windows, doors, and weather sources with live 3D previews.

Use **Move room** to attach an end room to a different wall, adjusting its position along the shared wall with live 3D previews. **Apply** saves the room, doorway, furniture, and lights together. Once the bedroom is ready, Mori briefly visits an adjacent room during a rest and returns through the same doorway.

In **Edit** mode, every object—ceiling lights, the bedside lamp, furniture, appliances, props, windows, and doors—shares a unified edit menu (**Move / Rotate 90° / Rename / Delete**). Clicking lights in Edit mode selects them instead of toggling them and keeps tabs steady, while windows and doors can be repositioned along highlighted 3D wall slots.

A separate **Home Assistant device / sensor link** card lets each object bind by domain (`light`, `switch`, `sensor`, `binary_sensor`, `climate`, `fan`, `media_player`, `cover`, `lock`, `humidifier`, `vacuum`), driving live 3D effects (open windows/doors, AC/purifier airflow ribbons, TV glow) and optional always-on sensor pills (**Sensors**) in **Live** mode.

Residents react to room temperature and outdoor weather, use furniture autonomously across rooms, and record highlights in the persistent **Activity Journal** drawer in **Live** mode. Use the **Residents** tab in **Edit** mode to add, edit, or remove up to 8 additional residents (casual/cozy people, cat, dog, mini robot, or Mori).

Existing HomeLife installations keep their bedroom, lamp, chair, furniture, and book trace on upgrade, opening into the starter apartment diorama.
In Live mode, choose a resident to see their current room, activity and available room temperature. Use **Focus on resident’s room** to move the camera to that room. Clicking a resident in the scene also selects them.

In Edit mode, duplicate a selected furniture item into placement, or undo and redo furniture moves during the current session. A move is rejected if the item has changed elsewhere.

## Outdoor weather

The diorama reads current conditions from an available Home Assistant [weather entity](https://www.home-assistant.io/integrations/weather/), displaying sunny beams and clouds, gentle rain with yard puddles, falling snow with snow accumulation, cloudy overcast skies, or clear night stars and fireflies. The **Home Assistant weather** selector saves your preferred source for the home. Leave it on **Automatic** to use the first available weather entity. The scene uses neutral lighting when no weather data is available.

## Game design

HomeLife is a life simulation that reflects the real home's weather and conditions. Players furnish a virtual space and connect objects to Home Assistant devices. Residents live in the space in their own way and form habits through repeated behavior.

The game is called **HomeLife** and its repository and working directory are **`hass-homelife`**. The [game design](GAME-DESIGN.md) covers the first version's camera views, resident behavior and implementation. The [screen draft](V1-DRAFT.md) shows a sample playthrough.

Development and repository maintenance follow [hass-repo-standards](https://github.com/eigger/hass-repo-standards). The sidebar follows the ESL Manager in [ble_esl](https://github.com/eigger/hass-ble-esl).

## First version

One resident lives in a furnished room in the Home Assistant sidebar. Connect a real light and move one reading chair. The resident reacts to light changes while the screen is closed. When you return, the position of the book shows what happened.

The resident can be a person, a small monster or another kind of character.

1. **Connect a light.** Select a Home Assistant light in the tutorial and bind it to the lamp. The lamp controls the real light and reflects changes made at home.
2. **Move the chair.** Use the **Floor plan** to move the reading chair and **Close up** to observe the resident. The resident walks to wherever you place the chair.
3. **Life goes on away from the screen.** Time spent awake, napping or resting affects tiredness. The resident can respond differently to lights-out at the same time on two different days.
4. **Two responses to lights-out.** A tired resident leaves the book open on the desk and goes to bed. A rested resident who wants to keep reading takes it to the chair.
5. **Find the book.** Click the book on the desk or by the chair to read why it was left there.

A complete playthrough starts with pairing a light and ends with returning to the room to find the book after an off-screen lights-out. Both outcomes should be playable by varying the resident's tiredness.

## Full game concept

### Furnishing spaces

- Start with a furnished tutorial room. Link a real light to the virtual lamp and verify changes on both sides by turning it on in the room and off at the real switch.
- Keep decorating the tutorial room or build a new world in an empty space.
- Choose the layout and appearance of objects. Recreate your own home or use the same devices in a space such as a mountain cabin.
- Choose which Home Assistant device or sensor each object uses. The bedroom light can be a lamp in one room and a lantern in the cabin.

### Connecting the real and virtual home

| Real condition or device | In HomeLife |
| --- | --- |
| Outdoor weather | View the real weather outside the virtual window, including rain. |
| Indoor temperature sensors | The room reflects the temperature. The resident may curl up or seek a blanket when cold, or sweat when hot. |
| Lights and switches | In-game controls act on actual devices. Real state changes also update the game. |

Outdoor weather and indoor temperature are independent. The resident can nap comfortably in a warm room while it rains outside. When real heating comes on, the virtual temperature increases and the resident gradually gets more comfortable.

### Residents' lives

- The first room starts with one resident. Players can add more residents later.
- Players change the environment by moving furniture, switching on a light or changing the real temperature. Residents decide when to read, rest and sleep.
- Responses depend on current activity and how the resident feels. After lights-out, a resident who wants to keep reading can move to the bright window. A tired resident goes to bed.
- Weather and room conditions shape the day, and repeated actions become habits. A resident who reads by the window whenever it rains may head straight there at the sound of rain.
- The resident responds to real weather and conditions while the game screen is closed.

### Returning to the room

The current activity and traces in the room are visible first. An open book by the window and a resident sleeping under the covers give clues to how the day went.

A short journal can show what happened, such as reading by the window during the rain and getting under a blanket when the room cooled. First-time habits, such as reading by the window on a rainy day, can become moments in an album.

[Standards and verification](STANDARDS.md)

<!-- hass-standards:support:start -->
## Support

- [Issues](https://github.com/eigger/hass-homelife/issues): Report bugs or request features.
<!-- hass-standards:support:end -->

<!-- hass-standards:related-projects:start -->
<!-- hass-standards:related-projects:end -->

<!-- hass-standards:license:start -->
## License

Released under the [MIT License](LICENSE).
<!-- hass-standards:license:end -->
