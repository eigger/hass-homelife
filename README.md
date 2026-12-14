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
3. As an administrator, open **HomeLife** from the sidebar. Select the bedroom and choose **Open room**. Connect one light, click the lamp to turn the real light on, then use the real switch to turn it off.
4. Turn the light back on. After about 45 seconds the resident starts reading at the desk. Leave the panel, turn the light off at home, then return and click the book.

Manual installation is available from this repository. HACS ZIP installation requires a published release.

## Apartment floor plan

HomeLife opens on the floor plan. The default Korean apartment has a bedroom, entrance hallway and kitchen. Select a space on the map to open it. Choose **Edit layout** to add, rename or delete a room. When adding a room, choose its type and the wall it shares with the selected room. The plan previews the room and its doorway.

Use **Move room** to attach an end room to a different wall. Choose the neighboring room and wall, then adjust the position along the wall. **Apply** saves the room, doorway and existing lights together. **Cancel** discards the preview. The original bedroom and rooms that connect other spaces are protected. Once the bedroom is ready, Mori briefly visits an adjacent room during a rest and returns through the same doorway.

To connect a real light directly, select a room, open **Edit layout** and choose **Connect a Home Assistant light or switch**. Search by name, entity ID, area, or type and choose an entity to place a linked ceiling light at the room center. The same light can be used in other rooms; within one room, manage its existing fixture instead. Use **Light connection** to change the device or select **Game light** to unlink it. The bedside lamp also accepts both lights and switches. Choose **Add ceiling light**, or select a light on the plan and choose **Move light**, to preview its position. Drag it or tap a position in the room, then choose **Place** to save. Selecting a light also lets you switch it, connect it to Home Assistant or delete it. Lit fixtures show independent pools in the plan and room view. Linked light brightness and RGB color are reflected when Home Assistant reports them. A switch provides on/off control and uses the default light color. The same device can be linked to several rooms. State updates appear on the floor plan, and the bedroom lighting also affects Mori's routine.

Choose **Add furniture** to pick an armchair, bed, table, sofa, bookcase, potted plant, dresser, rug, or side table. Drag it anywhere the item fits inside the room and choose **Place**. Select placed furniture on the plan to move or delete it. Furniture stays in the room when the room moves and retains its coordinates across a restart.

Existing HomeLife installations keep their bedroom, lamp, chair and book trace on upgrade. The floor plan opens with the starter hall and kitchen. Theme artwork and colors are registered in [themes.js](custom_components/homelife/frontend/themes.js) separately from the floor plan, fixture coordinates and Home Assistant entities.

## Diorama and outdoor weather

Switch between **Floor plan** and **Diorama** at the top. Both read the saved house layout: adding, moving, or deleting rooms, furniture, and lights on the floor plan appears in the 3D cutaway diorama on a garden base. Drag to rotate 360°, scroll or pinch to zoom, use **Reset view** to return to the front angle, and click any room to select or open it.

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
