import { AmbientSound } from "./ambient-sound.js";
import { Diorama3DRenderer, weatherScene } from "./diorama-scene.js";
import { lightingEntityType } from "./lighting.js";
import { residentThought, localizedHabit } from "./resident-thought.js";
import { ALBUM_LIMIT, readAlbum, savePhoto, deletePhoto } from "./memory-album.js";
import { journalParticipants, matchesParticipant } from "./journal-filter.js";
import { frameDue, bubbleFits } from "./render-policy.js";
import { hudIcon, portraitIcon } from "./hud-icons.js";
import { snapToEdges, furnitureHistoryState, canStartFurnitureDrag } from "./editor-gestures.js";
import { rankAreaMatches, linkedEntityForHit, createLongPress } from "./ha-area.js";

export const dioramaLayout = `
  <section class="diorama-workspace">
    <div class="diorama-main">
      <div class="diorama-stage">
        <canvas aria-hidden="true"></canvas>
        <section class="live-residents" aria-label="Residents" data-diorama-label="liveResidentPicker" hidden>
          <div class="resident-portraits" role="group" data-diorama-label="liveResidentPicker"></div>
          <div id="resident-card" class="live-resident-card" hidden>
            <div class="resident-card-head"><strong class="live-resident-name"></strong><button type="button" class="resident-card-close" data-diorama-action="close-resident" data-diorama-label="closeResident">${hudIcon("close")}</button></div>
            <div class="live-resident-detail" aria-live="polite">
              <span class="live-resident-kind"></span><span class="live-resident-room"></span>
              <span class="live-resident-activity"></span><span class="live-resident-temperature"></span>
              <span class="live-resident-personality"></span><span class="live-resident-habit"></span><span class="live-resident-affinity"></span>
            </div>
            <div class="live-resident-needs" hidden>
              <label><span data-diorama-text="needEnergy"></span><meter min="0" max="100" class="need-energy"></meter><output class="need-energy-value"></output></label>
              <label><span data-diorama-text="needHunger"></span><meter min="0" max="100" class="need-hunger"></meter><output class="need-hunger-value"></output></label>
              <label><span data-diorama-text="needFun"></span><meter min="0" max="100" class="need-fun"></meter><output class="need-fun-value"></output></label>
            </div>
            <div class="resident-player">
              <strong class="player-bond"></strong>
              <p class="player-dialog" role="status"></p>
              <div class="player-actions">
                <button type="button" data-diorama-action="interact-resident" data-interaction="greet" data-diorama-text="interactionGreet"></button>
                <button type="button" data-diorama-action="interact-resident" data-interaction="play" data-diorama-text="interactionPlay"></button>
                <button type="button" data-diorama-action="interact-resident" data-interaction="pet" data-diorama-text="interactionPet" hidden></button>
              </div>
            </div>
            <div class="resident-card-actions"><button type="button" data-diorama-action="toggle-thought" data-diorama-text="showThoughts" aria-pressed="true"></button><button type="button" data-diorama-action="focus-resident" data-diorama-text="focusResident"></button></div>
          </div>
        </section>
        <button type="button" class="viewing-toggle" data-diorama-action="viewing-mode" aria-pressed="false"></button>
        <div class="diorama-weather" role="status" data-diorama-title="lightingWeatherHint">
          <span class="weather-indicator" aria-hidden="true"></span>
          <div>
            <strong class="weather-current"></strong>
            <span class="weather-place"></span>
          </div>
        </div>
        <span class="diorama-hint" data-text="dioramaOrbitHint"></span>
        <span class="diorama-room-badge" hidden></span>
        <div class="diorama-book-reason" role="status" hidden></div>
        <div class="diorama-entity-badge" role="status" hidden></div>
        <div class="diorama-thought" hidden></div>
        <div class="diorama-sensor-layer" hidden></div>
        <div class="diorama-journal-drawer" hidden>
          <div class="journal-head">
            <strong data-diorama-text="journalTitle"></strong>
            <button type="button" class="journal-close" data-diorama-action="close-journal" data-diorama-text="cancel"></button>
          </div>
          <label class="journal-filter"><span data-diorama-text="journalFilter"></span><select class="journal-filter-select"></select></label>
          <label class="journal-filter"><span data-diorama-text="journalResident"></span><select class="journal-resident-select"></select></label>
          <label class="journal-filter"><span data-diorama-text="journalDate"></span><input type="date" class="journal-date"></label>
          <ul class="journal-list"></ul>
          <p class="journal-empty" data-diorama-text="journalEmpty" hidden></p>
          <section class="collection"><strong data-diorama-text="collectionTitle"></strong><ul class="collection-goals"></ul></section>
          <div class="album-head"><strong data-diorama-text="albumTitle"></strong><button type="button" data-diorama-action="capture-photo" data-diorama-text="capturePhoto"></button></div>
          <p class="album-note" data-diorama-text="albumLocalNote"></p>
          <p class="album-status" role="status"></p>
          <div class="album-photos"></div>
        </div>
        <div class="diorama-live-status" aria-live="polite" hidden></div>
        <div class="diorama-camera-bar" role="group" data-diorama-label="cameraControls">
          <button type="button" data-diorama-action="zoom-in" data-diorama-label="zoomIn" data-diorama-title="zoomIn">${hudIcon("zoomIn")}</button>
          <button type="button" data-diorama-action="zoom-out" data-diorama-label="zoomOut" data-diorama-title="zoomOut">${hudIcon("zoomOut")}</button>
          <button type="button" data-diorama-action="show-sensors" data-diorama-label="showSensors" data-diorama-title="showSensors" aria-pressed="false">${hudIcon("sensors")}</button>
          <button type="button" data-diorama-action="journal" data-diorama-label="journalButton" data-diorama-title="journalButton" aria-pressed="false">${hudIcon("journal")}</button>
          <details class="camera-settings">
            <summary data-diorama-label="cameraControls" data-diorama-title="cameraControls">${hudIcon("camera")}</summary>
            <div class="camera-menu">
              <button type="button" data-diorama-action="ambient-sound" data-diorama-text="ambientEnable" aria-pressed="false"></button>
              <span class="ambient-status" role="status"></span>
              <button type="button" data-diorama-action="auto-cutaway" data-diorama-text="autoCutaway" aria-pressed="true"></button>
              <button type="button" data-diorama-action="top-view" data-diorama-text="topView" aria-pressed="false"></button>
              <button type="button" data-diorama-action="whole-home" data-diorama-text="wholeHome" hidden></button>
              <button type="button" data-diorama-action="reset-view" data-diorama-text="frontView"></button>
              <label class="quality-control"><span data-diorama-text="graphicsQuality"></span><select class="quality-select"><option value="low" data-diorama-text="qualityLow"></option><option value="balanced" data-diorama-text="qualityBalanced"></option><option value="high" data-diorama-text="qualityHigh"></option></select></label>
              <label class="frame-rate-control"><span data-diorama-text="frameRate"></span><select class="frame-rate-select"><option value="15">15 fps</option><option value="30" selected>30 fps</option><option value="60">60 fps</option></select></label>
            </div>
          </details>
        </div>
        <p class="diorama-fallback" data-text="dioramaUnavailable" hidden></p>
      </div>
      <div class="diorama-summary-bar" hidden>
        <p class="plan-summary" aria-live="polite"></p>
      </div>
    </div>
    <aside class="diorama-sidebar" data-collapsed>
      <button type="button" class="mobile-editor-toggle" data-diorama-action="toggle-editor" aria-expanded="false" aria-controls="mobile-editor-content" data-diorama-text="editorPanel"></button>
      <div id="mobile-editor-content" class="editor-content">
      <div class="sidebar-room-bar">
        <label for="diorama-room" data-text="dioramaRoom"></label>
        <div class="room-select-row">
          <select id="diorama-room"></select>
          <button type="button" data-diorama-action="focus-room"></button>
        </div>
      </div>
      <div class="edit-tabs" role="tablist">
        <button type="button" role="tab" data-diorama-action="edit-tab" data-edit-tab="objects" data-diorama-text="editTabObjects" aria-selected="true"></button>
        <button type="button" role="tab" data-diorama-action="edit-tab" data-edit-tab="rooms" data-diorama-text="editTabRooms" aria-selected="false"></button>
        <button type="button" role="tab" data-diorama-action="edit-tab" data-edit-tab="residents" data-diorama-text="editTabResidents" aria-selected="false"></button>
        <button type="button" role="tab" data-diorama-action="edit-tab" data-edit-tab="settings" data-diorama-text="editTabSettings" aria-selected="false"></button>
      </div>
      <div class="edit-panel" data-edit-panel="objects">
        <div class="object-history">
          <button type="button" data-diorama-action="undo-move" data-diorama-text="undoMove"></button>
          <button type="button" data-diorama-action="redo-move" data-diorama-text="redoMove"></button>
        </div>
        <form class="plan-placement" hidden>
          <p class="placement-hint"></p>
          <label class="placement-room" hidden><span data-diorama-text="targetRoom"></span><select name="targetRoom"></select></label>
          <label class="placement-snap"><input type="checkbox" name="snap" checked><span data-diorama-text="snapEdges"></span></label>
          <details class="placement-coordinates">
            <summary data-diorama-text="positionCoordinates"></summary>
            <div>
              <label><span data-diorama-text="horizontal"></span><input type="number" name="x" min="10" max="90" required></label>
              <label><span data-diorama-text="vertical"></span><input type="number" name="y" min="10" max="90" required></label>
            </div>
          </details>
          <div class="placement-actions">
            <button class="confirm-placement" type="submit" data-diorama-text="placeObject"></button>
            <button type="button" data-diorama-action="rotate-draft" data-diorama-text="rotateObject" hidden></button>
            <button type="button" data-diorama-action="cancel" data-diorama-text="cancel"></button>
            <button class="danger" type="button" data-diorama-action="remove-placement" data-diorama-text="deleteObject" hidden></button>
          </div>
        </form>
        <form class="opening-placement" hidden>
          <p class="placement-hint" data-diorama-text="placeOpeningHint"></p>
          <p class="opening-status" role="status"></p>
          <div class="opening-selects">
            <label><span data-diorama-text="targetRoom"></span><select name="room"></select></label>
            <label><span data-diorama-text="wallSide"></span><select name="side"></select></label>
            <label><span data-diorama-text="wallSlot"></span><select name="offset"></select></label>
          </div>
          <div class="placement-actions">
            <button class="confirm-placement" type="submit" data-diorama-text="placeObject"></button>
            <button type="button" data-diorama-action="cancel" data-diorama-text="cancel"></button>
            <button class="danger" type="button" data-diorama-action="remove-opening-draft" data-diorama-text="deleteObject" hidden></button>
          </div>
        </form>
        <div class="object-inspector" hidden>
          <div class="inspector-head">
            <span class="object-icon" aria-hidden="true"></span>
            <div class="inspector-title">
              <strong class="object-name"></strong>
              <span class="object-meta"></span>
            </div>
          </div>
          <div class="object-actions">
            <button type="button" data-diorama-action="move-object" data-diorama-text="moveObject"></button>
            <button type="button" data-diorama-action="duplicate-object" data-diorama-text="duplicateObject"></button>
            <button type="button" data-diorama-action="rotate-object" data-diorama-text="rotateObject" hidden></button>
            <button class="danger" type="button" data-diorama-action="delete-object" data-diorama-text="deleteObject"></button>
          </div>
          <form class="object-rename-form" hidden>
            <label><span data-diorama-text="objectCustomName"></span><input name="objectName" maxlength="40"></label>
            <button type="submit" data-diorama-text="saveObjectName"></button>
          </form>
          <form class="furniture-finish-form" hidden>
            <strong data-diorama-text="furnitureFinish"></strong>
            <label><span data-diorama-text="finishColor"></span><select name="color"></select></label>
            <label><span data-diorama-text="finishMaterial"></span><select name="material"></select></label>
            <button type="submit" data-diorama-text="applyFinish"></button>
          </form>
          <div class="inspector-ha-card">
            <div class="inspector-ha-head">
              <span data-diorama-text="haSectionTitle"></span>
              <span class="ha-domain-badge" hidden></span>
            </div>
            <p class="inspector-ha-slot"></p>
            <div class="inspector-ha-actions">
              <button type="button" data-diorama-action="open-more-info" data-diorama-text="openMoreInfo" hidden></button>
              <button type="button" data-diorama-action="link-entity"></button>
              <button type="button" data-diorama-action="unlink-entity" data-diorama-text="haUnlink" hidden></button>
              <button type="button" data-diorama-action="toggle-linked" hidden></button>
            </div>
          </div>
        </div>
        <p class="inspector-empty" data-diorama-text="inspectorEmpty" hidden></p>
        <form class="plan-binding" hidden>
          <label class="binding-domain-row"><span data-diorama-text="haDomain"></span><select name="domain"></select></label>
          <label><span data-diorama-text="searchEntities"></span><input name="search" type="search" autocomplete="off"></label>
          <label><span data-diorama-text="choose"></span><select name="entity"></select></label>
          <p class="binding-details"></p>
          <p class="binding-status" role="status"></p>
          <div class="placement-actions">
            <button type="submit" data-diorama-text="apply"></button>
            <button type="button" data-diorama-action="cancel" data-diorama-text="cancel"></button>
          </div>
        </form>
        <div class="furniture-picker" hidden>
          <div class="furniture-picker-head">
            <strong data-diorama-text="chooseFurniture"></strong>
            <div class="furniture-tabs" role="tablist">
              <button type="button" role="tab" data-diorama-action="picker-tab" data-category="lighting" data-diorama-text="catLighting"></button>
              <button type="button" role="tab" data-diorama-action="picker-tab" data-category="furniture" data-diorama-text="catFurniture"></button>
              <button type="button" role="tab" data-diorama-action="picker-tab" data-category="appliances" data-diorama-text="catAppliances"></button>
              <button type="button" role="tab" data-diorama-action="picker-tab" data-category="props" data-diorama-text="catProps"></button>
              <button type="button" role="tab" data-diorama-action="picker-tab" data-category="openings" data-diorama-text="catOpenings"></button>
            </div>
          </div>
          <div class="furniture-options"></div>
        </div>
        <section class="room-lighting">
          <h2 data-text="ceilingLights"></h2>
          <div class="fixture-switches"></div>
          <p class="no-fixtures" data-text="noFixtures"></p>
          <button class="connect-existing" type="button" data-diorama-action="connect-existing" data-diorama-text="connectExisting"></button>
        </section>
      </div>
      <div class="edit-panel" data-edit-panel="rooms" hidden>
        <div class="plan-navigation">
          <button type="button" data-diorama-action="create-room" data-diorama-text="addRoom"></button>
          <button type="button" data-diorama-action="move-space" data-diorama-text="moveRoom"></button>
        </div>
        <form class="plan-add-room" hidden>
          <label class="room-kind"><span data-diorama-text="roomType"></span><select name="kind"></select></label>
          <div class="room-size-inputs">
            <label><span data-diorama-text="roomWidth"></span><input type="number" name="roomWidth" min="1" max="6" value="3" required></label>
            <label><span data-diorama-text="roomHeight"></span><input type="number" name="roomHeight" min="1" max="6" value="3" required></label>
          </div>
          <label class="room-anchor" hidden><span data-diorama-text="anchorRoom"></span><select name="anchor"></select></label>
          <label><span data-diorama-text="sharedWall"></span><select name="side"></select></label>
          <div class="room-offset" hidden>
            <label for="room-offset" data-diorama-text="wallOffset"></label>
            <div class="offset-buttons">
              <button type="button" data-diorama-action="offset-down" data-offset="-1" data-diorama-label="offsetDown">−</button>
              <input id="room-offset" type="number" name="offset" value="0" required>
              <button type="button" data-diorama-action="offset-up" data-offset="1" data-diorama-label="offsetUp">+</button>
            </div>
          </div>
          <p class="room-preview-status" role="status"></p>
          <div class="placement-actions">
            <button type="submit" data-diorama-text="saveRoom"></button>
            <button type="button" data-diorama-action="cancel" data-diorama-text="cancel"></button>
          </div>
        </form>
        <form class="plan-resize-room">
          <strong data-diorama-text="roomSizeSection"></strong>
          <div class="room-size-inputs">
            <label><span data-diorama-text="roomWidth"></span><input type="number" name="width" min="1" max="6" required></label>
            <label><span data-diorama-text="roomHeight"></span><input type="number" name="height" min="1" max="6" required></label>
          </div>
          <button type="submit" data-diorama-text="resizeRoom"></button>
        </form>
        <form class="plan-rename-room">
          <label><span data-diorama-text="roomName"></span><input name="roomName" maxlength="60" required></label>
          <button type="submit" data-diorama-text="renameRoom"></button>
        </form>
        <form class="room-area-form">
          <label><span data-diorama-text="roomArea"></span><select name="area"></select></label>
          <p class="room-area-status" role="status"></p>
          <div class="room-area-actions"><button type="submit" data-diorama-text="saveArea"></button><button type="button" data-diorama-action="import-area-name" data-diorama-text="importAreaName"></button><button type="button" data-diorama-action="refresh-areas" data-diorama-text="refreshAreas"></button></div>
        </form>
        <form class="room-finish-form">
          <strong data-diorama-text="roomFinishes"></strong>
          <label><span data-diorama-text="wallpaper"></span><select name="wallpaper"></select></label>
          <label><span data-diorama-text="floorFinish"></span><select name="floor"></select></label>
          <button type="submit" data-diorama-text="applyFinish"></button>
        </form>
        <p class="remove-room-reason" role="status"></p>
        <button class="danger remove-room" type="button" data-diorama-action="remove-space" data-diorama-text="removeRoom"></button>
      </div>
      <div class="edit-panel" data-edit-panel="residents" hidden>
        <div class="resident-item mori-card">
          <div class="resident-item-info">
            <span class="resident-swatch" style="background:#98bd5e"></span>
            <div class="resident-item-text">
              <strong data-diorama-text="residentName"></strong>
              <span class="mori-summary"></span>
            </div>
          </div>
          <span class="ha-domain-badge" data-diorama-text="originalResident"></span>
        </div>
        <div class="resident-list"></div>
        <button type="button" data-diorama-action="new-resident" data-diorama-text="addResident"></button>
        <form class="plan-resident-form" hidden>
          <label><span data-diorama-text="residentNameLabel"></span><input name="resName" maxlength="30" required></label>
          <label><span data-diorama-text="residentKindLabel"></span><select name="resKind"></select></label>
          <label><span data-diorama-text="residentRoomLabel"></span><select name="resRoom"></select></label>
          <label><span data-diorama-text="residentColorLabel"></span></label>
          <div class="color-swatches"></div>
          <div class="placement-actions">
            <button type="submit" data-diorama-text="saveResident"></button>
            <button type="button" data-diorama-action="cancel-resident" data-diorama-text="cancel"></button>
          </div>
        </form>
      </div>
      <div class="edit-panel" data-edit-panel="settings" hidden>
        <div class="diorama-source">
          <label for="diorama-source" data-text="weatherSource"></label>
          <select id="diorama-source"></select>
        </div>
      </div>
      </div>
    </aside>
  </section>
`;

