<!-- hass-standards:header:start -->
# HomeLife for Home Assistant

A 3D home diorama and life simulation powered by your Home Assistant devices, weather, and local time.

**English** | [한국어](README.ko.md)

<!-- hass-standards:badges:start -->
[![Release](https://img.shields.io/github/v/release/eigger/hass-homelife?style=flat)](https://github.com/eigger/hass-homelife/releases)
[![HACS Custom](https://img.shields.io/badge/HACS-Custom-41BDF5?style=flat)](#installation)
[![Home Assistant minimum](https://img.shields.io/badge/HA-%E2%89%A5%202026.9.3-41BDF5?style=flat)](hacs.json)
[![Tests](https://img.shields.io/github/actions/workflow/status/eigger/hass-homelife/tests.yml?branch=main&style=flat&label=Tests)](https://github.com/eigger/hass-homelife/actions/workflows/tests.yml)
[![Validate](https://img.shields.io/github/actions/workflow/status/eigger/hass-homelife/validate.yml?branch=main&style=flat&label=Validate)](https://github.com/eigger/hass-homelife/actions/workflows/validate.yml)
[![License](https://img.shields.io/github/license/eigger/hass-homelife?style=flat)](LICENSE)
[![Downloads](https://img.shields.io/github/downloads/eigger/hass-homelife/latest/total?style=flat&color=41BDF5&label=Downloads)](https://github.com/eigger/hass-homelife/releases)
<!-- hass-standards:badges:end -->
<!-- hass-standards:header:end -->

<p align="center">
  <img src="docs/images/hero.png" width="720" alt="HomeLife in Live mode with Mori, a cat and a resident cooking in the kitchen">
  <br>
  <img src="docs/images/demo.gif" width="720" alt="A full rotation of the HomeLife starter apartment">
</p>

## Installation

<!-- hass-standards:installation:start -->
[![Open your Home Assistant instance and open a repository inside the Home Assistant Community Store.](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=eigger&repository=hass-homelife&category=integration)
<!-- hass-standards:installation:end -->

HomeLife requires **Home Assistant 2026.9.3 or later**. Use an administrator account for the sidebar and dashboard card.

- **Marketplace or HACS.** Open the repository with the badge above. To add it by URL, use **Settings → Marketplace → Add from link** or **HACS → ⋮ → Custom repositories** and add <https://github.com/eigger/hass-homelife>. Select **Integration** if prompted, then install HomeLife. [Marketplace guide](https://contributors.home-assistant.io/marketplace/guides/catalog/#the-link-to-your-repository) · [HACS guide](https://www.hacs.xyz/docs/faq/custom_repositories/)
- **Manual installation.** Copy the entire `custom_components/homelife` directory into your Home Assistant configuration’s `custom_components` directory.

Restart Home Assistant, go to **Settings → Devices & services → Add integration**, and select **HomeLife**.

Choose **Tutorial** to start in a furnished home with a lighting guide, or **Minimal setup** to start with an empty living room and Mori. To start over, choose a layout under **Edit → Settings** and select **Reset home**. Resetting deletes the current layout, residents and their history, device links, and HomeLife settings.

When upgrading, keep the same integration entry. Existing `homelife.world` data is preserved; new fields receive defaults. The earlier `homelife.room` format is not migrated.

See the [installation and smoke checks](docs/TESTING-BETA.md).

## Quick start

1. Open **HomeLife** from the sidebar to explore the furnished 3D starter home in **Live**. Drag to orbit, scroll or pinch to zoom, and use the camera controls to switch views. With the 3D view or direction pad focused, use **WASD** to pan, **Q/E** or **←/→** to rotate, and **↑/↓** to tilt. **Auto cutaway** lowers only camera-facing exterior walls in the whole-home view. When you focus on a room, it also lowers interior walls that block the view.
2. To connect a real light, switch to **Edit**, select the living room lamp or a ceiling light, and link a Home Assistant light or switch. Return to **Live** and tap the fixture to test it. Changes made at the physical switch also appear in the diorama.
3. To try the reading routine, turn the living room light back on and wait for Mori to start reading at the desk. Then leave the panel and turn off the linked light. When you return, look for the book at the desk or reading chair and select it to see what happened.

Open **HomeLife Journal → Works** to see writing and pictures completed at a desk. Administrators can store works, display them on available desks, or turn off automatic display for new works. Storage keeps 48 works plus displayed pieces and each current resident’s first work.

With a piano or guitar, residents practise a game-named song over several days and take on longer ones as their skill grows. A finished song is kept as a sheet of music (12 are stored separately) and played once at home. No real songs, lyrics or melodies are used, and nothing is played through a speaker.

Residents gradually adapt their preferred temperature to fresh, real room readings, within monthly and long-term limits. Other environmental preferences keep their initial values.

## Build and connect your home

- Use **Edit** to add or rearrange rooms, doors, windows, lights, and furniture in the 3D scene. Pick wallpaper and flooring for each room and customize furniture colors and finishes. Ordinary furniture supports duplication, edge snapping, and undo/redo during the editing session.
- Add a **yard** in **Edit** by choosing `Yard` when adding a room and placing it against an outer wall. A home has one, and it takes only furniture that can stay outdoors. On fair days (5–30 °C) residents and pets now and then walk out through the door and back; rain, snow, night, cold and heat keep them in. A home with no weather entity uses its yard by day. The jar stand, pyeongsang and hammock are newly placed only there (ones already indoors stay in use), while plants, the azalea pot and the planter box go in either. Out there residents look after the jars (covering them for rain), plants and planter, use the bench, hammock and azaleas by the same season and daily rules, and meet the stray cat; rain and snow show on the pieces. When the only planter box stands in the yard, gardening projects are grown and harvested there, and whoever is out looks at a plant or planter linked to a soil-moisture sensor.
- Props used only at an event (yut mat, holiday table, birthday table, Christmas presents, kimjang mat) come out on free floor on the day and are put away afterwards; you do not place them. Ones you placed earlier are used instead. Turn this off under **Edit → Settings**; with it off and none placed, those events are not held. Seasonal furniture shows in the list when it is used.
- Link a virtual room to a Home Assistant area to use its name and get entity suggestions. Device and sensor links can show real state, including temperature, open windows, airflow, or a playing TV. Use **Sensors** to display linked readings and long-press a linked object in **Live** to open its Home Assistant details.
- Tapping a linked controllable object in **Live** can operate a real device, including lights, switches, fans, humidifiers, media players, covers, and locks.
- A linked robot vacuum also cleans from room to room in the diorama. Select it in **Edit** to start, pause, or send it back to its dock.
- Select a linked device in **Edit** to adjust what it supports: light brightness and color temperature, climate target temperature, cover position and stop, play/pause and volume, fan speed, and target humidity. Nothing runs unless you use a control, and the dashboard card has none. Door, garage and gate covers have no position control.

## Residents and memories

- Mori follows a reading routine. Add up to seven more residents from the **Residents** tab, including people, cats, dogs, and robots. They walk through doors around furniture, respond to their needs and nearby devices, and develop habits and friendships. Their routines run in Home Assistant even while the panel is closed.
- Residents chat while seated, clean floors, water plants and nap when tired. Virtual chores never run real devices. Selecting a resident pauses their activity in your view only. They resume when you close the card, select another spot or leave them alone for 15 seconds.
- Select a resident or portrait to check their activity and needs, focus on their room, show their thoughts, or interact with them. Greet or play with residents and pet cats and dogs to build a bond.
- Rooms automatically link to Home Assistant areas with matching names. Under **Edit → Rooms**, expand an area's sensor count to see sensor names and live readings. Choose and save an area for each unlinked room in the same list. In **Live**, select a resident portrait and choose **Ask about the house** to see readings from the area and sensors bound to diorama objects. Residents call out rain in tomorrow’s forecast and open windows in the live view.
- Under **Edit → Settings → Real family** you can link a resident to a Home Assistant person. Nothing is linked by default. A linked resident goes out after that person has been away for 10 minutes and comes home when they return. No location or times are shown or stored, but anyone viewing can guess from the resident that the person is out.
- Residents can ask for a change when they are uncomfortable, such as warmth, cooling, light, sunlight, or music, but only for objects you switch on under **Edit → object info → Residents may ask about this**. They never operate anything themselves: each request appears in the panel with **Do it for me**, **I will do it**, **Later**, and **No thanks**. **Do it for me** makes one safe change (a light on, a thermostat one degree within your limits, a curtain open) as you, and only when you press it; the request is settled by what actually changes. Rain forecasts and open-window messages come from the backend and are shared by every browser, and the panel tells you what ended while you were away. Quiet hours, a daily limit, heating and cooling limits, and an optional presence entity are set under **Edit → Settings**. Locks, alarms, sirens, valves, cameras, and garage doors can never be requested.
- Open the **HomeLife Journal** to filter events and see habits, friendship milestones, and challenges that unlock wallpapers. The album can also hold up to eight diorama photos in the current browser.
- The **monthly newsletter** comes out on the last day of the month (Home Assistant local time) with a few representative works, shared moments, and seasonal days. It shows which part of the month was actually collected and keeps the latest 12 months.

## Weather, sky, and display

- Select a Home Assistant weather entity in **Edit** or leave the source on **Automatic**. The garden reflects local seasons and conditions such as rain or snow.
- The sky uses Home Assistant’s configured location and the current time to place the sun, moon, and stars. The moon shows its current phase, and constellations appear at night when conditions allow. Set **Sky direction** in the camera controls to orient the sky around the home.
- The camera controls offer Low, Balanced, and High graphics presets, frame limits of 15, 30, or 60 FPS, and optional ambient sound. Use **Viewing mode** to hide the controls and disable taps on objects. Rendering pauses when the panel is hidden or off-screen.

## Dashboard card

HomeLife registers its card module automatically when the integration loads. Refresh the browser, edit your chosen dashboard, and select **HomeLife** from the card picker or add a manual card with the YAML below.

If you manage dashboard resources in YAML, add `/homelife_frontend/latest/lovelace-card.js` with `type: module` under `lovelace.resources`.

```yaml
type: custom:homelife-card
mini: true              # optional compact layout
quality: balanced       # optional graphics preset (low, balanced, high)
# room: <virtual-room-id>  # optional initial room focus
```

The administrator-only card is read-only by default. It shows the live diorama and resident activities, with room selection, orbit, and zoom controls.

### Device control on the card (optional)

```yaml
type: custom:homelife-card
controls: true   # default: false
```

- **Tap** a light, lamp, piece of furniture, window or door that is linked to a real device to switch, open or close it. **Long press** opens its Home Assistant details. Dragging, the wheel and pinching never touch a device. Unlinked (virtual) lights and objects, and residents, do nothing.
- Devices that are not switched, such as sensors, vacuums and climate, open their details on tap. Unavailable devices are not commanded.
- **Unlocking**, and **opening a garage door, gate or door**, need a second tap in a confirmation dialog. Locks that need a code open the details.
- A short message under the view shows the result. If the state has not changed within a few seconds it only says the request was sent.
- With a keyboard or screen reader, Tab moves through a list of device buttons; the menu key (Shift+F10) opens the details.
- A dashboard is easy to touch by accident, so think twice before turning this on for a wall tablet anyone can reach.

### Room climate on the card (optional)

These options apply to the card only; the sidebar panel does not change.

```yaml
type: custom:homelife-card
view: top              # lock a top view (zoom and room selection still work)
climate: auto          # auto, temperature, humidity, co2 or off (default: off)
show_residents: false  # hide the resident list under the view (default: true)
comfort:               # any subset; these are the defaults
  temperature: [20, 27]  # written in your HA temperature unit (68–80.6 °F by default)
  humidity: [30, 60]
  co2: 1000
  pm25: 35
```

A rug in each indoor room shows its readings. With `auto`, a room outside the comfort range also gets a tinted floor and a slow air effect (snow, heat, droplets, dust or haze) for the problem furthest out, and the value at fault is coloured; a warning clears once the value is back inside by a small margin. The other modes show one value and tint every room that has it on a colour scale. Rooms without a reading, and the yard, show nothing. Sensors bound to a thermostat, thermometer, air conditioner, purifier, humidifier, fan or circulator in the room are used first, whatever their name; sensors bound to any other object or to a window or door are not read. Otherwise the card takes the median of the plausible sensors in the room's area, skipping sensors named like appliances, computers or the outdoors (fridge, freezer, CPU, water, outdoor, oven and so on). Values older than 24 hours are ignored, and when the two middle readings disagree widely (for example by more than 5 °C) that value is not shown.

## MCP diagnostics for administrators

1. In **Settings → Devices & services → HomeLife → Configure**, turn on **Allow LLM and MCP diagnostics for administrators**. It is off by default.
2. Add the [Model Context Protocol Server](https://www.home-assistant.io/integrations/mcp_server/) integration in Home Assistant. Connect your MCP client to `https://<HA host>/api/mcp/homelife` and sign in with an active administrator account.
3. Call `get_diagnostics` without arguments. Until the first normal tick, `data.ready` is `false`. Calls never advance the home.
4. Once ready, find IDs with `get_world` and inspect them with `get_resident`, `get_relationships`, `get_events`, `get_memories` or `get_bindings`. Pass the returned `revision` to keep reads on the same tick. On `revision_changed`, start again from the first page. [Tools and arguments](docs/MCP-DESIGN.md#4-도구-계약)
5. Call `explain_behavior` with a `resident_id` to inspect the latest decision. Include a previously returned `decision_id` to revisit one of the last eight decisions for that resident.
6. Use `get_occupancy` to inspect seats and ball reservations. Use `validate_world` to check for missing targets, conflicting claims and expired reservations. Both accept an optional `room_id`.
7. Call `create_clone` to replace your private five-minute test copy. Pass its `clone_id` to `set_needs` with a resident ID and a `needs` object such as `{"energy":10}`, or to `trigger_event` with a room ID and `kind` of `rainbow` or `parcel`. Review changes with `inspect_clone`. The copy stays at the source tick and cannot affect the live home.
9. Use `get_daily_summary` for current activities and the last 24 hours of retained journal and memory entries. Pass a `resident_id` to focus on one resident. Missing history may leave gaps.
10. Optionally enable **Allow virtual interactions for administrators** alongside diagnostics. Call `preview_greeting` with a resident ID or `preview_ball_throw` with a room ID and integer `x`, `y` percentages. Both require the latest `revision`. Reopen **HomeLife → Configure**, review the proposed target, select it and save to execute once. Leaving it blank skips execution. Only the latest proposal is valid, until the next tick, a world change or 60 seconds, whichever comes first. These actions cannot control devices.
8. Call `simulate` with `clone_id`, `resident_id`, `seed` (for example `7`) and `weather` (for example `rainy`). Change only the weather to `sunny` and compare `activity_counts` across 96 samples of the daily routine. Cancellation or exceeding a run limit discards the clone.

HA 2026.9.3 omits read-only annotations. HA 2026.10.4 includes them. The shared `/api/mcp` endpoint may prefix tool names and include other tools depending on the selected APIs. Turning diagnostics off also blocks calls from existing connections.

## Development

- [Game design and architecture](docs/GAME-DESIGN.md) · [Repository standards and verification](STANDARDS.md)
- With Node.js 22, run `npm ci` and `npm test` for frontend unit tests. Run `npx playwright install chromium` and `npm run test:browser` for browser tests.
- Run `pytest tests/components/homelife/ -v` for backend tests and `ruff check custom_components tests` for Python linting.
- 3D rendering uses [three.js (MIT)](custom_components/homelife/frontend/vendor/LICENSE-THREE.txt) and all 3D furniture, resident, and prop models are procedurally built in-house with Three.js.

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
