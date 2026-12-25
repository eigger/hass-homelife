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
  <img src="docs/images/readme/hero.webp" width="860" alt="Two residents on the sofa, Mori reading in an armchair, a cat on the floor and someone cooking in the kitchen">
</p>

A floor plan shows the **state** of your home. HomeLife shows the **life** in it: residents cook, read, play and make friends, and what happens in your real home reaches them. Their days go on in Home Assistant even while nobody is watching.

## Your home, their day

<p align="center">
  <img src="docs/images/readme/lights-out.webp" width="720" alt="Mori reads in a chair, the light goes off, and Mori walks over to the bed and falls asleep">
  <br>
  Mori is reading when the real light goes off. Already tired, Mori heads to bed.
</p>

| In your real home | In HomeLife |
|---|---|
| A light is switched, from anywhere | The room lights up or goes dark, and whoever was reading there reacts |
| The washer finishes | A resident takes the laundry out |
| Someone comes home (opt-in) | A resident and the pets come to the door |
| It rains or snows | So does it outside, and residents stay out of the yard |
| A room gets cold, hot or stuffy | Residents warm up, cool down or move to a better room |
| The robot vacuum starts | It drives from room to room |

Residents never operate your devices. Lights, covers, locks and more respond only when **you** tap them, or when you approve a resident's request. [All links and controls](docs/USER-GUIDE.md#build-and-connect-your-home)

## What residents get up to

<table>
  <tr>
    <td width="50%"><img src="docs/images/readme/cooking.webp" width="100%" alt="A resident in an apron standing on a step stool, cooking with a frying pan"><br><b>Cooking</b> a meal in the kitchen</td>
    <td width="50%"><img src="docs/images/readme/music.webp" width="100%" alt="A resident playing the guitar on a rug"><br><b>Practising</b> a song over several days</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/readme/cat.webp" width="100%" alt="A cat pouncing on a feather wand and swatting it"><br><b>Playing</b> with the cat</td>
    <td width="50%"><img src="docs/images/readme/laundry.webp" width="100%" alt="A resident taking laundry out of a washing machine"><br><b>Emptying the washer</b> when your real one is done</td>
  </tr>
</table>

They also form habits and friendships, finish stories and paintings you can display, and fill a journal and a monthly newsletter. Up to eight can live together: people, cats, dogs, robots and Mori. [More about residents](docs/USER-GUIDE.md#residents-and-memories)

## Through the seasons

Seasons follow your location, and the sun, moon and stars follow your sky.

<table>
  <tr>
    <td width="50%"><img src="docs/images/readme/spring.webp" width="100%" alt="Two residents watering an azalea in the yard"><br><b>Spring</b> · Azaleas in the yard</td>
    <td width="50%"><img src="docs/images/readme/summer.webp" width="100%" alt="Two residents eating watermelon on a wooden bench"><br><b>Summer</b> · Watermelon on a low wooden bench</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/readme/autumn.webp" width="100%" alt="Two residents in hanbok playing a board game with sticks"><br><b>Autumn</b> · A game of yut in hanbok on Chuseok</td>
    <td width="50%"><img src="docs/images/readme/winter-christmas.webp" width="100%" alt="Two residents beside a lit Christmas tree at night"><br><b>Winter</b> · Lighting the Christmas tree</td>
  </tr>
</table>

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

1. Open **HomeLife** from the sidebar and look around in **Live**. Drag to turn, scroll or pinch to zoom.
2. Switch to **Edit**, select a lamp or ceiling light, and link one of your lights or switches.
3. Go back to **Live** and tap it. Your real light switches, and the wall switch works the other way round.

Then rearrange the rooms, link more devices and add residents. The [user guide](docs/USER-GUIDE.md) covers every option.

## Dashboard card

<p align="center">
  <img src="docs/images/readme/card-en.webp" width="640" alt="The dashboard card seen from above: the living room, kitchen, bedroom and bathroom each show temperature and humidity on a rug, with the hot kitchen tinted red, the cold bedroom blue and the damp bathroom teal">
  <br>
  The card with a top view (<code>view: top</code>) and room climate (<code>climate: auto</code>)
</p>

Choose **HomeLife** in the card picker, or add it by hand:

```yaml
type: custom:homelife-card
controls: true   # tap linked devices to operate them (default: false, view only)
view: top        # lock the view from above
climate: auto    # temperature and humidity per room (default: off)
```

Like the sidebar panel, the card works for administrators only. [Room climate](docs/USER-GUIDE.md#room-climate-on-the-card-optional) reads the sensors of each room and colours the rooms that are out of comfort. [All card options](docs/USER-GUIDE.md#dashboard-card)

## More

- [User guide](docs/USER-GUIDE.md): controls, yard, residents' requests, weather and graphics settings
- [MCP diagnostics for administrators](docs/USER-GUIDE.md#mcp-diagnostics-for-administrators): ask an LLM why a resident did something
- [All documentation](docs/README.md)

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