const kinds = ["living", "bathroom", "bedroom", "kitchen", "hallway"];
const sides = ["north", "east", "south", "west"];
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
];
const TOGGLEABLE_DOMAINS = new Set([
  "light",
  "switch",
  "fan",
  "humidifier",
  "media_player",
  "cover",
  "lock",
]);
const RESIDENT_KINDS = ["person_casual", "person_cozy", "cat", "dog", "robot", "mori"];
const RESIDENT_COLORS = ["#6c92b8", "#d57a62", "#98bd5e", "#e5a365", "#8a72a8", "#5ea49c"];
const DEFAULT_DOMAIN_BY_KIND = {
  floor_lamp: "light",
  window: "binary_sensor",
  patio_door: "cover",
  entry_door: "lock",
  door: "binary_sensor",
  air_conditioner: "climate",
  air_purifier: "fan",
  tv: "media_player",
  plant: "sensor",
};
const OBJECT_CATEGORIES = {
  lighting: ["ceiling_light", "floor_lamp"],
  furniture: [
    "chair", "bed", "sofa", "desk", "table", "dining_table",
    "bookcase", "dresser", "console", "side_table",
  ],
  appliances: [
    "tv", "fridge", "kitchen_counter", "air_conditioner",
    "air_purifier", "washer", "bathtub",
  ],
  props: ["plant", "rug", "runner_rug"],
  openings: ["window", "patio_door", "entry_door", "door"],
};

const OBJECT_SVG = {
  ceiling_light: '<path d="M12 3v5M6.5 13a5.5 5.5 0 0 1 11 0h-11zM9 16.5l-1 2.5M12 16.5v3M15 16.5l1 2.5"/>',
  chair: '<rect x="5" y="4" width="14" height="8" rx="2"/><rect x="4" y="10" width="16" height="8" rx="2"/><path d="M6 18v2M18 18v2"/>',
  bed: '<rect x="3" y="4" width="18" height="16" rx="2"/><rect x="5" y="6" width="6" height="4" rx="1"/><rect x="13" y="6" width="6" height="4" rx="1"/><path d="M3 12h18"/>',
  table: '<rect x="4" y="6" width="16" height="4" rx="1"/><path d="M6 10v9M18 10v9"/>',
  desk: '<rect x="3" y="8" width="18" height="3" rx="1"/><path d="M5 11v9M19 11v9"/><rect x="12" y="4" width="6" height="4" rx="0.5"/>',
  dining_table: '<ellipse cx="12" cy="11" rx="7" ry="4"/><path d="M12 15v5M8 20h8M3 9v5M21 9v5"/>',
  console: '<rect x="4" y="8" width="16" height="9" rx="1"/><path d="M4 12h16M7 17v3M17 17v3"/>',
  sofa: '<rect x="3" y="7" width="18" height="5" rx="2"/><rect x="2" y="10" width="20" height="7" rx="2"/><path d="M5 17v2M19 17v2"/>',
  bookcase: '<rect x="4" y="3" width="16" height="18" rx="1"/><path d="M4 9h16M4 15h16M9 4v5M14 10v5"/>',
  plant: '<path d="M8 14h8l-1 6H9z"/><path d="M12 14V7M12 10c-3 0-5-2-5-4 3 0 5 1 5 4M12 11c3 0 5-2 5-4-3 0-5 1-5 4"/>',
  floor_lamp: '<path d="M8 4h8l1.5 5h-11zM12 9v11M9 20h6"/>',
  dresser: '<rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M4 10h16M4 15h16M11 7h2M11 12.5h2M11 17.5h2"/>',
  rug: '<rect x="3" y="6" width="18" height="12" rx="2"/><rect x="6" y="9" width="12" height="6" rx="1"/>',
  runner_rug: '<rect x="6" y="3" width="12" height="18" rx="1.5"/><rect x="8.5" y="6" width="7" height="12" rx="1"/>',
  side_table: '<circle cx="12" cy="8" r="5"/><path d="M12 13v7M8 20h8"/>',
  fridge: '<rect x="6" y="3" width="12" height="18" rx="1.5"/><path d="M6 10h12M15 6v2M15 13v4"/>',
  kitchen_counter: '<rect x="3" y="11" width="18" height="9" rx="1"/><path d="M3 11h18M8 5h4v3H8zM16 11V8h2"/>',
  tv: '<rect x="3" y="5" width="18" height="10" rx="1.5"/><path d="M9 18h6M12 15v3"/>',
  air_conditioner: '<rect x="7" y="3" width="10" height="18" rx="1.5"/><path d="M9 7h6M9 10h6M14 16h1"/>',
  air_purifier: '<rect x="7" y="5" width="10" height="15" rx="4"/><path d="M7 14h10M10 8h4"/>',
  washer: '<rect x="4" y="4" width="16" height="16" rx="1.5"/><circle cx="12" cy="13" r="4.2"/><path d="M7 7h10"/>',
  bathtub: '<rect x="3" y="9" width="18" height="8" rx="2"/><path d="M5 17l-1 3M19 17l1 3M6 9V6h2"/>',
  window: '<rect x="4" y="5" width="16" height="14" rx="1"/><path d="M12 5v14M4 12h16"/>',
  patio_door: '<rect x="3" y="3" width="18" height="18" rx="1"/><path d="M12 3v18M9 12h1M14 12h1"/>',
  entry_door: '<rect x="6" y="3" width="12" height="18" rx="1"/><circle cx="15" cy="12" r="1"/>',
  door: '<rect x="6" y="3" width="12" height="18" rx="1"/><path d="M12 12h3"/>',
  lamp: '<path d="M8 5h8l2 6H6zM12 11v8M9 19h6"/>',
};

const hasWeather = (state) => state && !["unknown", "unavailable", ""].includes(state.state);

export function chooseWeather(states, preference) {
  const entities = Object.keys(states ?? {}).filter((id) => id.startsWith("weather.")).sort();
  const id = preference ?? entities.find((candidate) => hasWeather(states[candidate])) ?? entities[0];
  return { entities, id, state: states?.[id] };
}

function options(select, items, preferred) {
  const desired = preferred ?? select.value;
  const sig = JSON.stringify(items);
  if (sig !== select.dataset.items) {
    select.replaceChildren(...items.map(([value, label]) => new Option(label, value)));
    select.dataset.items = sig;
    if (items.some(([value]) => value === desired)) select.value = desired;
  } else if (preferred !== undefined && select.value !== desired) {
    select.value = desired;
  }
}

function furnitureIcon(kind) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("furniture-icon");
  svg.innerHTML = OBJECT_SVG[kind] ?? OBJECT_SVG.chair;
  return svg;
}

function doorKeyOf(door) {
  return `${door.axis},${Number(door.x).toFixed(2)},${Number(door.y).toFixed(2)}`;
}

