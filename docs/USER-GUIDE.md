# HomeLife user guide

**English** | [한국어](USER-GUIDE.ko.md)

Everything the [README](../README.md) leaves out: controls, options and the rules residents live by.

- [Getting around](#getting-around)
- [Build and connect your home](#build-and-connect-your-home)
- [Residents and memories](#residents-and-memories)
- [Weather, sky, and display](#weather-sky-and-display)
- [Dashboard card](#dashboard-card)
- [MCP diagnostics for administrators](#mcp-diagnostics-for-administrators)

## Getting around

1. Open **HomeLife** from the sidebar to explore the furnished 3D starter home in **Live**. Drag to orbit, scroll or pinch to zoom, and use the camera controls to switch views. With the 3D view or direction pad focused, use **WASD** to pan, **Q/E** or **←/→** to rotate, and **↑/↓** to tilt. While editing, and on screens narrower than 768px, the direction pad is folded into one **Direction buttons** button in the camera bar; press it to open or close the pad. The editing hint sits in the summary line under the 3D view. **Auto cutaway** lowers only camera-facing exterior walls in the whole-home view. When you focus on a room, it also lowers interior walls that block the view. **Top view** in the camera controls shows the home as a floor plan: every room is named, and while editing its size is shown too (`5 × 8 cells`). A room that is narrow on screen hides the size first and then the name; the selected room always keeps its name. The floor plan keeps all walls up, and tilting it returns to the ordinary view.
2. To connect a real light, switch to **Edit**, select the living room lamp or a ceiling light, and link a Home Assistant light or switch. Return to **Live** and tap the fixture to test it. Changes made at the physical switch also appear in the diorama.
3. To try the reading routine, turn the living room light back on and wait for Mori to start reading at the desk. Then leave the panel and turn off the linked light. When you return, look for the book at the desk or reading chair and select it to see what happened.

Open **HomeLife Journal → Works** to see writing and pictures completed at a desk. A resident walks to a desk in another room to continue a piece already begun. A room with no ceiling light and no linked lamp counts as daylit from 07:00 to 18:00; a room with one needs it on (an illuminance sensor, if present, decides instead). Administrators can store works, display them on available desks, or turn off automatic display for new works. Storage keeps 48 works plus displayed pieces and each current resident’s first work.

With a piano or guitar, residents practise a game-named song over several days and take on longer ones as their skill grows. A finished song is kept as a sheet of music (12 are stored separately) and played once at home. No real songs, lyrics or melodies are used, and nothing is played through a speaker.

Residents gradually adapt their preferred temperature to fresh, real room readings, within monthly and long-term limits. Other environmental preferences keep their initial values.

## Build and connect your home

- Use **Edit** to add or rearrange rooms, doors, windows, lights, and furniture in the 3D scene. Pick wallpaper and flooring for each room and customize furniture colors and finishes. Ordinary furniture supports duplication and edge snapping.
- **Undo and Redo** are on the **Objects** and **Rooms** tabs. Ordinary furniture edits share one list with adding, moving and resizing rooms, doors, windows and curtains, and adding, moving and removing lights, and the newest is undone first. Undo never turns a device on or off, and keeps the current room names, areas, wallpaper, floors and colors. The list is not saved: it empties when the page is reloaded or Home Assistant restarts, and holds the newest 20 floor plan edits. If the home was changed on another screen first, nothing is undone and the list is cleared. **Deleting a room** can't be undone, and earlier edits can no longer be undone either.
- **Removing a wall**: under **Edit → Rooms**, pick a room and open **Open up a wall**. Choose the joined room; every cell of the shared wall starts selected, and you can pick just some. **Remove wall** takes the chosen cells away and **Put wall back** stands them up again. Doors in the removed wall go with it and wall-mounted items move to a wall that remains; if one has nowhere to hang, you are told which and nothing changes. If putting a wall back would cut a room off, a door is added in the middle, shown in yellow before you apply it. Outer walls and walls to the yard can't be removed. They are still two rooms, so lights, temperature and humidity, presence and conversations count for each separately. Moving a room leaves the open wall behind; it joins the room you attach it to by a door. A removed wall toward a room it still touches after the move stays removed. **If you plan to go back to an earlier version, first put a door between rooms joined only by an open wall**: earlier versions show a removed wall as a wall.
- **Room type**: under **Edit → Rooms → Room details**, pick a type and press **Change type**: living room, bathroom, bedroom, kitchen, hallway, entrance, utility room or study. The yard and indoor rooms can't become each other. A room you never named is shown by its new type. The first room of a home is called the living room; choosing **Bedroom** for it names it "Bedroom". If that room is named "Bedroom", even by you, changing it to another type removes the name. The type changes the floor and some of what residents do (sun naps, party props, parcel spots, cleaning tool), and a single area with the matching name is linked automatically. **Undo** takes the change back.
- **Moving a room**: under **Edit → Rooms**, pick a room and press **Move room**, or drag it. The first room and rooms joined to several others can move too. A room cannot move if taking it out would cut other rooms apart, and you are told which; nor can it move where the yard would be left without a way in. It gets a door in the middle of the wall it shares with the room you attach it to, and keeps its doors to rooms it still touches. Doors, windows and removed walls that would be lost are named and marked in red before you apply (the only indoor door of a room travels with it).
- **Pushing a wall**: under **Edit → Rooms**, pick a room, switch to the floor plan (**Top view**) and drag the round handle in the middle of a wall, one cell at a time. A shared wall changes the room next door too; where several rooms meet along one line, every room up to where both sides end together changes. The new sizes of all of them are shown while you drag. Letting go applies it at once; if a window, outer door or removed wall would be lost, you are told first and have to press **Apply**. Nothing changes if any room would get smaller than 1 cell or overlap another, a door would be left without a wall, or furniture is in the way. While dragging, press Esc, touch with another finger or leave the window to cancel. To do it without dragging, turn on **Change the room next door too** under the room size in **Room details** and change the width or the height. Furniture and doors are treated as in resizing a room, and **Undo** takes it back.
- **Merging rooms** under **Edit → Rooms** keeps the selected room. Select the starting room first if it is involved. **Merge rooms** appears when an indoor neighbor forms a rectangle of at most 20 × 20 cells with it. The shared wall, its doors and the other area link disappear. Unlink devices on shared doors first. You can undo the merge.
- **Splitting a room**: under **Edit → Rooms**, pick a room and open **Split room**. Choose left/right or top/bottom, the line (how many cells from the left or top), and where the new room goes and what type it is; the line and the new room are shown in 3D before you apply. Turn off **Leave no wall between them** to get a door in the middle instead. The original room keeps its name, area and finishes, and furniture, lights, the standing lamp, doors and windows stay where they are, each belonging to the half that holds its middle. A piece slightly over the line is moved by at most half a cell; if that is not enough it is named and nothing changes. Temperature, humidity and lights are judged per room, so residents may act differently. Rooms can't be merged again: use **Undo**, or remove the wall between them.
- Props used only at an event (yut mat, holiday table, birthday table, Christmas presents, kimjang mat) come out on free floor on the day and are put away afterwards; you do not place them. Ones you placed earlier are used instead. Turn this off under **Edit → Settings**; with it off and none placed, those events are not held. Seasonal furniture shows in the list when it is used.
- Change a **room's size** under **Edit → Rooms → Room details**. Enter the width and height and choose which walls move (left or right, top or bottom); before you apply, the new outline shows in green or red. Furniture, the standing lamp, doors and windows stay on the same spot, and anything within a quarter cell of a moving wall goes with it. A lamp or ceiling light in the part cut off is brought inside. If furniture is in the way it is named and nothing changes, so move it first. Windows or outer doors that would be removed are named before you apply.
- Link a virtual room to a Home Assistant area to use its name and get entity suggestions. Device and sensor links can show real state, including temperature, open windows, airflow, or a playing TV. Use **Sensors** to display linked readings and long-press a linked object in **Live** to open its Home Assistant details.
- Tapping a linked controllable object in **Live** can operate a real device, including lights, switches, fans, humidifiers, media players, covers, and locks.
- A linked robot vacuum also cleans from room to room in the diorama. Select it in **Edit** to start, pause, or send it back to its dock.
- Select a linked device in **Edit** to adjust what it supports: light brightness and color temperature, climate target temperature, cover position and stop, play/pause and volume, fan speed, and target humidity. Nothing runs unless you use a control, and the dashboard card does not offer these adjustments. Door, garage and gate covers have no position control.

### Yard

- Add a **yard** in **Edit** by choosing `Yard` when adding a room and placing it against an outer wall. A home has one, and it takes only furniture that can stay outdoors.
- A front door on the wall you attach the yard to becomes the way out. Rooms and the yard can be 1 to 20 cells on a side.
- On fair days (−5 to 30 °C), residents and pets can go out even when the yard is empty. A home with no weather entity uses its yard by day.
- The jar stand, pyeongsang and hammock are newly placed only there (ones already indoors stay in use), while plants, the azalea pot and the planter box go in either.
- Out there residents look after the jars (covering them for rain), plants and planter, use the bench, hammock and azaleas by the same season and daily rules, and meet the stray cat; rain and snow show on the pieces.
- In rain (5 to 30 °C), a resident can take a walk in a yellow raincoat with an umbrella. After half an hour of winter snow, two friends can put on coats and have a snowball fight. Building a snowman takes priority. Each event needs a clear path and can happen once a day.
- People and Mori sometimes sweep leaves with a broom. For cleaning, living rooms, bedrooms, kitchens and hallways get a cordless vacuum; bathrooms get a brush and the yard gets a straw broom.
- When the only planter box stands in the yard, gardening projects are grown and harvested there, and whoever is out looks at a plant or planter linked to a soil-moisture sensor.
- **Snowman**: after more than 30 minutes of snow, on a winter day when it has stopped or eased (9:00–16:00, -10 to 3 °C, no safety notice), two people (or one, building a smaller one) make a snowman on free ground in the yard. If something else comes up, the balls stay and are finished later. An admin can pick the hat, scarf and nose in the **Dress the snowman** card; what is not picked, the builders choose. Above 0 °C it melts with the temperature (about two days at 5 °C) and its things stay for a day. At most three a winter, three days apart.

## Residents and memories

- Mori follows a reading routine. Add up to seven more residents from the **Residents** tab, including people, cats, dogs, and robots. They walk through doors around furniture, respond to their needs and nearby devices, and develop habits and friendships. Their routines run in Home Assistant even while the panel is closed.
- Residents chat while seated, clean floors, water plants and nap when tired. Virtual chores never run real devices. Selecting a resident pauses their activity in your view only. They resume when you close the card, select another spot or leave them alone for 15 seconds.
- With little or no furniture to use, residents stretch, stroll around the room, get lost in thought, look around or sit on the floor.
- Select a resident or portrait to check their activity and needs, focus on their room, show their thoughts, or interact with them. Greet or play with residents and pet cats and dogs to build a bond.
- **Give a snack** on the resident card hands over a treat. People and Mori take a cookie, fruit or warm tea, pets their own treat and the robot a battery snack. Each resident has one favorite, shown on the card once they have eaten it. Busy hands take it when they are free (within 6 hours; Mori and pets once they are off the furniture), and somebody who is full keeps it for later. If they are asleep, out or have something urgent going on, you are told why. Up to three snacks a day lift their fun a little. A snack is not a meal: hunger and meal times do not change.
- Rooms automatically link to Home Assistant areas with matching names. Under **Edit → Rooms**, expand an area's sensor count to see sensor names and live readings. Choose and save an area for each unlinked room in the same list. In **Live**, select a resident portrait and choose **Ask about the house** to see readings from the area and sensors bound to diorama objects. Residents call out rain in tomorrow’s forecast and open windows in the live view.
- Under **Edit → Settings → Real family** you can link a resident to a Home Assistant person. Nothing is linked by default. A linked resident goes out after that person has been away for 10 minutes and comes home when they return. No location or times are shown or stored, but anyone viewing can guess from the resident that the person is out.
- Open the **HomeLife Journal** to filter events and see habits and friendship milestones.
- Select the camera button in the live view to take a photo of the current room. Open **Shared 3D photos** in the Journal to see the scene again on any administrator's screen. The home holds 12 photos and asks you to select one to delete when full. The **Browser photo album** still holds up to eight JPEGs on the current browser.
- The **Memory book** tab keeps a card for each kind of moment that has happened at home, even after the journal has moved on. Cards you have not found yet show a silhouette and a hint. Collecting 5, 12 and 20 cards opens the Blush, Lavender and Golden glow wallpapers. **Replay** on a card replays that moment as a 3D scene of 10 to 15 seconds, without changing your home. Where the arrangement or the actions of the time were not kept, the scene is staged to look alike and says so.
- The **monthly newsletter** comes out on the last day of the month (Home Assistant local time) with a few representative works, shared moments, and seasonal days. It shows which part of the month was actually collected and keeps the latest 12 months.

### Requests from residents

- Residents can ask for a change when they are uncomfortable, such as warmth, cooling, light, sunlight, or music, but only for objects you switch on under **Edit → object info → Residents may ask about this**.
- They never operate anything themselves: each request appears in the panel with **Do it for me**, **I will do it**, **Later**, and **No thanks**.
- **Do it for me** makes one safe change (a light on, a thermostat one degree within your limits, a curtain open) as you, and only when you press it; the request is settled by what actually changes.
- Rain forecasts and open-window messages come from the backend and are shared by every browser, and the panel tells you what ended while you were away.
- Quiet hours, a daily limit, heating and cooling limits, and an optional presence entity are set under **Edit → Settings**.
- Locks, alarms, sirens, valves, cameras, and garage doors can never be requested.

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
4. Once ready, find IDs with `get_world` and inspect them with `get_resident`, `get_relationships`, `get_events`, `get_memories` or `get_bindings`. Pass the returned `revision` to keep reads on the same tick. On `revision_changed`, start again from the first page. [Tools and arguments](MCP-DESIGN.md#4-도구-계약)
5. Call `explain_behavior` with a `resident_id` to inspect the latest decision. Include a previously returned `decision_id` to revisit one of the last eight decisions for that resident.
6. Use `get_occupancy` to inspect seats and ball reservations. Use `validate_world` to check for missing targets, conflicting claims and expired reservations. Both accept an optional `room_id`.
7. Call `create_clone` to replace your private five-minute test copy. Pass its `clone_id` to `set_needs` with a resident ID and a `needs` object such as `{"energy":10}`, or to `trigger_event` with a room ID and `kind` of `rainbow` or `parcel`. Review changes with `inspect_clone`. The copy stays at the source tick and cannot affect the live home.
8. Call `simulate` with `clone_id`, `resident_id`, `seed` (for example `7`) and `weather` (for example `rainy`). Change only the weather to `sunny` and compare `activity_counts` across 96 samples of the daily routine. Cancellation or exceeding a run limit discards the clone.
9. Use `get_daily_summary` for current activities and the last 24 hours of retained journal and memory entries. Pass a `resident_id` to focus on one resident. Check `yard_visits` and `yard_activities` for visits and the number of visits featuring each activity. Use `get_memories(source="yard")` to list up to 256 retained visits. Missing history may leave gaps.
10. Optionally enable **Allow virtual interactions for administrators** alongside diagnostics. Call `preview_greeting` with a resident ID or `preview_ball_throw` with a room ID and integer `x`, `y` percentages. Both require the latest `revision`. Reopen **HomeLife → Configure**, review the proposed target, select it and save to execute once. Leaving it blank skips execution. Only the latest proposal is valid, until the next tick, a world change or 60 seconds, whichever comes first. These actions cannot control devices.

HA 2026.9.3 omits read-only annotations. HA 2026.10.4 includes them. The shared `/api/mcp` endpoint may prefix tool names and include other tools depending on the selected APIs. Turning diagnostics off also blocks calls from existing connections.