function validSlotsForKind(world, kind, ignoreTarget = null) {
  if (!world?.spaces?.length || !kind) return [];
  const wallCell = (sp, side, offset) => {
    if (side === "north") return { axis: "horizontal", fixed: sp.y, along: sp.x + offset };
    if (side === "south") return { axis: "horizontal", fixed: sp.y + sp.height, along: sp.x + offset };
    if (side === "west") return { axis: "vertical", fixed: sp.x, along: sp.y + offset };
    return { axis: "vertical", fixed: sp.x + sp.width, along: sp.y + offset };
  };
  const isShared = (cell) => {
    if (cell.axis === "horizontal") {
      return world.spaces.some((s) => s.y + s.height === cell.fixed && cell.along >= s.x && cell.along < s.x + s.width)
        && world.spaces.some((s) => s.y === cell.fixed && cell.along >= s.x && cell.along < s.x + s.width);
    }
    return world.spaces.some((s) => s.x + s.width === cell.fixed && cell.along >= s.y && cell.along < s.y + s.height)
      && world.spaces.some((s) => s.x === cell.fixed && cell.along >= s.y && cell.along < s.y + s.height);
  };
  const isOccupied = (cell) => {
    for (const d of world.doors ?? []) {
      if (ignoreTarget?.doorKey && doorKeyOf(d) === ignoreTarget.doorKey) continue;
      if (d.axis !== cell.axis) continue;
      const df = cell.axis === "horizontal" ? d.y : d.x;
      const da = cell.axis === "horizontal" ? d.x : d.y;
      if (Math.abs(df - cell.fixed) < 0.05 && da > cell.along - 0.01 && da < cell.along + 1.01) return true;
    }
    for (const op of world.openings ?? []) {
      if (ignoreTarget?.openingId && op.id === ignoreTarget.openingId) continue;
      const sp = world.spaces.find((s) => s.id === op.room_id);
      if (!sp) continue;
      const other = wallCell(sp, op.side, op.offset);
      if (other.axis === cell.axis && other.fixed === cell.fixed && other.along === cell.along) return true;
    }
    return false;
  };
  const seen = new Set();
  const slots = [];
  for (const sp of world.spaces) {
    for (const side of sides) {
      const limit = side === "east" || side === "west" ? sp.height : sp.width;
      for (let offset = 0; offset < limit; offset++) {
        const cell = wallCell(sp, side, offset);
        const key = `${cell.axis},${cell.fixed},${cell.along}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const shared = isShared(cell);
        if ((kind === "door") !== shared || isOccupied(cell)) continue;
        slots.push({ room_id: sp.id, side, offset });
      }
    }
  }
  return slots;
}

export class DioramaView {
  constructor(root, { request, listLights, listEntities, listAreas, openLampDialog, onHeadingChange }) {
    this.root = root;
    this.find = (selector) => root.querySelector(selector);
    this.canvas = this.find("canvas");
    this.request = request;
    this.listLights = listLights;
    this.listEntities = listEntities;
    this.listAreas = listAreas;
    this.areas = null;
    this.areaLoading = false;
    this.areaError = false;
    this.areaToken = 0;
    this.openLampDialog = openLampDialog;
    this.onHeadingChange = onHeadingChange;

    this.roomId = "home";
    this.lightId = undefined;
    this.itemId = undefined;
    this.openingId = undefined;
    this.doorSelection = null;
    this.lampSelected = false;
    this.editTab = "objects";
    this.pickerCategory = "lighting";
    this.addKind = null;
    this.resizeRoomId = null;
    this.resizeDims = "";
    this.openingDraftKind = null;
    this.movingOpening = null;
    this.mode = "";
    this.editing = false;
    this.viewingMode = false;
    this.showThoughts = true;
    this.focused = false;
    this.topView = false;
    this.autoCutaway = true;
    this.reasonOpen = false;
    this.showSensors = false;
    this.journalOpen = false;
    this.frameRate = 30;
    try {
      const savedRate = Number(localStorage.getItem("homelife.frameRate"));
      if ([15, 30, 60].includes(savedRate)) this.frameRate = savedRate;
    } catch { /* The default still works when browser storage is unavailable. */ }
    this.quality = "balanced";
    try { const saved = localStorage.getItem("homelife.quality"); if (["low", "balanced", "high"].includes(saved)) this.quality = saved; } catch { /* Use the default. */ }
    this.stageVisible = true;
    this.ambient = new AmbientSound();
    this.overlayCache = null;
    this.journalFilter = "all";
    this.journalDate = "";
    this.journalResident = "";
    this.editingResidentId = null;
    this.residentColor = RESIDENT_COLORS[0];
    this.undoMoves = [];
    this.redoMoves = [];
    this.selectedResidentId = "mori";
    this.residentCardOpen = false;
    this.portraitButtons = new Map();
    this.draft = null;
    this.preview = null;
    this.liveEntityTarget = null;
    this.sensorPills = new Map();

    this.roomSelect = this.find("#diorama-room");
    this.source = this.find("#diorama-source");
    this.hintEl = this.find(".diorama-hint");
    this.roomBadgeEl = this.find(".diorama-room-badge");
    this.bookReasonEl = this.find(".diorama-book-reason");
    this.entityBadgeEl = this.find(".diorama-entity-badge");
    this.thoughtEl = this.find(".diorama-thought");
    this.sensorLayerEl = this.find(".diorama-sensor-layer");
    this.journalDrawerEl = this.find(".diorama-journal-drawer");
    this.liveStatusEl = this.find(".diorama-live-status");
    this.fallbackEl = this.find(".diorama-fallback");

    this.source.addEventListener("change", () =>
      this.request("set_weather_source", { entity_id: this.source.value || null }),
    );
    this.roomSelect.addEventListener("change", () => this.selectRoom(this.roomSelect.value));
    const qualitySelect = this.find(".quality-select");
    qualitySelect.value = this.quality;
    qualitySelect.addEventListener("change", () => {
      this.quality = ["low", "balanced", "high"].includes(qualitySelect.value) ? qualitySelect.value : "balanced";
      try { localStorage.setItem("homelife.quality", this.quality); } catch { /* Keep session preference. */ }
      this.renderer?.setQuality(this.quality);
      this.wake();
    });
    const frameRateSelect = this.find(".frame-rate-select");
    frameRateSelect.value = String(this.frameRate);
    frameRateSelect.addEventListener("change", () => {
      this.frameRate = [15, 30, 60].includes(Number(frameRateSelect.value)) ? Number(frameRateSelect.value) : 30;
      try { localStorage.setItem("homelife.frameRate", String(this.frameRate)); } catch { /* Keep the session preference. */ }
      this.lastRenderTime = undefined;
      this.wake();
    });
    this.find(".journal-filter-select").addEventListener("change", (event) => {
      this.journalFilter = event.target.value;
      this.refreshJournalDrawer();
    });
    this.find(".journal-resident-select").addEventListener("change", (event) => {
      this.journalResident = event.target.value;
      this.refreshJournalDrawer();
    });
    this.find(".journal-date").addEventListener("change", (event) => {
      this.journalDate = event.target.value;
      this.refreshJournalDrawer();
    });
    this.find(".plan-add-room").addEventListener("submit", (event) => void this.addRoom(event));
    this.find(".plan-add-room").addEventListener("change", (event) => {
      if (event.target.name === "anchor") this.moveAnchor = event.target.value;
      if (event.target.name === "kind" && this.world?.room_sizes?.[event.target.value]) {
        const [w, h] = this.world.room_sizes[event.target.value];
        const form = event.currentTarget;
        form.elements.roomWidth.value = w;
        form.elements.roomHeight.value = h;
        this.addKind = event.target.value;
      }
      this.refresh();
    });
    this.find(".plan-add-room").addEventListener("input", () => this.refresh());
    this.find(".plan-resize-room").addEventListener("submit", (event) => void this.resizeRoom(event));
    this.find(".plan-resize-room").addEventListener("input", () => this.syncResizeButton());
    this.find(".plan-rename-room").addEventListener("submit", async (event) => {
      event.preventDefault();
      const name = event.currentTarget.elements.roomName.value.trim();
      if (name && (await this.request("rename_space", { room_id: this.roomId, name }))) this.refresh();
    });
    this.find(".room-area-form [name=area]").addEventListener("change", () => {
      const space = this.world?.spaces.find((item) => item.id === this.roomId);
      if (space) this.refreshRoomArea(space);
    });
    this.find(".room-area-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      await this.request("set_room_area", { room_id: this.roomId, area_id: event.currentTarget.elements.area.value || null });
    });
    this.find(".room-finish-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const { wallpaper, floor } = event.currentTarget.elements;
      await this.request("set_room_finishes", { room_id: this.roomId, wallpaper: wallpaper.value, floor: floor.value });
    });
    this.find(".furniture-finish-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const item = this.furniture;
      if (!item) return;
      const { color, material } = event.currentTarget.elements;
      await this.request("set_furniture_finish", { item_id: item.id, color: color.value, material: material.value });
    });
    const placement = this.find(".plan-placement");
    placement.addEventListener("change", (event) => {
      if (event.target.name === "targetRoom" && this.draft) {
        this.setDraftRoom(event.target.value);
      }
    });
    placement.addEventListener("input", () => {
      const { x, y } = placement.elements;
      if (x.validity.valid && y.validity.valid) this.setDraft(x.valueAsNumber, y.valueAsNumber, false);
    });
    placement.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.confirmPlacement();
    });
    const openingForm = this.find(".opening-placement");
    openingForm.addEventListener("change", () => this.syncOpeningSelects());
    openingForm.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.confirmOpeningPlacement();
    });
    this.find(".plan-binding").addEventListener("submit", (event) => void this.bindFixture(event));
    this.find(".plan-binding [name=domain]").addEventListener("change", () => this.updateBindingOptions());
    this.find(".plan-binding [name=search]").addEventListener("input", () => this.updateBindingOptions());
    this.find(".plan-binding [name=entity]").addEventListener("change", () => this.updateBindingStatus());
    this.find(".object-rename-form").addEventListener("submit", (event) => void this.renameSelectedObject(event));
    this.find(".plan-resident-form").addEventListener("submit", (event) => void this.saveResident(event));
    root.addEventListener("click", (event) => void this.clicked(event));
    root.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      const camera = this.find(".camera-settings");
      if (camera.open && camera.contains(event.target)) {
        camera.open = false;
        camera.querySelector("summary").focus();
        event.preventDefault();
      } else if (this.residentCardOpen && this.find(".live-residents").contains(event.target)) {
        this.residentCardOpen = false;
        this.refreshLiveResident();
        this.portraitButtons.get(this.selectedResidentId)?.focus();
        this.overlayCache = null;
        this.wake();
        event.preventDefault();
      }
    });

    this._initCanvasInput();

    this.resize = new ResizeObserver(() => {
      this.renderer?.resize();
      this.overlayCache = null;
      this.wake();
    });
    this.stageObserver = typeof IntersectionObserver === "function"
      ? new IntersectionObserver((entries) => {
          this.stageVisible = entries[0]?.isIntersecting ?? false;
          void this.ambient.setVisible(this.stageVisible && !document.hidden && !this.root.hidden).catch(() => {});
          if (this.stageVisible) this.wake();
          else this.stop();
        })
      : null;
    this.reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
    this.onMotionChange = () => this.wake();
    this.renderFrame = this.renderFrame.bind(this);
    this.onVisibilityChange = () => {
      void this.ambient.setVisible(!document.hidden && this.stageVisible && !this.root.hidden).catch(() => {});
      if (document.hidden) { this.resetGesture?.(); this.stop(); }
      else if (!this.root.hidden) this.wake();
    };
    this.weather = weatherScene();
    this.rendererFailed = false;
    this.contextLost = false;
    this.copy = undefined;
    this.selectedRoomLabel = "";
  }

  _initCanvasInput() {
    const pointers = new Map();
    let pinchDist = 0;
    let hadPinch = false;
    let draggingDraft = false;
    let dragCandidate = null;
    let movedDist = 0;
    let hintFaded = false;
    const press = createLongPress(({ hit, entityId }) => {
      if (!this.editing && !this.viewingMode && !this.pending && this.live
          && linkedEntityForHit(hit, this.room, this.world) === entityId) {
        this.openMoreInfo(entityId);
      }
    });
    this.cancelLongPress = () => press.cancel();
    this.resetGesture = () => {
      press.cancel(); pointers.clear(); pinchDist = 0; hadPinch = false;
      draggingDraft = false; dragCandidate = null; movedDist = 0;
      this.canvas.classList.remove("is-dragging");
    };

    const pointerDistance = () => {
      const [a, b] = [...pointers.values()];
      return a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
    };

    const fadeHint = () => {
      if (!hintFaded) {
        hintFaded = true;
        this.hintEl?.classList.add("is-faded");
      }
    };

    this.canvas.addEventListener("pointerdown", (event) => {
      if (!this.renderer || event.button !== 0) return;
      if (pointers.size === 0) {
        movedDist = 0;
        hadPinch = false;
        draggingDraft = false;
        dragCandidate = null;
        press.start(null);
        if (!this.pending) {
          const hit = this.renderer.pickAt(event.clientX, event.clientY);
          const entityId = !this.editing && !this.viewingMode && this.live ? linkedEntityForHit(hit, this.room, this.world) : null;
          if (entityId) press.start({ hit, entityId });
          if (this.draft && hit?.type === "draft") draggingDraft = true;
          else if (canStartFurnitureDrag({ editing: this.editing, pending: this.pending, draft: this.draft, openingDraft: this.openingDraftKind, hit })) dragCandidate = hit;
        }
      } else {
        press.cancel();
        draggingDraft = false;
        dragCandidate = null;
      }
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 2) {
        pinchDist = pointerDistance();
        hadPinch = true;
      }
      this.canvas.classList.add("is-dragging");
      try {
        this.canvas.setPointerCapture(event.pointerId);
      } catch {
        // Ignore synthetic events without an active pointerId
      }
    });

    this.canvas.addEventListener("pointermove", (event) => {
      const prev = pointers.get(event.pointerId);
      if (!prev || !this.renderer) return;
      const dx = event.clientX - prev.x;
      const dy = event.clientY - prev.y;
      prev.x = event.clientX;
      prev.y = event.clientY;
      if (pointers.size === 1 && !hadPinch) {
        movedDist += Math.hypot(dx, dy);
        press.move(movedDist);
        if (press.fired) return;
        if (dragCandidate && movedDist >= 6) {
          const item = this.world?.furniture?.find((entry) => entry.id === dragCandidate.id);
          if (item) {
            this.editTab = "objects";
            this.selectRoom(dragCandidate.roomId, undefined, item.id);
            this.beginPlacement("move-furniture", item.kind);
            draggingDraft = true;
          }
          dragCandidate = null;
        }
        if (draggingDraft && this.draft) {
          const ptAny = this.renderer.floorPointAtAny(event.clientX, event.clientY);
          if (ptAny) {
            if (ptAny.roomId !== this.draft.roomId) this.setDraftRoom(ptAny.roomId, false);
            this.setDraft(ptAny.x, ptAny.y);
            this.wake();
            return;
          }
          const pt = this.renderer.floorPointAt(event.clientX, event.clientY, this.draft.roomId);
          if (pt) {
            this.setDraft(pt.x, pt.y);
            this.wake();
          }
          return;
        }
        this.renderer.orbit(dx, dy);
        this.syncCameraFlags();
        this.wake();
        if (movedDist > 12) fadeHint();
      } else if (pointers.size >= 2) {
        draggingDraft = false;
        const nextDist = pointerDistance();
        if (pinchDist > 0 && nextDist > 0) {
          this.renderer.zoom((pinchDist - nextDist) * 4.5);
          this.wake();
          fadeHint();
        }
        pinchDist = nextDist;
        hadPinch = true;
      }
    });

    const endDrag = (event, cancelled = false) => {
      const existed = pointers.delete(event.pointerId);
      const held = pointers.size === 0 ? press.finish() : false;
      if (cancelled) press.cancel();
      if (pointers.size < 2) pinchDist = 0;
      if (pointers.size === 0) {
        this.canvas.classList.remove("is-dragging");
        const wasDraftDrag = draggingDraft;
        draggingDraft = false;
        dragCandidate = null;
        if (!cancelled && !held && existed && !hadPinch && !wasDraftDrag && movedDist < 6 && this.renderer) {
          this.handleCanvasTap(event.clientX, event.clientY);
        }
        hadPinch = false;
      }
    };
    this.canvas.addEventListener("pointerup", (event) => endDrag(event, false));
    this.canvas.addEventListener("pointercancel", (event) => endDrag(event, true));
    this.canvas.addEventListener("lostpointercapture", (event) => { if (pointers.has(event.pointerId)) endDrag(event, true); });

    this.canvas.addEventListener("contextmenu", (event) => { if (!this.editing) event.preventDefault(); });
    this.canvas.addEventListener("dblclick", (event) => {
      if (this.draft || this.mode === "move-space" || this.pending) return;
      const id = this.renderer?.roomAt(event.clientX, event.clientY);
      if (id) {
        this.selectRoom(id);
        this.focusRoomView(id);
      }
    });

    this.canvas.addEventListener(
      "wheel",
      (event) => {
        if (!this.renderer) return;
        event.preventDefault();
        this.renderer.zoom(event.deltaY);
        this.wake();
      },
      { passive: false },
    );

    this.canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      this.contextLost = true;
      this.resetGesture();
      this.stop();
      if (this.fallbackEl) { this.fallbackEl.textContent = this.copy?.contextLost ?? ""; this.fallbackEl.hidden = false; }
    });

    this.canvas.addEventListener("webglcontextrestored", () => {
      queueMicrotask(() => {
        if (!this.contextLost) return;
        this.contextLost = false;
        this.signature = undefined;
        this.condition = undefined;
        this.season = undefined;
        this.restoreCamera = true;
        if (!this.root.isConnected || this.root.hidden) return;
        const renderer = this.ensureRenderer();
        if (renderer && this.room?.apartment) {
          renderer.setRoom(this.room, {
            roomId: this.roomId,
            lightId: this.lightId,
            itemId: this.itemId,
            openingId: this.openingId,
            doorKey: this.doorSelection?.key ?? null,
            lampSelected: this.lampSelected,
          });
          renderer.setSeason(this.room.season);
          this.season = this.room.season;
          renderer.setEditMode(this.editing);
          if (this.focused) renderer.focusRoom(this.roomId);
          if (this.topView) renderer.setTopView(true);
          this.restoreCamera = false;
          renderer.setDraft(this.draft ? { ...this.draft, size: this.draftSize(this.draft) } : null);
          renderer.setOpeningDraft(this.openingDraftKind, this.movingOpening);
          renderer.setRoomPreview(this.preview && !this.preview.occupied ? this.preview : null);
          renderer.setWeather(this.weather);
          if (this.fallbackEl) this.fallbackEl.hidden = true;
          this.wake();
        }
      });
    });
  }

  handleCanvasTap(clientX, clientY) {
    if (!this.renderer || this.pending || this.viewingMode) return;
    if (this.openingDraftKind) {
      const hit = this.renderer.pickAt(clientX, clientY);
      if (hit?.type === "wall_slot") {
        void this.placeOpeningAt(hit.roomId, hit.side, hit.offset, hit.kind);
      }
      return;
    }
    if (this.draft) {
      const ptAny = this.renderer.floorPointAtAny(clientX, clientY);
      if (ptAny) {
        if (ptAny.roomId !== this.draft.roomId) this.setDraftRoom(ptAny.roomId, false);
        this.setDraft(ptAny.x, ptAny.y);
        this.wake();
        return;
      }
      const pt = this.renderer.floorPointAt(clientX, clientY, this.draft.roomId);
      if (pt) {
        this.setDraft(pt.x, pt.y);
        this.wake();
      }
      return;
    }
    const hit = this.renderer.pickAt(clientX, clientY);
    if (!hit) {
      if (!this.editing && this.liveEntityTarget) {
        this.liveEntityTarget = null;
        this.updateEntityBadge();
      }
      return;
    }
    if (hit.type === "book") {
      if (this.roomId !== this.room?.id) this.selectRoom(this.room.id);
      if (this.room?.book?.trace) {
        this.reasonOpen = !this.reasonOpen;
        this.refresh();
      }
      return;
    }
    if (!this.editing) {
      if (hit.type === "lamp") {
        const lampRoomId = this.room?.lamp?.room_id || this.room?.id;
        if (lampRoomId && this.roomId !== lampRoomId) this.selectRoom(lampRoomId);
        this.liveEntityTarget = null;
        this.updateEntityBadge();
        void this.toggleLamp();
        return;
      }
      if (hit.type === "fixture") {
        const light = this.world?.lights.find(({ id }) => id === hit.id);
        this.selectRoom(hit.roomId);
        this.liveEntityTarget = null;
        this.updateEntityBadge();
        if (light && light.state !== "unavailable") {
          void this.request("set_fixture", {
            light_id: light.id,
            entity_id: light.entity_id,
            on: light.state === "off",
          });
        }
        return;
      }
      if (hit.type === "opening" || hit.type === "furniture") {
        this.selectRoom(hit.roomId);
        const key = `${hit.type}:${hit.id}`;
        const binding = this.world?.bindings?.[key];
        if (binding) {
          this.liveEntityTarget = { type: hit.type, id: hit.id, key };
          this.updateEntityBadge();
          if (TOGGLEABLE_DOMAINS.has(binding.domain) && !["unavailable", "unknown"].includes(binding.state)) {
            void this.request("toggle_object", { target_type: hit.type, target_id: hit.id });
          }
        } else {
          this.liveEntityTarget = null;
          this.updateEntityBadge();
        }
        return;
      }
      this.liveEntityTarget = null;
      this.updateEntityBadge();
      if (hit.type === "resident") {
        if (hit.roomId) this.selectRoom(hit.roomId);
        this.selectedResidentId = hit.isMori ? "mori" : hit.id;
        this.residentCardOpen = true;
        this.refreshLiveResident();
        this.liveEntityTarget = { type: "resident", id: hit.id, isMori: hit.isMori };
        this.updateEntityBadge();
        return;
      }
      if (hit.type === "door") {
        const targetRoom = hit.rooms.includes(this.roomId) ? this.roomId : hit.rooms[0];
        this.selectRoom(targetRoom);
        return;
      }
      if (hit.type === "room") {
        this.selectRoom(hit.roomId);
      }
      return;
    }
    if (hit.type === "resident") {
      if (hit.isMori) {
        this.preserveScroll(() => {
          this.editTab = "residents";
          this.selectRoom(hit.roomId || this.room?.id);
        });
      } else {
        const member = this.world?.residents?.find((r) => r.id === hit.id);
        if (member) {
          this.preserveScroll(() => {
            this.editTab = "residents";
            this.selectRoom(hit.roomId || member.current_room_id || this.room?.id);
            this.openResidentForm(member);
          });
        }
      }
      return;
    }
    if (hit.type === "lamp") {
      this.preserveScroll(() => {
        this.editTab = "objects";
        this.selectRoom(hit.roomId || this.room?.lamp?.room_id || this.room?.id, undefined, undefined, undefined, null, true);
      });
      return;
    }
    if (hit.type === "opening") {
      this.preserveScroll(() => {
        this.editTab = "objects";
        this.selectRoom(hit.roomId, undefined, undefined, hit.id, null, false);
      });
      return;
    }
    if (hit.type === "door") {
      const targetRoom = hit.rooms.includes(this.roomId) ? this.roomId : hit.rooms[0];
      this.preserveScroll(() => {
        this.editTab = "objects";
        this.selectRoom(targetRoom, undefined, undefined, undefined, hit, false);
      });
      return;
    }
    if (hit.type === "fixture") {
      this.preserveScroll(() => {
        this.editTab = "objects";
        this.selectRoom(hit.roomId, hit.id, undefined, undefined, null, false);
      });
      return;
    }
    if (hit.type === "furniture") {
      this.preserveScroll(() => {
        this.editTab = "objects";
        this.selectRoom(hit.roomId, undefined, hit.id, undefined, null, false);
      });
      return;
    }
    if (hit.type === "room") {
      if (this.mode === "move-space" && hit.roomId !== this.roomId) {
        this.moveAnchor = hit.roomId;
        this.refresh();
      } else if (this.mode !== "move-space") {
        this.selectRoom(hit.roomId);
      }
    }
  }

  ensureRenderer() {
    if (this.renderer || this.rendererFailed || this.root.hidden || this.contextLost) return this.renderer;
    try {
      this.renderer = new Diorama3DRenderer(this.canvas);
      this.renderer.setQuality(this.quality);
      this.renderer.setAutoCutaway(this.autoCutaway);
      this.renderer.resize();
      if (this.fallbackEl) this.fallbackEl.hidden = true;
    } catch {
      this.rendererFailed = true;
      if (this.fallbackEl) {
        if (!this.fallbackEl.textContent && this.copy?.dioramaUnavailable) {
          this.fallbackEl.textContent = this.copy.dioramaUnavailable;
        }
        this.fallbackEl.hidden = false;
      }
      if (this.roomBadgeEl) this.roomBadgeEl.hidden = true;
      if (this.bookReasonEl) this.bookReasonEl.hidden = true;
      if (this.liveStatusEl) this.liveStatusEl.hidden = true;
    }
    this.root.toggleAttribute("data-fallback", this.rendererFailed);
    return this.renderer;
  }

  connect() {
    this.resize.observe(this.canvas);
    this.stageObserver?.observe(this.canvas);
    document.addEventListener("visibilitychange", this.onVisibilityChange);
    this.reducedMotion.addEventListener("change", this.onMotionChange);
  }

  disconnect() {
    this.resetGesture?.();
    void this.ambient.dispose().catch(() => {});
    const ambientButton = this.find('[data-diorama-action="ambient-sound"]');
    ambientButton?.setAttribute("aria-pressed", "false");
    if (ambientButton && this.copy) ambientButton.textContent = this.copy.ambientEnable;
    this.areaToken++;
    this.areaLoading = false;
    this.resize.disconnect();
    this.stageObserver?.disconnect();
    document.removeEventListener("visibilitychange", this.onVisibilityChange);
    this.reducedMotion.removeEventListener("change", this.onMotionChange);
    this.stop();
    this.renderer?.dispose();
    this.renderer = undefined;
    this.room = undefined;
    this.world = undefined;
    this.signature = undefined;
    this.condition = undefined;
    this.rendererFailed = false;
    this.contextLost = false;
    this.season = undefined;
  }

  stop() {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
    this.prevTime = undefined;
    this.lastRenderTime = undefined;
  }

  wake() {
    if (
      this.root.hidden || document.hidden || !this.stageVisible || this.contextLost
      || !this.renderer || this.frame !== undefined
    ) return;
    this.frame = requestAnimationFrame(this.renderFrame);
  }

  get opening() {
    return this.world?.openings?.find((op) => op.id === this.openingId);
  }

  get fixture() {
    return this.world?.lights.find((light) => light.id === this.lightId);
  }

  get furniture() {
    return this.world?.furniture?.find((item) => item.id === this.itemId);
  }

  openingName(kind) {
    return this.copy[`opening_${kind}`] ?? kind;
  }

  roomName(space, world = this.world, copy = this.copy) {
    if (!space) return copy?.homeLayout ?? "";
    if (space.name) return space.name;
    const rooms = world?.spaces?.filter((room) => room.kind === space.kind) ?? [];
    const index = rooms.findIndex((room) => room.id === space.id);
    return index > 0 ? `${copy[space.kind]} ${index + 1}` : copy[space.kind];
  }

  furnitureName(kind) {
    return this.copy[`furniture_${kind}`] ?? kind;
  }

  headingTitle() {
    if (!this.copy) return "";
    if (this.focused && this.world) {
      const space = this.world.spaces.find(({ id }) => id === this.roomId);
      if (space) return space.id === this.room?.id ? (space.name || this.copy.myRoom) : this.roomName(space);
    }
    return this.copy.homeLayout;
  }

  draftSize(draft) {
    return draft?.kind ? this.world?.furniture_sizes?.[draft.kind] : undefined;
  }

  preserveScroll(fn) {
    const scroller = this.root.closest(".room-content");
    const top = scroller?.scrollTop;
    fn();
    if (scroller && top != null) {
      scroller.scrollTop = top;
      requestAnimationFrame(() => {
        if (scroller.isConnected) {
          const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
          scroller.scrollTop = Math.min(top, max);
        }
      });
    }
  }

  setEditing(editing) {
    this.editing = Boolean(editing);
    if (this.editing) void this.loadAreas();
    if (this.editing) this.viewingMode = false;
    this.renderer?.setEditMode(this.editing);
    this.liveEntityTarget = null;
    if (this.editing) this.journalOpen = false;
    this.updateEntityBadge();
    if (!this.editing) {
      this.editTab = "objects";
      this.mode = "";
      this.lightId = undefined;
      this.itemId = undefined;
      this.openingId = undefined;
      this.doorSelection = null;
      this.lampSelected = false;
      this.movingOpening = null;
      this.editingResidentId = null;
      this.cancelPlacement(false);
      this.cancelOpeningPlacement(false);
    }
    this.preserveScroll(() => this.refresh());
    requestAnimationFrame(() => {
      this.renderer?.resize();
      this.wake();
    });
  }

  focusRoomView(roomId = this.roomId) {
    this.focused = true;
    this.topView = false;
    this.renderer?.focusRoom(roomId);
    this.refresh();
    this.wake();
    this.onHeadingChange?.();
  }

  showWholeHomeView() {
    this.focused = false;
    this.topView = false;
    this.renderer?.showWholeHome();
    this.refresh();
    this.wake();
    this.onHeadingChange?.();
  }

  syncCameraFlags() {
    if (!this.renderer) return;
    const nextTop = Boolean(this.renderer.isTopView);
    if (nextTop !== this.topView) {
      this.topView = nextTop;
      const btn = this.find('[data-diorama-action="top-view"]');
      if (btn) {
        btn.setAttribute("aria-pressed", String(this.topView));
        if (this.copy) btn.textContent = this.copy[this.topView ? "frontView" : "topView"];
      }
    }
  }

  update(room, hass, copy, live, pending) {
    this.copy = copy;
    this.live = live;
    this.pending = pending || !live;

    const renderer = this.ensureRenderer();
    if (renderer && this.season !== room?.season) { this.season = room?.season; renderer.setSeason(this.season); }
    const world = room?.apartment;

    if (room !== this.room || (world && renderer && !this.signature)) {
      this.room = room;
      this.world = world;
      if (world && !world.spaces.some(({ id }) => id === this.roomId)) {
        this.roomId = world.spaces[0]?.id ?? "home";
      }
      const signature = world
        ? JSON.stringify([
            world.spaces, world.doors, world.openings, world.furniture, world.furniture_sizes,
            world.lights, world.bindings, world.rotations, world.labels,
            room.lamp, room.chair, room.resident.position, room.resident.activity,
            room.resident.sleepy, room.resident.visit?.phase, room.resident.visit?.room_id,
            room.book.trace?.location, room.book.trace?.at, room.tutorial,
          ])
        : "";
      if (signature !== this.signature) {
        this.signature = signature;
        if (world && renderer) {
          renderer.setRoom(room, {
            roomId: this.roomId,
            lightId: this.lightId,
            itemId: this.itemId,
            openingId: this.openingId,
            doorKey: this.doorSelection?.key ?? null,
            lampSelected: this.lampSelected,
          });
          if (this.restoreCamera) {
            if (this.focused) renderer.focusRoom(this.roomId);
            if (this.topView) renderer.setTopView(true);
            this.restoreCamera = false;
          }
        }
      } else if (world && renderer) {
        renderer.setResidents(room);
      }
    }

    const preference = room?.weather_entity_id;
    const { entities, id, state } = chooseWeather(hass?.states, preference);
    const condition = live && hasWeather(state) ? state.state : undefined;
    const temperature = condition ? state.attributes?.temperature : undefined;
    const unit = state?.attributes?.temperature_unit ?? hass?.config?.unit_system?.temperature ?? "";
    const weather = weatherScene(condition);
    if (condition !== this.condition) {
      this.weather = weather;
      this.condition = condition;
      renderer?.setWeather(weather);
    }
    this.root.dataset.sky = weather.sky;
    this.root.dataset.condition = condition ?? "unavailable";

    const status = condition
      ? copy.weatherConditions[condition] ?? condition
      : entities.length || preference ? copy.weatherUnavailable : copy.weatherMissing;
    const summary = [status, Number.isFinite(temperature) ? `${temperature}${unit}` : ""].filter(Boolean).join(" · ");
    this.setText(".weather-current", condition ? summary : copy.weatherCompact);
    this.find(".diorama-weather").setAttribute("aria-label", summary);
    this.setText(".weather-place", state?.attributes?.friendly_name ?? id ?? "");

    const choices = entities.map((key) => [key, hass.states[key].attributes?.friendly_name || key]);
    if (preference && !entities.includes(preference)) choices.push([preference, preference]);
    options(this.source, [["", copy.weatherAutomatic], ...choices], preference);
    this.source.disabled = !room || !live || pending || (!entities.length && !preference);

    this.refresh();

    if (renderer) {
      renderer.resize();
      this.wake();
    }
  }

  refresh() {
    if (!this.copy) return;
    this.overlayCache = null;
    const { copy, world, room } = this;
    if (this.draft && this.mode !== this.draft.mode) {
      this.draft = null;
      this.renderer?.setDraft(null);
      this.renderer?.exitPlacementCamera();
    }

    if (this._lastCopy !== copy) {
      this._lastCopy = copy;
      this.root.querySelectorAll("[data-diorama-text]").forEach((node) => {
        node.textContent = copy[node.dataset.dioramaText];
      });
      this.find('[data-diorama-action="ambient-sound"]').textContent = copy[this.ambient.enabled ? "ambientMute" : "ambientEnable"];
      this.find(".quality-select").setAttribute("aria-label", copy.graphicsQuality);
      this.find(".frame-rate-select").setAttribute("aria-label", copy.frameRate);
      this.root.querySelectorAll("[data-diorama-title]").forEach((node) => {
        node.title = copy[node.dataset.dioramaTitle];
      });
      this.root.querySelectorAll("[data-diorama-label]").forEach((node) => {
        node.setAttribute("aria-label", copy[node.dataset.dioramaLabel]);
      });
    }

    if (!world || !room) {
      this.roomSelect.disabled = true;
      return;
    }

    if (world.spaces.some(({ id }) => id === this.nextRoomId)) {
      this.roomId = this.nextRoomId;
      this.nextRoomId = null;
    }
    if (world.lights.some(({ id }) => id === this.nextLightId)) {
      this.lightId = this.nextLightId;
      this.nextLightId = null;
    }
    const selected = world.spaces.find((space) => space.id === this.roomId) ?? world.spaces[0];
    this.roomId = selected.id;
    const fixtures = world.lights.filter((light) => light.room_id === selected.id);
    if (!fixtures.some(({ id }) => id === this.lightId)) this.lightId = undefined;
    if (world.furniture?.some(({ id }) => id === this.nextItemId)) {
      this.itemId = this.nextItemId;
      this.nextItemId = null;
    }
    if (this.furniture?.room_id !== selected.id && (!this.draft || this.draft.objectId !== this.itemId)) {
      this.itemId = undefined;
    }
    if (!world.openings?.some(({ id }) => id === this.openingId)) this.openingId = undefined;
    if (this.doorSelection && !world.doors?.some((d) => d.axis === this.doorSelection.axis && Math.abs(d.x - this.doorSelection.x) < 0.05 && Math.abs(d.y - this.doorSelection.y) < 0.05)) {
      this.doorSelection = null;
    }
    if (this.lampSelected && (room.lamp?.hidden || ((room.lamp?.room_id || room.id) !== selected.id && (!this.draft || this.draft.targetType !== "lamp")))) {
      this.lampSelected = false;
    }

    if (this.draft && !this.draftTargetIsCurrent()) {
      this.draft = null;
      this.mode = "";
      this.renderer?.setDraft(null);
      this.renderer?.exitPlacementCamera();
    }
    if (this.openingDraftKind && !["add-opening", "move-opening"].includes(this.mode)) {
      this.openingDraftKind = null;
      this.movingOpening = null;
      this.renderer?.setOpeningDraft(null);
    }
    if (["bind", "connect-existing", "bind-object", "bind-lamp"].includes(this.mode) && !this.bindingTargetIsCurrent()) {
      this.bindingToken = (this.bindingToken ?? 0) + 1;
      this.loadingBindings = false;
      this.bindingLights = null;
      this.bindingTarget = null;
      this.mode = "";
    }

    // Top-level room controls
    options(
      this.roomSelect,
      world.spaces.map((space) => [space.id, this.roomName(space, world, copy)]),
      this.roomId,
    );
    this.roomSelect.disabled = false;
    this.updateSelectedRoomLabel();
    this.renderer?.setSelection({
      roomId: this.roomId,
      lightId: this.lightId,
      itemId: this.itemId,
      openingId: this.openingId,
      doorKey: this.doorSelection?.key ?? null,
      lampSelected: this.lampSelected,
    });

    const focusBtn = this.find('[data-diorama-action="focus-room"]');
    focusBtn.textContent = copy[this.focused ? "wholeHome" : "focusRoom"];
    focusBtn.disabled = false;
    focusBtn.setAttribute("aria-pressed", String(this.focused));

    const topBtn = this.find('[data-diorama-action="top-view"]');
    topBtn.textContent = copy[this.topView ? "frontView" : "topView"];
    topBtn.setAttribute("aria-pressed", String(this.topView));
    topBtn.disabled = !this.renderer;
    const wholeBtn = this.find('[data-diorama-action="whole-home"]');
    wholeBtn.hidden = !this.focused;
    wholeBtn.disabled = !this.renderer;
    this.find('[data-diorama-action="reset-view"]').disabled = !this.renderer;

    // Room lighting switches
    if (this.hintEl) {
      this.hintEl.hidden = !this.editing;
      if (this.editing) this.hintEl.textContent = copy.dioramaEditHint;
    }
    const switches = this.find(".fixture-switches");
    this.find(".no-fixtures").hidden = fixtures.length > 0;
    const switchSig = JSON.stringify([
      this.editing,
      this.editing ? (this.lightId ?? null) : null,
      copy.ceilingLight,
      fixtures.map((l, i) => [l.id, l.name ?? `${copy.ceilingLight} ${i + 1}`, l.state]),
    ]);
    if (switches.dataset.sig !== switchSig) {
      switches.dataset.sig = switchSig;
      switches.replaceChildren(
        ...fixtures.map((light, index) => {
          const name = light.name ?? `${copy.ceilingLight} ${index + 1}`;
          const status = copy[light.state];
          const btn = document.createElement("button");
          btn.type = "button";
          btn.dataset.dioramaAction = "toggle-fixture";
          btn.dataset.lightId = light.id;
          btn.dataset.state = light.state;
          btn.disabled = !this.editing && light.state === "unavailable";
          btn.setAttribute("aria-pressed", String(light.state === "on"));
          if (this.editing && light.id === this.lightId) btn.setAttribute("aria-current", "true");
          btn.textContent = `${name} · ${status}`;
          return btn;
        }),
      );
    }

    // Summary line
    const litCount = world.spaces.filter((space) => space.lit).length;
    const linkedRooms = new Set(world.lights.filter((l) => l.entity_id).map((l) => l.room_id));
    if (room.lamp.entity_id) linkedRooms.add(room.id);
    const disconnected = new Set(
      world.lights.filter((l) => l.entity_id && l.state === "unavailable").map((l) => l.entity_id),
    );
    if (room.lamp.entity_id && room.lamp.state === "unavailable") disconnected.add(room.lamp.entity_id);
    this.find(".plan-summary").textContent = [
      `${copy.litRooms} ${litCount}`,
      `${copy.linkedRooms} ${linkedRooms.size}`,
      ...(disconnected.size ? [`${copy.unavailable} ${disconnected.size}`] : []),
    ].join("   ·   ");

    // Sidebar tabs, summary bar, and Live-mode chrome declutter
    const showChrome = this.editing || this.rendererFailed;
    this.find(".diorama-sidebar").hidden = !showChrome;
    this.find(".diorama-summary-bar").hidden = !showChrome;
    this.root.toggleAttribute("data-editing", this.editing);
    this.root.toggleAttribute("data-viewing", this.viewingMode);
    const viewingToggle = this.find(".viewing-toggle");
    viewingToggle.hidden = this.editing || this.rendererFailed;
    viewingToggle.textContent = copy[this.viewingMode ? "exitViewingMode" : "viewingMode"];
    viewingToggle.setAttribute("aria-pressed", String(this.viewingMode));
    this.renderer?.setEditMode(this.editing);
    this.find(".edit-tabs").hidden = !this.editing;
    for (const tabBtn of this.root.querySelectorAll("[data-edit-tab]")) {
      tabBtn.setAttribute("aria-selected", String(tabBtn.dataset.editTab === this.editTab));
    }
    for (const panel of this.root.querySelectorAll("[data-edit-panel]")) {
      const name = panel.dataset.editPanel;
      panel.hidden = this.editing ? name !== this.editTab : name === "rooms";
    }
    if (this.liveStatusEl) {
      if (this.editing || this.rendererFailed) {
        this.liveStatusEl.hidden = true;
      } else {
        const done = room.bedroom_ready ?? room.tutorial === "done";
        const activity = room.resident?.activity ?? "rest";
        const visit = room.resident?.visit;
        const trace = room.book?.trace;
        const statusHint = !done
          ? copy[
              room.tutorial === "connect"
                ? "connectHint"
                : room.tutorial === "game_on" && room.lamp.state === "on"
                  ? "startOff"
                  : room.tutorial
            ]
          : !trace && activity === "desk" ? copy.tryLeaving : "";
        const statusActivity = copy[visit ? "awayActivity" : `${activity}Activity`];
        this.liveStatusEl.textContent = statusHint || `${statusActivity} · ${copy.litRooms} ${litCount}`;
        this.liveStatusEl.hidden = false;
      }
    }
    const protectedRoom = selected.id === room.id;
    const doorCount = world.doors.filter((door) => door.rooms.includes(selected.id)).length;
    this.find(".remove-room-reason").textContent = protectedRoom
      ? copy.protectedRoom
      : doorCount > 1 ? copy.room_connects_spaces : "";
    this.find(".remove-room").disabled = this.pending || protectedRoom || doorCount > 1;
    this.find("[data-diorama-action=move-space]").disabled = this.pending || protectedRoom || doorCount !== 1;
    const resizeForm = this.find(".plan-resize-room");
    const resizeDims = `${selected.width}x${selected.height}`;
    const activeEl = this.root.getRootNode().activeElement;
    if (this.resizeRoomId !== selected.id || (this.resizeDims !== resizeDims && activeEl !== resizeForm.elements.width && activeEl !== resizeForm.elements.height)) {
      resizeForm.elements.width.value = selected.width;
      resizeForm.elements.height.value = selected.height;
      this.resizeRoomId = selected.id;
      this.resizeDims = resizeDims;
    }
    for (const input of [resizeForm.elements.width, resizeForm.elements.height]) input.disabled = this.pending;
    this.syncResizeButton(selected);
    const nameInput = this.find("[name=roomName]");
    if (this.nameRoomId !== selected.id || (this.nameValue !== selected.name && activeEl !== nameInput)) {
      nameInput.value = this.roomName(selected);
      this.nameRoomId = selected.id;
      this.nameValue = selected.name;
    }
    nameInput.disabled = this.pending;
    this.find("[data-diorama-action=create-room]").disabled = this.pending;
    options(this.find(".plan-add-room [name=kind]"), kinds.map((k) => [k, copy[k]]));
    options(this.find(".plan-add-room [name=side]"), sides.map((s) => [s, copy[s]]));

    // Objects tab (placement / unified inspector / inline picker / room lighting)
    const placing = Boolean(this.draft);
    const placingOpening = Boolean(this.openingDraftKind);
    this.root.toggleAttribute("data-placing", placing || placingOpening);
    this.find(".plan-placement").hidden = !placing;
    this.find(".opening-placement").hidden = !placingOpening;
    if (placingOpening) this.refreshOpeningPlacement();
    const targetRoomLabel = this.find(".placement-room");
    const canMoveCrossRoom = Boolean(this.draft && world.spaces.length > 1);
    targetRoomLabel.hidden = !canMoveCrossRoom;
    if (canMoveCrossRoom) {
      options(
        this.find(".plan-placement [name=targetRoom]"),
        world.spaces.map((s) => [s.id, this.roomName(s)]),
        this.draft.roomId,
      );
    }
    this.find(".placement-hint").textContent = copy[this.draft?.kind ? "placeFurniture" : "placeLight"];
    const removeDraft = this.find("[data-diorama-action=remove-placement]");
    removeDraft.hidden = !this.draft?.objectId && this.draft?.targetType !== "lamp";
    removeDraft.disabled = this.pending;
    const rotateDraftBtn = this.find("[data-diorama-action=rotate-draft]");
    if (rotateDraftBtn) {
      rotateDraftBtn.hidden = !this.draft?.kind;
      rotateDraftBtn.disabled = this.pending;
    }
    const removeOpeningDraft = this.find("[data-diorama-action=remove-opening-draft]");
    if (removeOpeningDraft) {
      removeOpeningDraft.hidden = !this.movingOpening;
      removeOpeningDraft.disabled = this.pending;
    }
    for (const input of this.find(".plan-placement").querySelectorAll("input, select")) input.disabled = this.pending;

    const info = this.selectedObjectInfo();
    const bindingOpen = ["bind", "connect-existing", "bind-object", "bind-lamp"].includes(this.mode)
      && (this.mode === "connect-existing" || Boolean(info));
    const hasSelection = Boolean(info);
    this.find(".object-inspector").hidden = !this.editing || placing || placingOpening || !hasSelection || this.mode === "connect-existing";
    this.find(".inspector-empty").hidden = !this.editing || placing || placingOpening || hasSelection || bindingOpen;
    this.find(".object-actions").hidden = bindingOpen;
    this.find(".inspector-ha-card").hidden = bindingOpen;
    const renameForm = this.find(".object-rename-form");
    if (info) {
      const iconHost = this.find(".object-icon");
      if (iconHost.dataset.kind !== info.iconKind) {
        iconHost.dataset.kind = info.iconKind;
        iconHost.replaceChildren(furnitureIcon(info.iconKind));
      }
      this.find(".object-name").textContent = info.label;
      this.find(".object-meta").textContent = info.meta;
      this.find("[data-diorama-action=move-object]").disabled = this.pending;
      const duplicateBtn = this.find("[data-diorama-action=duplicate-object]");
      duplicateBtn.hidden = info.targetType !== "furniture";
      duplicateBtn.disabled = this.pending;
      const rotateBtn = this.find("[data-diorama-action=rotate-object]");
      rotateBtn.hidden = !info.canRotate;
      rotateBtn.disabled = this.pending;
      this.find("[data-diorama-action=delete-object]").disabled = this.pending;

      renameForm.hidden = bindingOpen || !info.canRename;
      const renameInput = renameForm.elements.objectName;
      renameInput.placeholder = copy.objectNamePlaceholder;
      renameInput.disabled = this.pending;
      const renameKey = `${info.targetType}:${info.id}`;
      if (this.renameTargetKey !== renameKey || (this.renameSavedValue !== (info.customName ?? "") && activeEl !== renameInput)) {
        renameInput.value = info.customName ?? "";
        this.renameTargetKey = renameKey;
        this.renameSavedValue = info.customName ?? "";
      }

      const domainBadge = this.find(".ha-domain-badge");
      domainBadge.hidden = !info.domainLabel;
      domainBadge.textContent = info.domainLabel ?? "";
      this.find(".inspector-ha-slot").textContent = info.haText;
      const moreInfo = this.find('[data-diorama-action="open-more-info"]');
      moreInfo.hidden = !linkedEntityForHit({ type: info.targetType, id: info.id }, this.room, this.world);
      const linkBtn = this.find("[data-diorama-action=link-entity]");
      linkBtn.hidden = !info.canLink;
      linkBtn.textContent = copy[info.hasLink ? "haLinkChange" : "haLinkAdd"];
      linkBtn.disabled = this.pending || this.loadingBindings;
      const unlinkBtn = this.find("[data-diorama-action=unlink-entity]");
      unlinkBtn.hidden = !info.canUnlink;
      unlinkBtn.disabled = this.pending;
      const toggleBtn = this.find("[data-diorama-action=toggle-linked]");
      toggleBtn.hidden = !info.canToggle;
      toggleBtn.textContent = info.toggleLabel ?? "";
      toggleBtn.disabled = this.pending || Boolean(info.toggleDisabled);
    } else {
      renameForm.hidden = true;
    }

    this.refreshFinishForms(selected, info, bindingOpen);
    this.find(".plan-binding").hidden = !bindingOpen;
    this.find(".room-lighting").hidden = this.editing && (placing || placingOpening);
    this.refreshFurniturePicker(bindingOpen);
    for (const button of this.root.querySelectorAll(
      "form button[type=submit]:not(.plan-resize-room button), [data-diorama-action=connect-existing]",
    )) {
      button.disabled = this.pending || Boolean(button.closest(".plan-binding") && this.loadingBindings);
    }
    this.refreshRoomArea(selected);
    if (bindingOpen) {
      if (this.bindingLights) this.updateBindingStatus();
      else this.find(".plan-binding button[type=submit]").disabled = true;
    }

    this.refreshLiveResident();
    this.find('[data-diorama-action="undo-move"]').disabled = this.pending || Boolean(this.draft) || !this.undoMoves.length;
    this.find('[data-diorama-action="redo-move"]').disabled = this.pending || Boolean(this.draft) || !this.redoMoves.length;
    this.refreshResidentsPanel();
    this.refreshJournalDrawer();
    this.syncStageButtons();
    this.refreshRoomPlacement(selected);
    this.renderer?.setRoomPreview(this.preview && !this.preview.occupied ? this.preview : null);
    this.updateBookReason();
    this.updateEntityBadge();
    this.wake();
  }

  async loadAreas() {
    if (this.areaLoading || !this.listAreas) return;
    const token = ++this.areaToken;
    this.areaLoading = true;
    this.areaError = false;
    this.refresh();
    try {
      const areas = await this.listAreas();
      if (token === this.areaToken) this.areas = areas;
    } catch {
      if (token === this.areaToken) { this.areas = []; this.areaError = true; }
    } finally {
      if (token === this.areaToken) { this.areaLoading = false; this.refresh(); }
    }
  }

  refreshRoomArea(room) {
    const form = this.find(".room-area-form");
    const available = this.areas ?? [];
    const saved = room.area_id ?? "";
    const entries = [["", this.copy.noArea], ...available.map((area) => [area.id, area.name])];
    if (saved && !available.some((area) => area.id === saved)) entries.push([saved, `${this.copy.areaMissing}: ${saved}`]);
    options(form.elements.area, entries);
    const signature = `${room.id}:${saved}`;
    if (form.dataset.saved !== signature) { form.elements.area.value = saved; form.dataset.saved = signature; }
    const missing = saved && !this.areaLoading && !this.areaError && !available.some((area) => area.id === saved);
    this.find(".room-area-status").textContent = this.areaLoading ? this.copy.loading : this.areaError ? this.copy.areaUnavailable : missing ? this.copy.areaMissing : "";
    form.elements.area.disabled = this.pending || this.areaLoading;
    form.querySelector('[type="submit"]').disabled = this.pending || this.areaLoading;
    form.querySelector('[data-diorama-action="import-area-name"]').disabled = this.pending || this.areaLoading || !available.some((area) => area.id === form.elements.area.value);
    form.querySelector('[data-diorama-action="refresh-areas"]').disabled = this.pending || this.areaLoading;
  }

  refreshFinishForms(room, info, bindingOpen) {
    const copy = this.copy;
    const setup = (form, target, fields) => {
      const sig = JSON.stringify([target.id, ...fields.map(([key]) => target[key] ?? "default")]);
      for (const [key, values] of fields) {
        const select = form.elements[key];
        options(select, values.map((value) => [value, copy[`finish_${value}`]]));
        select.disabled = this.pending;
      }
      if (form.dataset.saved !== sig) {
        for (const [key] of fields) form.elements[key].value = target[key] ?? "default";
        form.dataset.saved = sig;
      }
    };
    setup(this.find(".room-finish-form"), room, [["wallpaper", ["default", "cream", "sage", "blue", ...["blush", "lavender", "gold"].filter((finish) => this.room?.unlocks?.includes(finish))]], ["floor", ["default", "oak", "tile", "dark"]]]);
    const furnitureForm = this.find(".furniture-finish-form");
    furnitureForm.hidden = bindingOpen || info?.targetType !== "furniture";
    if (!furnitureForm.hidden && this.furniture) {
      setup(furnitureForm, this.furniture, [["color", ["default", "cream", "sage", "navy", "clay"]], ["material", ["default", "matte", "satin"]]]);
    }
  }

  refreshRoomPlacement(selected) {
    const form = this.find(".plan-add-room");
    const moving = this.mode === "move-space";
    const visible = moving || this.mode === "create-room";
    form.hidden = !visible;
    this.preview = null;
    if (!visible) return;

    const { anchor, kind, side, offset, roomWidth, roomHeight } = form.elements;
    this.find(".room-kind").hidden = moving;
    form.querySelector(".room-size-inputs").hidden = moving;
    this.find(".room-anchor").hidden = !moving;
    this.find(".room-offset").hidden = !moving;
    offset.disabled = !moving;
    roomWidth.disabled = moving;
    roomHeight.disabled = moving;
    if (!moving && this.addKind !== kind.value && this.world.room_sizes?.[kind.value]) {
      const [dw, dh] = this.world.room_sizes[kind.value];
      roomWidth.value = dw;
      roomHeight.value = dh;
      this.addKind = kind.value;
    }
    let origin = selected;
    if (moving) {
      const targets = this.world.spaces.filter(({ id }) => id !== selected.id);
      options(
        anchor,
        targets.map((space) => [space.id, this.roomName(space)]),
        targets.some(({ id }) => id === this.moveAnchor) ? this.moveAnchor : targets[0]?.id,
      );
      origin = targets.find(({ id }) => id === anchor.value);
    }
    if (origin) {
      const vertical = side.value === "east" || side.value === "west";
      const [defW, defH] = this.world.room_sizes[kind.value] ?? [3, 3];
      const clampDim = (el, fallback) => {
        const val = Math.trunc(el.valueAsNumber);
        return Number.isFinite(val) ? Math.max(1, Math.min(6, val)) : fallback;
      };
      const [width, height] = moving
        ? [selected.width, selected.height]
        : [clampDim(roomWidth, defW), clampDim(roomHeight, defH)];
      const min = 1 - (vertical ? height : width);
      const max = (vertical ? origin.height : origin.width) - 1;
      offset.min = min;
      offset.max = max;
      if (moving && Number.isFinite(offset.valueAsNumber) && !offset.validity.valid) {
        offset.value = Math.max(min, Math.min(max, offset.valueAsNumber));
      }
      if (!moving || offset.validity.valid) {
        this.preview = this.roomPreview(
          origin,
          side.value,
          moving ? offset.valueAsNumber : 0,
          width,
          height,
          moving ? selected.kind : kind.value,
          moving ? selected.id : null,
        );
      }
      this.find("[data-offset='-1']").disabled = this.pending || offset.valueAsNumber <= min;
      this.find("[data-offset='1']").disabled = this.pending || offset.valueAsNumber >= max;
    }
    this.find(".room-preview-status").textContent = this.preview?.occupied
      ? this.copy.room_overlap
      : this.preview
        ? this.copy[moving ? "previewMoveRoom" : "previewRoom"]
        : "";
    const submit = form.querySelector("[type=submit]");
    submit.textContent = this.copy[moving ? "apply" : "saveRoom"];
    submit.disabled = this.pending || !this.preview || this.preview.occupied;
  }

  roomPreview(anchor, side, offset, width, height, kind, roomId) {
    const vertical = side === "east" || side === "west";
    const x = anchor.x + (side === "east" ? anchor.width : side === "west" ? -width : 0) + (vertical ? 0 : offset);
    const y = anchor.y + (side === "south" ? anchor.height : side === "north" ? -height : 0) + (vertical ? offset : 0);
    const occupied = this.world.spaces.some(
      (room) =>
        room.id !== roomId
        && x < room.x + room.width && room.x < x + width
        && y < room.y + room.height && room.y < y + height,
    );
    const door = vertical
      ? { x: Math.max(anchor.x, x), y: (Math.max(anchor.y, y) + Math.min(anchor.y + anchor.height, y + height)) / 2, axis: "vertical" }
      : { x: (Math.max(anchor.x, x) + Math.min(anchor.x + anchor.width, x + width)) / 2, y: Math.max(anchor.y, y), axis: "horizontal" };
    return { x, y, width, height, occupied, kind, door, roomId };
  }

  async addRoom(event) {
    event.preventDefault();
    if (!this.preview || this.preview.occupied || !["create-room", "move-space"].includes(this.mode)) return;
    const { anchor, kind, side, offset, roomWidth, roomHeight } = event.currentTarget.elements;
    const moving = this.mode === "move-space";
    if (moving) {
      const result = await this.request("move_space", {
        room_id: this.roomId,
        anchor: anchor.value,
        side: side.value,
        offset: offset.valueAsNumber,
        expected_x: this.moveOrigin.x,
        expected_y: this.moveOrigin.y,
        target_x: this.preview.x,
        target_y: this.preview.y,
      });
      if (!result) return;
    } else {
      const result = await this.request("add_space", {
        anchor: this.roomId,
        kind: kind.value,
        side: side.value,
        width: Math.max(1, Math.min(6, Math.trunc(roomWidth.valueAsNumber))),
        height: Math.max(1, Math.min(6, Math.trunc(roomHeight.valueAsNumber))),
      });
      if (!result) return;
      this.nextRoomId = result.room_id;
      this.lightId = null;
      this.addKind = null;
    }
    this.mode = "";
    this.refresh();
  }

  syncResizeButton(selected = this.world?.spaces.find(({ id }) => id === this.roomId)) {
    const form = this.find(".plan-resize-room");
    const submit = form.querySelector("[type=submit]");
    if (!selected) {
      submit.disabled = true;
      return;
    }
    const { width, height } = form.elements;
    const w = Math.trunc(width.valueAsNumber);
    const h = Math.trunc(height.valueAsNumber);
    const valid = width.validity.valid && height.validity.valid && w >= 1 && w <= 6 && h >= 1 && h <= 6;
    submit.disabled = this.pending || !valid || (w === selected.width && h === selected.height);
  }

  async resizeRoom(event) {
    event.preventDefault();
    if (this.pending) return;
    const { width, height } = event.currentTarget.elements;
    if (!width.validity.valid || !height.validity.valid) return;
    const w = Math.max(1, Math.min(6, Math.trunc(width.valueAsNumber)));
    const h = Math.max(1, Math.min(6, Math.trunc(height.valueAsNumber)));
    if (await this.request("resize_space", { room_id: this.roomId, width: w, height: h })) {
      this.refresh();
    }
  }

  refreshFurniturePicker(bindingOpen = false) {
    const open = this.editing && !this.draft && !this.openingDraftKind && !bindingOpen && Boolean(this.world?.furniture_sizes);
    this.find(".furniture-picker").hidden = !open;
    if (!open || !this.world?.furniture_sizes) return;

    for (const tab of this.root.querySelectorAll(".furniture-tabs [role=tab]")) {
      const cat = tab.dataset.category;
      const available = cat === "openings"
        ? Boolean(this.world.opening_kinds?.length)
        : cat === "lighting"
          ? true
          : OBJECT_CATEGORIES[cat].some((k) => Boolean(this.world.furniture_sizes[k]));
      tab.hidden = !available;
      tab.setAttribute("aria-selected", String(cat === this.pickerCategory));
    }

    const list = this.find(".furniture-options");
    const cat = this.pickerCategory;
    const items = cat === "openings"
      ? (this.world.opening_kinds ?? [])
      : cat === "lighting"
        ? OBJECT_CATEGORIES.lighting.filter((k) => k === "ceiling_light" || Boolean(this.world.furniture_sizes[k]))
        : OBJECT_CATEGORIES[cat].filter((k) => Boolean(this.world.furniture_sizes[k]));
    const sig = `${cat}:${this.copy.chooseFurniture}:${this.copy.ceilingLight}:${items.join(",")}`;
    if (list.dataset.sig === sig && list.childElementCount) return;
    list.dataset.sig = sig;
    list.replaceChildren(
      ...items.map((kind) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "furniture-option";
        if (kind === "ceiling_light") {
          button.dataset.dioramaAction = "add-fixture";
        } else {
          button.dataset.dioramaAction = cat === "openings" ? "opening-kind" : "furniture-kind";
          button.dataset.kind = kind;
        }
        button.append(
          furnitureIcon(kind),
          document.createTextNode(
            kind === "ceiling_light"
              ? this.copy.ceilingLight
              : cat === "openings"
                ? this.openingName(kind)
                : this.furnitureName(kind),
          ),
        );
        return button;
      }),
    );
  }

  draftTargetIsCurrent() {
    const draft = this.draft;
    if (!draft || this.mode !== draft.mode || !this.world?.spaces.some((room) => room.id === draft.roomId)) return false;
    if (draft.targetType === "lamp") return Boolean(!this.room?.lamp?.hidden);
    if (!draft.objectId) return this.roomId === draft.roomId;
    const item = draft.kind ? this.world?.furniture?.find((f) => f.id === draft.objectId) : this.fixture;
    return Boolean(
      item && item.room_id === draft.originalRoomId && item.id === draft.objectId
      && item.x === draft.originalX && item.y === draft.originalY,
    );
  }

  setDraftRoom(roomId, snapCenter = true) {
    if (!this.draft || !this.world?.spaces.some((s) => s.id === roomId)) return;
    this.draft.roomId = roomId;
    this.roomId = roomId;
    if (snapCenter) {
      this.setDraft(50, 50);
      this.renderer?.enterPlacementCamera(roomId);
    } else {
      this.setDraft(this.draft.x, this.draft.y);
    }
    this.renderer?.setDraft({ ...this.draft, size: this.draftSize(this.draft) });
    this.refresh();
  }

  setDraft(x, y, snap = true) {
    if (this.pending || !this.draftTargetIsCurrent() || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const { elements } = this.find(".plan-placement");
    const enabled = snap && elements.snap.checked;
    this.draft.x = snapToEdges(x, Number(elements.x.min), Number(elements.x.max), enabled);
    this.draft.y = snapToEdges(y, Number(elements.y.min), Number(elements.y.max), enabled);
    elements.x.value = this.draft.x;
    elements.y.value = this.draft.y;
    this.renderer?.updateDraftPosition(this.draft.x, this.draft.y);
  }

  beginPlacement(mode, kind) {
    this.cancelOpeningPlacement(false);
    this.mode = mode;
    const isLamp = mode === "move-lamp";
    const object = mode === "move" ? this.fixture : mode === "move-furniture" ? this.furniture : null;
    const [width, height] = kind ? this.world.furniture_sizes[kind] : [20, 20];
    if (isLamp) {
      this.lightId = undefined;
      this.itemId = undefined;
    } else if (kind) {
      this.lightId = undefined;
      this.lampSelected = false;
    } else {
      this.itemId = undefined;
      this.lampSelected = false;
    }
    this.openingId = undefined;
    this.doorSelection = null;
    const lampRoomId = this.room?.lamp?.room_id || this.room?.id || this.roomId;
    const x = isLamp ? (this.room?.lamp?.position?.[0] ?? 24) : (object?.x ?? 50);
    const y = isLamp ? (this.room?.lamp?.position?.[1] ?? 20) : (object?.y ?? 50);
    const roomId = isLamp ? lampRoomId : (object?.room_id ?? this.roomId);
    const rotation = mode === "move-furniture" && object ? (this.world?.rotations?.[object.id] ?? 0) : 0;
    this.roomId = roomId;
    this.draft = {
      mode,
      targetType: isLamp ? "lamp" : (kind ? "furniture" : "fixture"),
      roomId,
      originalRoomId: roomId,
      x,
      y,
      kind,
      rotation,
      objectId: isLamp ? "lamp" : object?.id,
      originalX: object?.x,
      originalY: object?.y,
      historyBefore: mode === "move-furniture" ? furnitureHistoryState(object, this.world) : null,
    };
    const { elements } = this.find(".plan-placement");
    for (const [input, size, value] of [[elements.x, width, x], [elements.y, height, y]]) {
      input.min = Math.ceil(size / 2);
      input.max = 100 - Number(input.min);
      input.value = value;
    }
    this.renderer?.enterPlacementCamera(this.roomId);
    this.renderer?.setDraft({ ...this.draft, size: this.draftSize(this.draft) });
    this.syncCameraFlags();
    this.refresh();
    this.wake();
  }

  rotateDraft() {
    if (!this.draft?.kind || this.pending) return;
    this.draft.rotation = ((this.draft.rotation ?? 0) + 90) % 360;
    this.renderer?.setDraft({ ...this.draft, size: this.draftSize(this.draft) });
    this.wake();
  }

  cancelPlacement(refreshAfter = true) {
    if (!this.draft) return;
    this.draft = null;
    this.renderer?.setDraft(null);
    this.renderer?.exitPlacementCamera();
    this.syncCameraFlags();
    if (refreshAfter) this.refresh();
  }

  recordFurnitureHistory(before, after) {
    this.undoMoves.push({ id: (before ?? after).id, before, after });
    this.redoMoves = [];
  }

  async confirmPlacement() {
    if (this.pending || !this.draftTargetIsCurrent()) return;
    const { targetType, kind, objectId, roomId, originalRoomId, x, y, originalX, originalY, rotation, historyBefore } = this.draft;
    let result;
    if (targetType === "lamp") {
      result = await this.request("move_lamp", { room_id: roomId, x, y });
    } else if (kind && objectId && historyBefore) {
      const after = { ...historyBefore, room_id: roomId, x, y, rotation: rotation ?? 0 };
      result = await this.request("apply_furniture_history", { item_id: objectId, expected: historyBefore, desired: after });
      if (result && JSON.stringify(historyBefore) !== JSON.stringify(after)) this.recordFurnitureHistory(historyBefore, after);
    } else {
      const type = kind ? "furniture" : "fixture";
      const target = objectId
        ? { [kind ? "item_id" : "light_id"]: objectId, expected_x: originalX, expected_y: originalY,
            ...(kind ? { expected_room_id: originalRoomId } : {}), ...(roomId !== originalRoomId ? { room_id: roomId } : {}) }
        : { room_id: roomId, ...(kind ? { kind } : {}) };
      result = await this.request(`${objectId ? "move" : "add"}_${type}`, { ...target, x, y });
      if (result && !objectId) {
        if (kind) this.nextItemId = result.item_id;
        else this.nextLightId = result.light_id;
      }
      const startingRotation = objectId ? (this.world?.rotations?.[objectId] ?? 0) : 0;
      let finalRotation = startingRotation;
      if (result && kind && (rotation ?? 0) !== finalRotation) {
        const rotated = await this.request("rotate_furniture", { item_id: objectId || result.item_id, rotation: rotation ?? 0 });
        if (rotated) finalRotation = rotation ?? 0;
      }
      if (result && kind && !objectId && result.item_id !== "chair") {
        this.recordFurnitureHistory(null, { id: result.item_id, room_id: roomId, kind, x, y, color: "default", material: "default", rotation: finalRotation, label: "", entity_id: null });
      } else if (result && kind && objectId === "chair" && startingRotation === finalRotation && (x !== originalX || y !== originalY || roomId !== originalRoomId)) {
        this.undoMoves.push({ id: objectId, legacy: true, before: { x: originalX, y: originalY, roomId: originalRoomId }, after: { x, y, roomId } });
        this.redoMoves = [];
      } else if (result && kind && (objectId === "chair" || (!objectId && result.item_id === "chair"))) {
        this.undoMoves = []; this.redoMoves = [];
      }
    }
    if (!result) return;
    if (targetType === "lamp") this.lampSelected = true;
    this.preserveScroll(() => {
      this.draft = null;
      this.mode = "";
      this.renderer?.setDraft(null);
      this.renderer?.exitPlacementCamera();
      this.syncCameraFlags();
      this.refresh();
    });
  }

  async replayFurnitureMove(undo) {
    const source = undo ? this.undoMoves : this.redoMoves;
    const destination = undo ? this.redoMoves : this.undoMoves;
    const entry = source[source.length - 1];
    if (!entry || this.pending || this.draft) return;
    const from = undo ? entry.after : entry.before;
    const to = undo ? entry.before : entry.after;
    const result = entry.legacy
      ? await this.request("move_furniture", { item_id: entry.id, expected_x: from.x, expected_y: from.y, expected_room_id: from.roomId, room_id: to.roomId, x: to.x, y: to.y })
      : await this.request("apply_furniture_history", { item_id: entry.id, expected: from, desired: to });
    if (result) { source.pop(); destination.push(entry); }
    else { this.undoMoves = []; this.redoMoves = []; }
    this.refresh();
  }

  async rotateFurnitureWithHistory(item) {
    const before = furnitureHistoryState(item, this.world);
    if (!before) {
      if (await this.request("rotate_furniture", { item_id: item.id })) { this.undoMoves = []; this.redoMoves = []; this.refresh(); }
      return;
    }
    const after = { ...before, rotation: (before.rotation + 90) % 360 };
    if (await this.request("apply_furniture_history", { item_id: item.id, expected: before, desired: after })) {
      this.recordFurnitureHistory(before, after);
      this.refresh();
    }
  }

  beginOpeningPlacement(kind, movingTarget = null) {
    this.cancelPlacement(false);
    this.mode = movingTarget ? "move-opening" : "add-opening";
    this.openingDraftKind = kind;
    this.movingOpening = movingTarget;
    this.lightId = undefined;
    this.itemId = undefined;
    this.lampSelected = false;
    if (!movingTarget) {
      this.openingId = undefined;
      this.doorSelection = null;
    }
    this.renderer?.setOpeningDraft(kind, movingTarget);
    if (movingTarget?.roomId) {
      const form = this.find(".opening-placement");
      form.elements.room.value = movingTarget.roomId;
      if (movingTarget.side) form.elements.side.value = movingTarget.side;
      if (movingTarget.offset != null) form.elements.offset.value = String(movingTarget.offset);
    }
    this.refresh();
    this.wake();
  }

  cancelOpeningPlacement(refreshAfter = true) {
    if (!this.openingDraftKind) return;
    this.openingDraftKind = null;
    this.movingOpening = null;
    this.renderer?.setOpeningDraft(null);
    if (refreshAfter) this.refresh();
  }

  refreshOpeningPlacement() {
    const form = this.find(".opening-placement");
    form.querySelector(".placement-hint").textContent =
      this.copy[this.movingOpening ? "moveOpeningHint" : "placeOpeningHint"];
    const slots = validSlotsForKind(this.world, this.openingDraftKind, this.movingOpening);
    const status = this.find(".opening-status");
    const submit = form.querySelector("[type=submit]");
    if (!slots.length) {
      status.textContent = this.copy.opening_unavailable;
      for (const el of form.querySelectorAll("select")) el.disabled = true;
      submit.disabled = true;
      return;
    }
    status.textContent = "";
    const roomIds = [...new Set(slots.map((s) => s.room_id))];
    const preferredRoom = roomIds.includes(form.elements.room.value)
      ? form.elements.room.value
      : roomIds.includes(this.roomId) ? this.roomId : roomIds[0];
    options(
      form.elements.room,
      roomIds.map((id) => [id, this.roomName(this.world.spaces.find((s) => s.id === id))]),
      preferredRoom,
    );
    form.elements.room.disabled = this.pending;
    this.syncOpeningSelects(slots);
    submit.disabled = this.pending;
  }

  syncOpeningSelects(cachedSlots) {
    const form = this.find(".opening-placement");
    const slots = cachedSlots ?? validSlotsForKind(this.world, this.openingDraftKind, this.movingOpening);
    const roomSlots = slots.filter((s) => s.room_id === form.elements.room.value);
    const sideList = [...new Set(roomSlots.map((s) => s.side))];
    const preferredSide = sideList.includes(form.elements.side.value) ? form.elements.side.value : sideList[0];
    options(form.elements.side, sideList.map((s) => [s, this.copy[s]]), preferredSide);
    form.elements.side.disabled = this.pending || !sideList.length;

    const offsetSlots = roomSlots.filter((s) => s.side === form.elements.side.value);
    const preferredOffset = offsetSlots.some((s) => String(s.offset) === form.elements.offset.value)
      ? form.elements.offset.value
      : String(offsetSlots[0]?.offset ?? "");
    options(
      form.elements.offset,
      offsetSlots.map((s) => [String(s.offset), String(s.offset + 1)]),
      preferredOffset,
    );
    form.elements.offset.disabled = this.pending || !offsetSlots.length;
  }

  async confirmOpeningPlacement() {
    const form = this.find(".opening-placement");
    const roomId = form.elements.room.value;
    const side = form.elements.side.value;
    const offset = Number(form.elements.offset.value);
    if (!roomId || !side || !Number.isInteger(offset)) return;
    await this.placeOpeningAt(roomId, side, offset, this.openingDraftKind);
  }

  async placeOpeningAt(roomId, side, offset, kind) {
    if (this.pending) return;
    const moving = this.movingOpening;
    let result;
    if (moving?.openingId) {
      result = await this.request("move_opening", {
        opening_id: moving.openingId,
        room_id: roomId,
        side,
        offset,
      });
      if (!result) return;
      this.openingId = moving.openingId;
      this.doorSelection = null;
    } else if (moving?.doorKey) {
      result = await this.request("move_door", {
        x: moving.x,
        y: moving.y,
        axis: moving.axis,
        room_id: roomId,
        side,
        offset,
      });
      if (!result) return;
      this.openingId = undefined;
      this.doorSelection = { ...result, key: doorKeyOf(result) };
    } else {
      result = await this.request("add_opening", { room_id: roomId, side, offset, kind });
      if (!result) return;
      this.openingId = result.opening_id;
      this.doorSelection = null;
    }
    this.openingDraftKind = null;
    this.movingOpening = null;
    this.mode = "";
    this.renderer?.setOpeningDraft(null);
    this.roomId = roomId;
    this.refresh();
  }

  async removeSelectedOpening() {
    const op = this.opening;
    const doorSel = this.doorSelection;
    if ((!op && !doorSel) || !window.confirm(this.copy.confirmOpening)) return;
    const ok = op
      ? await this.request("remove_opening", { opening_id: op.id })
      : await this.request("remove_door", { x: doorSel.x, y: doorSel.y, axis: doorSel.axis });
    if (!ok) return;
    this.openingDraftKind = null;
    this.movingOpening = null;
    this.mode = "";
    this.renderer?.setOpeningDraft(null);
    this.openingId = undefined;
    this.doorSelection = null;
    this.refresh();
  }

  async removeObject(kind) {
    const confirmKey = kind === "furniture"
      ? "confirmFurniture"
      : kind === "lamp" ? "confirmLamp" : "confirmFixture";
    const target = kind === "furniture"
      ? this.furniture
      : kind === "lamp" ? (this.lampSelected || this.draft?.targetType === "lamp") : this.fixture;
    if (!target || !window.confirm(this.copy[confirmKey])) return;
    const before = kind === "furniture" ? furnitureHistoryState(target, this.world) : null;
    const result = await (
      kind === "furniture" && before
        ? this.request("apply_furniture_history", { item_id: target.id, expected: before, desired: null })
        : kind === "furniture"
        ? this.request("remove_furniture", { item_id: target.id })
        : kind === "lamp"
          ? this.request("remove_lamp")
          : this.request("remove_fixture", { light_id: target.id })
    );
    if (!result) return;
    if (before) this.recordFurnitureHistory(before, null);
    else if (kind === "furniture") { this.undoMoves = []; this.redoMoves = []; }
    if (kind === "lamp") this.lampSelected = false;
    this.preserveScroll(() => {
      this.draft = null;
      this.mode = "";
      this.renderer?.setDraft(null);
      this.renderer?.exitPlacementCamera();
      this.syncCameraFlags();
      this.refresh();
    });
  }

  moveSelectedObject() {
    if (this.fixture) {
      this.preserveScroll(() => this.beginPlacement("move"));
    } else if (this.furniture) {
      this.preserveScroll(() => this.beginPlacement("move-furniture", this.furniture.kind));
    } else if (this.lampSelected) {
      this.preserveScroll(() => this.beginPlacement("move-lamp"));
    } else if (this.opening) {
      this.preserveScroll(() => this.beginOpeningPlacement(this.opening.kind, {
        openingId: this.opening.id,
        roomId: this.opening.room_id,
        side: this.opening.side,
        offset: this.opening.offset,
      }));
    } else if (this.doorSelection) {
      this.preserveScroll(() => this.beginOpeningPlacement("door", {
        doorKey: this.doorSelection.key,
        x: this.doorSelection.x,
        y: this.doorSelection.y,
        axis: this.doorSelection.axis,
        rooms: this.doorSelection.rooms,
        roomId: this.roomId,
      }));
    }
  }

  deleteSelectedObject() {
    if (this.fixture) void this.removeObject("fixture");
    else if (this.furniture) void this.removeObject("furniture");
    else if (this.lampSelected) void this.removeObject("lamp");
    else if (this.opening || this.doorSelection) void this.removeSelectedOpening();
  }

  openMoreInfo(entityId) {
    if (entityId) this.root.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId }, bubbles: true, composed: true }));
  }

  domainLabel(domain) {
    if (!domain) return "";
    return this.copy[`domain_${domain}`] ?? domain;
  }

  formatEntityState(binding) {
    if (!binding) return "";
    const raw = binding.state;
    const stateText = this.copy[raw] ?? raw;
    if (binding.domain === "climate" && Number.isFinite(binding.current_temperature)) {
      const unit = binding.unit || "";
      return `${stateText} · ${binding.current_temperature}${unit}`;
    }
    return binding.unit && !["unavailable", "unknown"].includes(raw)
      ? `${stateText} ${binding.unit}`
      : stateText;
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
        canToggle: Boolean(room.lamp.entity_id),
        toggleLabel: copy[room.lamp.state === "on" ? "turnOffCeiling" : "turnOnCeiling"],
        toggleDisabled: room.lamp.state === "unavailable",
      };
    }
    const item = this.furniture;
    if (item) {
      const space = world.spaces.find((s) => s.id === item.room_id);
      const binding = world.bindings?.[`furniture:${item.id}`];
      const canToggle = Boolean(binding && TOGGLEABLE_DOMAINS.has(binding.domain));
      const isActive = binding && ["on", "open", "opening", "locked", "playing", "paused"].includes(binding.state);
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
          ? `${binding.name} (${binding.entity_id}) · ${this.formatEntityState(binding)}`
          : copy.haUnlinked,
        canRotate: true,
        canRename: true,
        canLink: true,
        hasLink: Boolean(binding),
        canUnlink: Boolean(binding),
        canToggle,
        toggleLabel: copy[isActive ? "turnOffCeiling" : "turnOnCeiling"],
        toggleDisabled: !binding || ["unavailable", "unknown"].includes(binding.state),
      };
    }
    const op = this.opening;
    if (op) {
      const space = world.spaces.find((s) => s.id === op.room_id);
      const binding = world.bindings?.[`opening:${op.id}`];
      const canToggle = Boolean(binding && TOGGLEABLE_DOMAINS.has(binding.domain));
      const isActive = binding && ["on", "open", "opening", "locked", "playing", "paused"].includes(binding.state);
      const customName = world.labels?.[`opening:${op.id}`];
      const baseLabel = this.openingName(op.kind);
      return {
        targetType: "opening",
        id: op.id,
        kind: op.kind,
        iconKind: op.kind,
        customName,
        label: customName || baseLabel,
        meta: [customName ? baseLabel : null, space ? this.roomName(space) : null, copy[op.side]].filter(Boolean).join(" · "),
        domainLabel: binding ? this.domainLabel(binding.domain) : null,
        haText: binding
          ? `${binding.name} (${binding.entity_id}) · ${this.formatEntityState(binding)}`
          : copy.haUnlinked,
        canRotate: false,
        canRename: true,
        canLink: true,
        hasLink: Boolean(binding),
        canUnlink: Boolean(binding),
        canToggle,
        toggleLabel: copy[isActive ? "turnOffCeiling" : "turnOnCeiling"],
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
    if (!this.entityBadgeEl) return;
    if (this.editing || !this.liveEntityTarget || !this.copy) {
      this.entityBadgeEl.hidden = true;
      return;
    }
    if (this.liveEntityTarget.type === "resident") {
      if (this.liveEntityTarget.isMori) {
        const activity = this.room?.resident?.activity ?? "rest";
        const visit = this.room?.resident?.visit;
        const text = this.copy[visit ? "awayActivity" : `${activity}Activity`];
        const temp = this.room?.environment?.room_temperatures?.[visit?.room_id || this.room?.id];
        this.entityBadgeEl.textContent = Number.isFinite(temp) ? `${text} · ${temp}°C` : text;
        return;
      }
      const member = this.world?.residents?.find((r) => r.id === this.liveEntityTarget.id);
      if (!member) {
        this.entityBadgeEl.hidden = true;
        return;
      }
      const act = this.copy[`act_${member.activity}`] ?? member.activity;
      const temp = this.room?.environment?.room_temperatures?.[member.current_room_id];
      this.entityBadgeEl.textContent = Number.isFinite(temp)
        ? `${member.name} · ${act} (${temp}°C)`
        : `${member.name} · ${act}`;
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
    }
    return false;
  }

  async showBindings(mode = "bind") {
    const isObjectMode = mode === "bind-object";
    const isLampMode = mode === "bind-lamp";
    const light = this.fixture;
    const roomId = this.roomId;
    const targetType = this.furniture ? "furniture" : this.opening ? "opening" : null;
    const targetId = targetType === "furniture" ? this.furniture.id : targetType === "opening" ? this.opening.id : null;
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
      const entities = isObjectMode ? await this.listEntities() : await this.listLights();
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
    if (!isObjectMode && selected && this.room.lamp.entity_id === entityId) {
      const bedroom = this.world.spaces.find((room) => room.id === this.room.id);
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
      if (result) this.nextLightId = result.light_id;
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
      await this.request("bind_object", { target_type: "opening", target_id: this.opening.id, entity_id: null });
    }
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
      await this.request("toggle_object", { target_type: "furniture", target_id: this.furniture.id });
    } else if (this.opening) {
      await this.request("toggle_object", { target_type: "opening", target_id: this.opening.id });
    }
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

  refreshLiveResident() {
    const { copy, world, room } = this;
    const hud = this.find(".live-residents");
    hud.hidden = this.editing || !world || !room;
    if (hud.hidden || !copy) {
      this.find(".diorama-stage").removeAttribute("data-resident-open");
      return;
    }
    const residents = world.residents ?? [];
    if (this.selectedResidentId !== "mori" && !residents.some((r) => r.id === this.selectedResidentId)) {
      this.selectedResidentId = "mori";
    }
    const portraits = this.find(".resident-portraits");
    const members = [{ id: "mori", name: copy.residentName, kind: "mori", color: "#98bd5e" }, ...residents];
    const ids = new Set(members.map((item) => item.id));
    for (const [id, button] of this.portraitButtons) {
      if (!ids.has(id)) { button.remove(); this.portraitButtons.delete(id); }
    }
    for (const item of members) {
      let button = this.portraitButtons.get(item.id);
      if (!button) {
        button = document.createElement("button");
        button.type = "button";
        button.className = "resident-portrait";
        button.dataset.dioramaAction = "select-live-resident";
        button.dataset.residentId = item.id;
        button.setAttribute("aria-controls", "resident-card");
        this.portraitButtons.set(item.id, button);
        portraits.append(button);
      }
      if (button.dataset.kind !== item.kind) {
        button.dataset.kind = item.kind;
        button.innerHTML = portraitIcon(item.kind);
        const initial = document.createElement("span");
        initial.className = "portrait-initial";
        initial.setAttribute("aria-hidden", "true");
        button.append(initial);
      }
      button.querySelector(".portrait-initial").textContent = Array.from(item.name || "?")[0].toLocaleUpperCase();
      button.style.setProperty("--resident-color", item.color || "#6c92b8");
      button.setAttribute("aria-label", `${item.name} · ${copy[`char_${item.kind}`] ?? item.kind}`);
      button.title = item.name;
      button.setAttribute("aria-pressed", String(item.id === this.selectedResidentId));
      button.setAttribute("aria-expanded", String(item.id === this.selectedResidentId && this.residentCardOpen));
    }
    this.find(".live-resident-card").hidden = !this.residentCardOpen;
    this.find(".diorama-stage").toggleAttribute("data-resident-open", this.residentCardOpen);
    const member = residents.find((r) => r.id === this.selectedResidentId);
    const visit = room.resident?.visit;
    const roomId = member ? member.current_room_id : (visit?.room_id || room.id);
    const space = world.spaces.find((s) => s.id === roomId);
    const activity = member
      ? (copy[`act_${member.activity}`] ?? member.activity)
      : copy[visit ? "awayActivity" : `${room.resident?.activity ?? "rest"}Activity`];
    const temperature = room.environment?.room_temperatures?.[roomId];
    const player = member ? member.player : room.resident?.player;
    this.setText(".player-bond", `${copy.playerBond}: ${player?.bond ?? 0}/100`);
    this.setText(".player-dialog", player?.reaction ? (copy[`dialog_${player.reaction}`] ?? "") : player && !player.can_interact ? copy.interactionWait : copy.interactionPrompt);
    for (const button of this.root.querySelectorAll('[data-diorama-action="interact-resident"]')) {
      button.hidden = button.dataset.interaction === "pet" && !["cat", "dog"].includes(member?.kind);
      button.disabled = this.pending || !this.live || !player?.can_interact;
    }
    this.setText(".live-resident-name", member?.name ?? copy.residentName);
    this.setText(".live-resident-kind", copy[`char_${member?.kind ?? "mori"}`] ?? member?.kind ?? "");
    this.setText(".live-resident-room", `${copy.liveResidentRoom}: ${space ? this.roomName(space) : copy.liveResidentUnknown}`);
    this.setText(".live-resident-activity", `${copy.liveResidentActivity}: ${activity || copy.liveResidentUnknown}`);
    this.find(".live-resident-activity").title = copy.residentActivityLabel;
    this.setText(".live-resident-temperature", Number.isFinite(temperature) ? `${copy.liveResidentTemperature}: ${temperature}°C` : "");
    const needs = this.find(".live-resident-needs");
    needs.hidden = !["energy", "hunger", "fun"].every((key) => Number.isFinite(member?.needs?.[key]));
    for (const key of ["energy", "hunger", "fun"]) {
      const value = Number.isFinite(member?.needs?.[key]) ? Math.max(0, Math.min(100, member.needs[key])) : 0;
      needs.querySelector(`.need-${key}`).value = value;
      needs.querySelector(`.need-${key}-value`).textContent = `${value}%`;
    }
    this.setText(".live-resident-personality", member ? `${copy.personality}: ${copy[`personality_${member.personality}`] ?? copy.liveResidentUnknown}` : "");
    const habit = member && Object.entries(member.habits ?? {}).filter(([key, count]) => key !== "rest" && count >= 4).sort((a, b) => b[1] - a[1])[0];
    this.setText(".live-resident-habit", habit ? `${copy.habit}: ${localizedHabit(copy, habit[0])}` : "");
    const affinity = member && Object.entries(member.affinity ?? {}).filter(([id]) => residents.some((r) => r.id === id)).sort((a, b) => b[1] - a[1])[0];
    const friend = affinity && residents.find((r) => r.id === affinity[0]);
    this.setText(".live-resident-affinity", friend ? `${copy.sharedTime}: ${friend.name} · ${Math.floor(affinity[1] / 60)} ${copy.minutes}` : "");
    this.find('[data-diorama-action="focus-resident"]').disabled = !space || !this.renderer;
  }

  refreshResidentsPanel() {
    const { copy, world, room } = this;
    if (!copy || !world || !room) return;
    const moriSummary = this.find(".mori-summary");
    if (moriSummary) {
      const act = room.resident?.activity ?? "rest";
      const visit = room.resident?.visit;
      const bedSpace = world.spaces.find((s) => s.id === (visit?.room_id || room.id));
      moriSummary.textContent = [
        bedSpace ? this.roomName(bedSpace) : null,
        copy[visit ? "awayActivity" : `${act}Activity`],
      ].filter(Boolean).join(" · ");
    }

    const listEl = this.find(".resident-list");
    const residents = world.residents ?? [];
    const listSig = JSON.stringify([
      this.pending,
      copy.editTabResidents,
      residents.map((r) => [r.id, r.name, r.kind, r.color, r.current_room_id, r.activity]),
      world.spaces.map((s) => [s.id, s.name]),
    ]);
    if (listEl && listEl.dataset.sig !== listSig) {
      listEl.dataset.sig = listSig;
      listEl.replaceChildren(
        ...residents.map((member) => {
          const row = document.createElement("div");
          row.className = "resident-item";
          const info = document.createElement("div");
          info.className = "resident-item-info";
          const swatch = document.createElement("span");
          swatch.className = "resident-swatch";
          swatch.style.background = member.color || "#6c92b8";
          const text = document.createElement("div");
          text.className = "resident-item-text";
          const nameEl = document.createElement("strong");
          nameEl.textContent = member.name;
          const subEl = document.createElement("span");
          const sp = world.spaces.find((s) => s.id === member.current_room_id);
          subEl.textContent = [
            copy[`char_${member.kind}`] ?? member.kind,
            sp ? this.roomName(sp) : null,
            copy[`act_${member.activity}`] ?? member.activity,
          ].filter(Boolean).join(" · ");
          text.append(nameEl, subEl);
          info.append(swatch, text);

          const actions = document.createElement("div");
          actions.className = "resident-item-actions";
          const editBtn = document.createElement("button");
          editBtn.type = "button";
          editBtn.dataset.dioramaAction = "edit-resident";
          editBtn.dataset.residentId = member.id;
          editBtn.textContent = copy.editMode;
          editBtn.disabled = this.pending;
          const delBtn = document.createElement("button");
          delBtn.type = "button";
          delBtn.className = "danger";
          delBtn.dataset.dioramaAction = "remove-resident";
          delBtn.dataset.residentId = member.id;
          delBtn.textContent = copy.deleteObject;
          delBtn.disabled = this.pending;
          actions.append(editBtn, delBtn);

          row.append(info, actions);
          return row;
        }),
      );
    }

    const addBtn = this.find("[data-diorama-action=new-resident]");
    const form = this.find(".plan-resident-form");
    const formOpen = this.editingResidentId !== null;
    if (addBtn) {
      addBtn.hidden = formOpen;
      addBtn.disabled = this.pending || residents.length >= 8;
    }
    if (form) {
      form.hidden = !formOpen;
      if (formOpen) {
        options(form.elements.resKind, RESIDENT_KINDS.map((k) => [k, copy[`char_${k}`] ?? k]));
        options(form.elements.resRoom, world.spaces.map((s) => [s.id, this.roomName(s)]));
        const swatchBox = form.querySelector(".color-swatches");
        const swSig = this.residentColor;
        if (swatchBox.dataset.sig !== swSig || !swatchBox.childElementCount) {
          swatchBox.dataset.sig = swSig;
          swatchBox.replaceChildren(
            ...RESIDENT_COLORS.map((col) => {
              const btn = document.createElement("button");
              btn.type = "button";
              btn.className = "color-swatch-btn";
              btn.dataset.dioramaAction = "pick-color";
              btn.dataset.color = col;
              btn.style.background = col;
              btn.setAttribute("aria-pressed", String(col === this.residentColor));
              btn.setAttribute("aria-label", col);
              return btn;
            }),
          );
        }
        const submit = form.querySelector("[type=submit]");
        submit.textContent = copy[this.editingResidentId === "new" ? "saveResident" : "updateResident"];
        submit.disabled = this.pending;
      }
    }
  }

  openResidentForm(member = null) {
    const form = this.find(".plan-resident-form");
    if (!form) return;
    if (member) {
      this.editingResidentId = member.id;
      form.elements.resName.value = member.name;
      form.elements.resKind.value = member.kind;
      form.elements.resRoom.value = member.room_id;
      this.residentColor = member.color || RESIDENT_COLORS[0];
    } else {
      this.editingResidentId = "new";
      form.elements.resName.value = "";
      this.residentColor = RESIDENT_COLORS[(this.world?.residents?.length ?? 0) % RESIDENT_COLORS.length];
    }
    this.refresh();
  }

  async saveResident(event) {
    event.preventDefault();
    if (this.pending || !this.editingResidentId) return;
    const form = event.currentTarget;
    const name = form.elements.resName.value.trim();
    const kind = form.elements.resKind.value;
    const room_id = form.elements.resRoom.value;
    if (!name) return;
    const ok = this.editingResidentId === "new"
      ? await this.request("add_resident", { name, kind, room_id, color: this.residentColor })
      : await this.request("update_resident", { resident_id: this.editingResidentId, name, kind, room_id, color: this.residentColor });
    if (ok) {
      this.editingResidentId = null;
      this.refresh();
    }
  }

  refreshJournalDrawer() {
    if (!this.journalDrawerEl || !this.copy) return;
    const visible = !this.editing && this.journalOpen && !this.viewingMode;
    this.journalDrawerEl.hidden = !visible;
    if (!visible) return;
    const filter = this.find(".journal-filter-select");
    options(filter, [["all", this.copy.journalAll], ["residents", this.copy.journalResidents], ["memories", this.copy.journalMemories]], this.journalFilter);
    const participants = journalParticipants(this.room?.journal ?? [], this.room?.memories ?? [], this.copy.residentName);
    if (this.journalResident && !participants.some(([id]) => id === this.journalResident)) this.journalResident = "";
    options(this.find(".journal-resident-select"), [["", this.copy.journalAllResidents], ...participants], this.journalResident);
    const source = this.journalFilter === "memories" ? (this.room?.memories ?? []) : (this.room?.journal ?? []);
    const entries = [...source].reverse().filter((entry) => {
      const date = new Date(entry.at * 1000);
      const localDate = Number.isFinite(date.getTime())
        ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}` : "";
      return (!this.journalDate || localDate === this.journalDate)
        && (this.journalFilter !== "residents" || entry.event.startsWith("resident_"))
        && matchesParticipant(entry, this.journalResident);
    });
    const emptyEl = this.find(".journal-empty");
    const listEl = this.find(".journal-list");
    emptyEl.hidden = entries.length > 0;
    emptyEl.textContent = this.journalDate || this.journalResident || this.journalFilter !== "all" ? this.copy.journalNoMatches : this.copy.journalEmpty;
    const sig = JSON.stringify([this.copy.journalTitle, entries]);
    if (listEl.dataset.sig !== sig) {
      listEl.dataset.sig = sig;
      listEl.replaceChildren(...entries.map((entry) => {
        const li = document.createElement("li");
        const timeEl = document.createElement("time");
        timeEl.className = "journal-time";
        const dt = new Date(entry.at * 1000);
        if (Number.isFinite(dt.getTime())) {
          timeEl.dateTime = dt.toISOString();
          timeEl.textContent = dt.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
        }
        const textEl = document.createElement("span");
        const who = entry.resident_id === "mori" ? this.copy.residentName : entry.resident_name;
        let text = this.copy[`journal_${entry.event}`] ?? entry.event;
        if (entry.event === "habit_memory") text = text.replace("{habit}", this.copy[`habit_${entry.detail}`] ?? entry.detail);
        if (entry.event === "friend_memory") text = text.replace("{friend}", entry.detail);
        textEl.textContent = entry.event.startsWith("season_") ? text : `${who}${this.copy.residentName === "모리" ? "" : " "}${text}`;
        li.append(timeEl, textEl);
        return li;
      }));
    }
    this.refreshAlbum();
  }

  refreshAlbum() {
    const goals = this.find(".collection-goals");
    const unlocked = this.room?.unlocks ?? [];
    const members = this.world?.residents ?? [];
    const repetitions = Math.max(0, ...members.flatMap((m) => ["sleep", "cook", "play"].map((key) => m.habits?.[key] ?? 0)));
    const shared = Math.max(0, ...members.flatMap((m) => Object.values(m.affinity ?? {})));
    const progress = { blush: [0, 1], lavender: [repetitions, 4], gold: [Math.floor(shared / 60), 60] };
    const goalSignature = JSON.stringify([this.copy.collectionTitle, unlocked, progress]);
    if (goals.dataset.signature !== goalSignature) {
      goals.dataset.signature = goalSignature;
      goals.replaceChildren();
      for (const finish of ["blush", "lavender", "gold"]) {
        const item = document.createElement("li");
        const earned = unlocked.includes(finish);
        item.textContent = `${earned ? "✓" : "○"} ${this.copy[`goal_${finish}`]} — ${this.copy[`finish_${finish}`]} (${earned ? this.copy.collectionEarned : this.copy.collectionLocked})`;
        const [value, max] = progress[finish];
        const meter = document.createElement("progress");
        meter.max = max;
        meter.value = earned ? max : Math.min(max, value);
        meter.setAttribute("aria-label", this.copy[`goal_${finish}`]);
        item.append(document.createElement("br"), meter, ` ${meter.value}/${max}${finish === "gold" ? " " + this.copy.minutes : ""}`);
        goals.append(item);
      }
    }
    const container = this.find(".album-photos");
    try {
      const photos = readAlbum(localStorage);
      container.replaceChildren(...photos.map((photo, index) => {
        const figure = document.createElement("figure");
        const img = document.createElement("img");
        img.src = photo.data;
        img.alt = this.copy.albumPhoto;
        const caption = document.createElement("figcaption");
        caption.textContent = new Date(photo.at).toLocaleString();
        const remove = document.createElement("button");
        remove.type = "button";
        remove.dataset.dioramaAction = "delete-photo";
        remove.dataset.photoIndex = String(index);
        remove.textContent = this.copy.deletePhoto;
        figure.append(img, caption, remove);
        return figure;
      }));
      this.find('[data-diorama-action="capture-photo"]').disabled = !this.renderer || this.contextLost || photos.length >= ALBUM_LIMIT;
    } catch {
      container.replaceChildren();
      this.find(".album-status").textContent = this.copy.albumError;
    }
  }

  capturePhoto() {
    try {
      if (!this.renderer || this.contextLost) throw new Error("renderer unavailable");
      this.renderer.render(performance.now(), 0, !this.reducedMotion.matches);
      const canvas = document.createElement("canvas");
      const scale = Math.min(1, 480 / Math.max(this.canvas.width, this.canvas.height));
      canvas.width = Math.max(1, Math.round(this.canvas.width * scale));
      canvas.height = Math.max(1, Math.round(this.canvas.height * scale));
      canvas.getContext("2d").drawImage(this.canvas, 0, 0, canvas.width, canvas.height);
      savePhoto(localStorage, canvas.toDataURL("image/jpeg", 0.72), Date.now());
      this.find(".album-status").textContent = this.copy.albumSaved;
      this.refreshAlbum();
    } catch {
      this.find(".album-status").textContent = this.copy.albumError;
    }
  }

  syncStageButtons() {
    const hasBindings = Boolean(this.world?.bindings && Object.keys(this.world.bindings).length);
    const sensorBtn = this.find('[data-diorama-action="show-sensors"]');
    if (sensorBtn) {
      sensorBtn.hidden = this.editing || !hasBindings;
      sensorBtn.setAttribute("aria-pressed", String(this.showSensors));
    }
    const journalBtn = this.find('[data-diorama-action="journal"]');
    if (journalBtn) {
      journalBtn.hidden = this.editing;
      journalBtn.setAttribute("aria-pressed", String(this.journalOpen));
    }
  }

  async toggleLamp() {
    if (!this.room?.lamp.entity_id) await this.openLampDialog();
    else {
      await this.request("light", {
        entity_id: this.room.lamp.entity_id,
        on: this.room.lamp.state === "off",
      });
    }
  }

  selectRoom(roomId, lightId, itemId, openingId, doorSelection = null, lampSelected = false) {
    this.bindingToken = (this.bindingToken ?? 0) + 1;
    this.loadingBindings = false;
    this.roomId = roomId;
    this.lightId = lightId;
    this.itemId = itemId;
    this.openingId = openingId;
    this.doorSelection = doorSelection;
    this.lampSelected = Boolean(lampSelected);
    this.nextRoomId = null;
    this.nextLightId = null;
    this.nextItemId = null;
    if (this.draft && this.draft.roomId !== roomId) this.cancelPlacement(false);
    this.cancelOpeningPlacement(false);
    this.mode = "";
    this.refresh();
    this.onHeadingChange?.();
  }

  async clicked(event) {
    const button = event.target.closest("[data-diorama-action]");
    if (!button) return;
    const action = button.dataset.dioramaAction;

    if (action === "ambient-sound") {
      const status = this.find(".ambient-status");
      try {
        if (this.ambient.enabled) await this.ambient.mute();
        else await this.ambient.enable(!document.hidden && this.stageVisible && !this.root.hidden);
        status.textContent = "";
      } catch {
        void this.ambient.dispose().catch(() => {});
        status.textContent = this.copy.ambientUnavailable;
      }
      button.setAttribute("aria-pressed", String(this.ambient.enabled));
      button.textContent = this.copy[this.ambient.enabled ? "ambientMute" : "ambientEnable"];
      return;
    }
    if (action === "open-more-info") {
      const info = this.selectedObjectInfo();
      if (info) this.openMoreInfo(linkedEntityForHit({ type: info.targetType, id: info.id }, this.room, this.world));
      return;
    }
    if (action === "refresh-areas") { void this.loadAreas(); return; }
    if (action === "import-area-name") {
      const area = this.areas?.find((item) => item.id === this.find(".room-area-form [name=area]").value);
      if (area && !this.pending) await this.request("rename_space", { room_id: this.roomId, name: area.name });
      return;
    }
    if (action === "interact-resident") {
      if (!this.editing && this.live && !this.pending) {
        await this.request("interact_resident", { resident_id: this.selectedResidentId, interaction: button.dataset.interaction });
      }
      return;
    }
    if (action === "select-live-resident") {
      const id = button.dataset.residentId;
      this.residentCardOpen = id !== this.selectedResidentId || !this.residentCardOpen;
      this.selectedResidentId = id;
      this.refreshLiveResident();
      this.overlayCache = null;
      this.wake();
      return;
    }
    if (action === "close-resident") {
      this.residentCardOpen = false;
      this.refreshLiveResident();
      this.portraitButtons.get(this.selectedResidentId)?.focus();
      this.overlayCache = null;
      this.wake();
      return;
    }
    if (action === "capture-photo") {
      this.capturePhoto();
      return;
    }
    if (action === "delete-photo") {
      try {
        deletePhoto(localStorage, Number(button.dataset.photoIndex));
        this.find(".album-status").textContent = "";
        this.refreshAlbum();
      } catch {
        this.find(".album-status").textContent = this.copy.albumError;
      }
      return;
    }
    if (action === "auto-cutaway") {
      this.autoCutaway = !this.autoCutaway;
      this.renderer?.setAutoCutaway(this.autoCutaway);
      button.setAttribute("aria-pressed", String(this.autoCutaway));
      this.wake();
      return;
    }
    if (action === "toggle-thought") {
      this.showThoughts = !this.showThoughts;
      button.setAttribute("aria-pressed", String(this.showThoughts));
      this.refresh();
      return;
    }
    if (action === "viewing-mode") {
      this.viewingMode = !this.viewingMode;
      this.refresh();
      return;
    }
    if (action === "toggle-editor") {
      const sidebar = this.find(".diorama-sidebar");
      const collapsed = sidebar.toggleAttribute("data-collapsed");
      button.setAttribute("aria-expanded", String(!collapsed));
      return;
    }
    if (action === "zoom-in" || action === "zoom-out") {
      this.renderer?.zoom(action === "zoom-in" ? -100 : 100);
      this.wake();
      return;
    }

    if (action === "focus-resident") {
      const member = this.world?.residents?.find((r) => r.id === this.selectedResidentId);
      const roomId = member ? member.current_room_id : (this.room?.resident?.visit?.room_id || this.room?.id);
      if (roomId && this.world?.spaces.some((space) => space.id === roomId)) {
        this.selectRoom(roomId);
        this.focusRoomView(roomId);
      }
      return;
    }

    if (["top-view", "whole-home", "reset-view", "focus-room", "show-sensors", "journal", "close-journal"].includes(action)) {
      if (action === "top-view") {
        this.topView = !this.topView;
        this.renderer?.setTopView(this.topView);
      } else if (action === "whole-home") {
        this.showWholeHomeView();
        return;
      } else if (action === "reset-view") {
        this.topView = false;
        this.renderer?.resetCamera();
      } else if (action === "focus-room") {
        if (this.focused) this.showWholeHomeView();
        else this.focusRoomView(this.roomId);
        return;
      } else if (action === "show-sensors") {
        this.showSensors = !this.showSensors;
      } else if (action === "journal") {
        this.journalOpen = !this.journalOpen;
      } else if (action === "close-journal") {
        this.journalOpen = false;
      }
      this.refresh();
      this.wake();
      return;
    }

    if (["edit-tab", "picker-tab"].includes(action)) {
      if (action === "edit-tab") {
        this.preserveScroll(() => {
          this.editTab = button.dataset.editTab;
          this.refresh();
        });
      } else {
        this.preserveScroll(() => {
          this.pickerCategory = button.dataset.category;
          this.refreshFurniturePicker();
        });
      }
      return;
    }

    if (action === "toggle-fixture") {
      const light = this.world?.lights.find(({ id }) => id === button.dataset.lightId);
      if (!light) return;
      if (this.editing) {
        this.preserveScroll(() => {
          this.editTab = "objects";
          this.selectRoom(this.roomId, light.id, undefined, undefined, null, false);
        });
        return;
      }
      if (!this.pending && light.state !== "unavailable") {
        this.selectRoom(this.roomId, undefined, undefined);
        await this.request("set_fixture", {
          light_id: light.id,
          entity_id: light.entity_id,
          on: light.state === "off",
        });
      }
      return;
    }

    if (this.pending) return;

    if ([
      "cancel", "create-room", "move-space", "add-fixture", "move-object",
      "furniture-kind", "opening-kind",
    ].includes(action)) {
      this.bindingToken = (this.bindingToken ?? 0) + 1;
      this.loadingBindings = false;
    }

    switch (action) {
      case "create-room":
        this.mode = "create-room";
        this.addKind = null;
        break;
      case "move-space": {
        const form = this.find(".plan-add-room");
        this.mode = "move-space";
        this.moveOrigin = this.world.spaces.find(({ id }) => id === this.roomId);
        const door = this.world.doors.find(({ rooms }) => rooms.includes(this.roomId));
        this.moveAnchor = door.rooms.find((id) => id !== this.roomId);
        const anchor = this.world.spaces.find(({ id }) => id === this.moveAnchor);
        if (door.axis === "vertical") {
          form.elements.side.value = this.moveOrigin.x < anchor.x ? "west" : "east";
          form.elements.offset.value = this.moveOrigin.y - anchor.y;
        } else {
          form.elements.side.value = this.moveOrigin.y < anchor.y ? "north" : "south";
          form.elements.offset.value = this.moveOrigin.x - anchor.x;
        }
        break;
      }
      case "offset-down":
      case "offset-up": {
        const input = this.find(".plan-add-room [name=offset]");
        input.stepUp(Number(button.dataset.offset));
        break;
      }
      case "add-fixture":
        this.preserveScroll(() => {
          this.editTab = "objects";
          this.beginPlacement("add");
        });
        return;
      case "furniture-kind":
        this.preserveScroll(() => {
          this.editTab = "objects";
          this.beginPlacement("add-furniture", button.dataset.kind);
        });
        return;
      case "opening-kind":
        this.preserveScroll(() => {
          this.editTab = "objects";
          this.beginOpeningPlacement(button.dataset.kind);
        });
        return;
      case "undo-move":
        void this.replayFurnitureMove(true);
        return;
      case "redo-move":
        void this.replayFurnitureMove(false);
        return;
      case "duplicate-object": {
        const item = this.furniture;
        if (item) {
          const rotation = this.world?.rotations?.[item.id] ?? 0;
          this.beginPlacement("add-furniture", item.kind);
          this.draft.rotation = rotation;
          this.renderer?.setDraft({ ...this.draft, size: this.draftSize(this.draft) });
          this.wake();
        }
        return;
      }
      case "move-object":
        this.moveSelectedObject();
        return;
      case "rotate-object":
        if (this.furniture) {
          void this.rotateFurnitureWithHistory(this.furniture);
        }
        return;
      case "rotate-draft":
        this.rotateDraft();
        return;
      case "delete-object":
        this.deleteSelectedObject();
        return;
      case "new-resident":
        this.openResidentForm(null);
        return;
      case "edit-resident": {
        const member = this.world?.residents?.find((r) => r.id === button.dataset.residentId);
        if (member) this.openResidentForm(member);
        return;
      }
      case "remove-resident": {
        const id = button.dataset.residentId;
        if (id && window.confirm(this.copy.confirmResident)) {
          if (this.editingResidentId === id) this.editingResidentId = null;
          void this.request("remove_resident", { resident_id: id });
        }
        return;
      }
      case "cancel-resident":
        this.editingResidentId = null;
        this.refresh();
        return;
      case "pick-color":
        this.residentColor = button.dataset.color;
        this.refresh();
        return;
      case "remove-opening-draft":
        void this.removeSelectedOpening();
        return;
      case "remove-placement":
        void this.removeObject(
          this.draft?.targetType === "lamp"
            ? "lamp"
            : this.draft?.kind ? "furniture" : "fixture",
        );
        return;
      case "remove-space":
        if (window.confirm(this.copy.confirmRoom)) {
          void this.request("remove_space", { room_id: this.roomId });
        }
        return;
      case "connect-existing":
        void this.showBindings("connect-existing");
        return;
      case "link-entity":
        if (this.fixture) {
          void this.showBindings("bind");
        } else if (this.lampSelected) {
          void this.showBindings("bind-lamp");
        } else if (this.furniture || this.opening) {
          void this.showBindings("bind-object");
        }
        return;
      case "unlink-entity":
        void this.unlinkSelectedEntity();
        return;
      case "toggle-linked":
        void this.toggleLinkedEntity();
        return;
      case "cancel":
        this.preserveScroll(() => {
          this.cancelPlacement(false);
          this.cancelOpeningPlacement(false);
          this.mode = "";
          this.addKind = null;
          this.refresh();
        });
        return;
    }
    this.refresh();
  }

  updateSelectedRoomLabel() {
    const space = this.world?.spaces.find(({ id }) => id === this.roomId);
    this.selectedRoomLabel = space && this.copy ? this.roomName(space, this.world, this.copy) : "";
    if (this.roomBadgeEl && this.roomBadgeEl.textContent !== this.selectedRoomLabel) {
      this.roomBadgeEl.textContent = this.selectedRoomLabel;
    }
    if (this.roomBadgeEl && !this.selectedRoomLabel) this.roomBadgeEl.hidden = true;
  }

  updateBookReason() {
    const trace = this.room?.book?.trace;
    if (!this.bookReasonEl) return;
    if (!trace || !this.reasonOpen || !this.copy) {
      this.bookReasonEl.hidden = true;
      return;
    }
    this.bookReasonEl.textContent = this.copy[trace.reason] ?? "";
  }

  setText(selector, value) {
    const element = this.root.querySelector(selector);
    if (element && element.textContent !== value) element.textContent = value;
  }

  updateFloatingOverlays(time) {
    if (!this.overlayCache || time - this.overlayCache.at > 1000) {
      const stage = this.find(".diorama-stage").getBoundingClientRect();
      const obstacles = [...this.root.querySelectorAll(".diorama-weather, .diorama-hint, .viewing-toggle, .live-residents, .diorama-camera-bar, .diorama-live-status, .diorama-book-reason, .diorama-entity-badge, .diorama-journal-drawer, .diorama-sensor-pill")]
        .filter((el) => !el.hidden && el.getClientRects().length)
        .map((el) => {
          const rect = el.getBoundingClientRect();
          return { left: rect.left - stage.left, right: rect.right - stage.left, top: rect.top - stage.top, bottom: rect.bottom - stage.top };
        });
      this.overlayCache = { at: time, obstacles, width: stage.width, height: stage.height };
    }
    if (this.roomBadgeEl && this.renderer && this.selectedRoomLabel) {
      const pos = this.editing ? this.renderer.projectRoomLabel(this.roomId) : null;
      if (!this.editing || !pos?.visible) {
        this.roomBadgeEl.hidden = true;
      } else {
        this.roomBadgeEl.hidden = false;
        this.roomBadgeEl.style.transform = `translate3d(${pos.x.toFixed(1)}px, ${pos.y.toFixed(1)}px, 0) translate(-50%, -100%)`;
      }
    }
    if (this.bookReasonEl && this.renderer && this.reasonOpen && this.room?.book?.trace) {
      const pos = this.renderer.projectBookLabel();
      if (!pos?.visible) {
        this.bookReasonEl.hidden = true;
      } else {
        this.bookReasonEl.hidden = false;
        this.bookReasonEl.style.transform = `translate3d(${pos.x.toFixed(1)}px, ${pos.y.toFixed(1)}px, 0) translate(-50%, -100%)`;
      }
    }
    if (this.entityBadgeEl && this.renderer) {
      const valid = !this.editing && this.liveEntityTarget && (
        (this.liveEntityTarget.type === "resident" && !this.showThoughts) || this.world?.bindings?.[this.liveEntityTarget.key]
      );
      const pos = valid ? this.renderer.projectTargetLabel(this.liveEntityTarget) : null;
      if (!valid || !pos?.visible) {
        this.entityBadgeEl.hidden = true;
      } else {
        this.entityBadgeEl.hidden = false;
        this.entityBadgeEl.style.transform = `translate3d(${pos.x.toFixed(1)}px, ${pos.y.toFixed(1)}px, 0) translate(-50%, -100%)`;
      }
    }
    const thought = this.thoughtEl;
    if (thought && this.renderer && this.copy) {
      const member = this.world?.residents?.find((r) => r.id === this.selectedResidentId);
      const selectedExists = this.selectedResidentId === "mori" || Boolean(member);
      const mori = this.room?.resident;
      const moriRoom = mori?.visit?.room_id || this.room?.id;
      const moriState = mori ? { ...mori, temperature: this.room?.environment?.room_temperatures?.[moriRoom] } : null;
      const key = selectedExists ? residentThought(member, moriState) : null;
      const pos = key && !this.editing && !this.viewingMode && this.showThoughts
        ? this.renderer.projectTargetLabel({ type: "resident", id: this.selectedResidentId }) : null;
      if (!pos?.visible) {
        thought.hidden = true;
      } else {
        const text = `${this.copy[`emotion_${key}`]} · ${this.copy[`thought_${key}`]}`;
        if (thought.textContent !== text) thought.textContent = text;
        thought.hidden = false;
        thought.style.transform = `translate3d(${pos.x.toFixed(1)}px, ${(pos.y - 8).toFixed(1)}px, 0) translate(-50%, -100%)`;
        const cache = this.overlayCache;
        const width = Math.min(190, cache.width * 0.48);
        if (!bubbleFits(pos.x, pos.y - 8, width, 44, cache.width, cache.height, cache.obstacles)) thought.hidden = true;
      }
    }
    if (this.sensorLayerEl && this.renderer && this.copy) {
      const active = !this.editing && this.showSensors && this.world?.bindings;
      this.sensorLayerEl.hidden = !active;
      if (active) {
        const projected = this.renderer.projectAllBindings(this.world.bindings);
        const seenKeys = new Set();
        for (const item of projected) {
          seenKeys.add(item.key);
          let pill = this.sensorPills.get(item.key);
          if (!pill) {
            pill = document.createElement("span");
            pill.className = "diorama-sensor-pill";
            this.sensorPills.set(item.key, pill);
            this.sensorLayerEl.appendChild(pill);
          }
          const label = this.world.labels?.[item.key] || item.binding.name;
          const text = `${label}: ${this.formatEntityState(item.binding)}`;
          if (pill.textContent !== text) pill.textContent = text;
          pill.hidden = false;
          pill.style.transform = `translate3d(${item.x.toFixed(1)}px, ${item.y.toFixed(1)}px, 0) translate(-50%, -100%)`;
        }
        for (const [key, pill] of this.sensorPills) {
          if (!seenKeys.has(key)) {
            pill.remove();
            this.sensorPills.delete(key);
          }
        }
      }
    }
  }

  renderFrame(time) {
    this.frame = undefined;
    if (this.root.hidden || document.hidden || !this.stageVisible || !this.root.isConnected || !this.renderer || this.contextLost) return;
    if (!frameDue(time, this.lastRenderTime, this.frameRate)) {
      this.frame = requestAnimationFrame(this.renderFrame);
      return;
    }
    const dt = this.prevTime ? Math.min(0.1, (time - this.prevTime) / 1000) : 0.016;
    this.prevTime = time;
    this.lastRenderTime = time;
    const gl = this.renderer.renderer.getContext();
    if (gl.isContextLost()) return;
    try { this.renderer.render(time, dt, !this.reducedMotion.matches); }
    catch (error) { if (gl.isContextLost()) return; throw error; }
    this.updateFloatingOverlays(time);
    if (!this.reducedMotion.matches || this.renderer.isSettling()) {
      this.frame = requestAnimationFrame(this.renderFrame);
    } else {
      this.prevTime = undefined;
    }
  }
}
