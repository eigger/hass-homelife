import { hudIcon } from "../hud-icons.js";
import { MAX_ROOM_SIZE } from "../scene/shared.js";

const cameraDirectionButtons = ["rotateLeft", "panForward", "rotateRight", "panLeft", "panBack", "panRight"]
  .map((control) => `<button type="button" data-diorama-action="camera-direction" data-direction="${control}" data-diorama-label="${control}" data-diorama-title="${control}">${hudIcon(control)}</button>`)
  .join("");

export const dioramaLayout = `
  <section class="diorama-workspace">
    <div class="diorama-main">
      <div class="diorama-stage">
        <canvas tabindex="0" data-diorama-label="cameraMovement" aria-keyshortcuts="W A S D Q E ArrowLeft ArrowRight ArrowUp ArrowDown"></canvas>
        <div class="diorama-loading" role="status" aria-live="polite" hidden>
          <div class="loading-card">
            <strong class="loading-title"></strong>
            <progress class="loading-bar" max="100" value="20"></progress>
            <span class="loading-label"></span>
          </div>
        </div>
        <div class="diorama-asset-progress" role="status" aria-live="polite" hidden>
          <span class="asset-progress-label"></span>
          <progress class="asset-progress-bar" max="100" value="60"></progress>
        </div>
        <section class="live-residents" aria-label="Residents" data-diorama-label="liveResidentPicker" hidden>
          <div class="resident-portraits" role="group" data-diorama-label="liveResidentPicker"></div>
          <div class="resident-home-notices" aria-live="polite" aria-relevant="additions text" hidden></div>
          <div class="resident-away" aria-live="polite" data-diorama-label="awayTitle" hidden></div>
          <div class="resident-requests" aria-live="polite" aria-relevant="additions text" data-diorama-label="requestsTitle" hidden></div>
          <details class="snowman-card" hidden></details>
          <div id="resident-card" class="live-resident-card" hidden>
            <div class="resident-card-head"><strong class="live-resident-name"></strong><button type="button" class="resident-card-close" data-diorama-action="close-resident" data-diorama-label="closeResident">${hudIcon("close")}</button></div>
            <div class="live-resident-detail" aria-live="polite">
              <span class="live-resident-activity"></span>
              <span class="live-resident-project"></span>
              <span class="live-resident-kind"></span><span class="live-resident-room"></span><span class="live-resident-temperature"></span>
              <span class="live-resident-personality"></span><span class="live-resident-habit"></span><span class="live-resident-affinity"></span>
              <span class="live-resident-adaptation"></span><span class="live-resident-adaptation-asks"></span>
            </div>
            <div class="live-resident-needs" hidden>
              <label><span data-diorama-text="needEnergy"></span><meter min="0" max="100" class="need-energy"></meter><output class="need-energy-value"></output></label>
              <label><span data-diorama-text="needHunger"></span><meter min="0" max="100" class="need-hunger"></meter><output class="need-hunger-value"></output></label>
              <label><span data-diorama-text="needFun"></span><meter min="0" max="100" class="need-fun"></meter><output class="need-fun-value"></output></label>
            </div>
            <div class="resident-player">
              <p class="player-dialog" role="status"></p>
              <div class="player-actions">
                <button type="button" data-diorama-action="interact-resident" data-interaction="greet" data-diorama-text="interactionGreet"></button>
                <button type="button" data-diorama-action="interact-resident" data-interaction="play" data-diorama-text="interactionPlay"></button>
                <button type="button" data-diorama-action="interact-resident" data-interaction="pet" data-diorama-text="interactionPet" hidden></button>
                <button type="button" data-diorama-action="toggle-snacks" data-diorama-text="snackGive" aria-expanded="false" aria-controls="resident-snacks"></button>
                <button type="button" data-diorama-action="ask-home-conditions" data-diorama-text="homeAskConditions" aria-expanded="false" aria-controls="resident-home-conditions"></button>
              </div>
              <div id="resident-snacks" class="player-actions resident-snacks" hidden>
                ${["cookie", "fruit", "tea", "pet_treat", "battery"].map((snack) => `<button type="button" data-diorama-action="give-snack" data-snack="${snack}" data-diorama-text="snack_${snack}"></button>`).join("")}
              </div>
              <p class="resident-snack-note" hidden></p>
              <div id="resident-home-conditions" class="resident-home-conditions" hidden>
                <label><span data-diorama-text="homeSensorRoom"></span><select class="home-conditions-room"></select></label>
                <p class="home-conditions-summary" role="status"></p>
                <div class="home-conditions-readings"></div>
                <p class="home-conditions-forecast" role="status"></p>
              </div>
            </div>
            <p class="live-resident-thought" hidden></p>
            <div class="resident-card-actions"><button type="button" data-diorama-action="toggle-thought" data-diorama-text="showThoughts" aria-pressed="true"></button><button type="button" data-diorama-action="focus-resident" data-diorama-text="focusResident"></button></div>
          </div>
        </section>
        <button type="button" class="auto-camera" data-diorama-action="auto-camera" data-diorama-text="autoCamera" aria-pressed="false" hidden></button>
        <button type="button" class="viewing-toggle" data-diorama-action="viewing-mode" aria-pressed="false"></button>
        <div class="diorama-weather" role="status" data-diorama-title="lightingWeatherHint">
          <span class="weather-indicator" aria-hidden="true"></span>
          <div>
            <strong class="weather-current"></strong>
            <span class="weather-place"></span>
          </div>
        </div>
        <span class="diorama-room-badge" hidden></span>
        <div class="diorama-plan-labels" hidden></div>
        <div class="wall-handles" hidden aria-hidden="true">${["north", "east", "south", "west"].map((side) => `<div class="wall-handle" data-side="${side}"></div>`).join("")}</div>
        <div class="wall-drag-box" hidden>
          <p class="wall-drag-status" role="status"></p>
          <button type="button" class="wall-drag-apply" data-diorama-text="apply" hidden></button>
          <button type="button" class="wall-drag-cancel" data-diorama-text="cancel" hidden></button>
        </div>
        <div class="diorama-book-reason" role="status" hidden></div>
        <div class="diorama-entity-badge" role="status" hidden></div>
        <div class="diorama-thought" aria-hidden="true" hidden></div>
        <div class="diorama-sensor-layer" hidden></div>
        <div class="diorama-journal-drawer" hidden>
          <div class="journal-head">
            <strong data-diorama-text="journalTitle"></strong>
            <button type="button" class="journal-close" data-diorama-action="close-journal" data-diorama-text="cancel"></button>
          </div>
          <div class="journal-tabs" role="tablist">
            <button type="button" role="tab" id="journal-tab-journal" aria-controls="journal-panel-journal" data-diorama-action="journal-tab" data-journal-tab="journal" data-diorama-text="journalTab"></button>
            <button type="button" role="tab" id="journal-tab-book" aria-controls="journal-panel-book" data-diorama-action="journal-tab" data-journal-tab="book" data-diorama-text="bookTab"></button>
          </div>
          <div id="journal-panel-journal" class="journal-panel" role="tabpanel" aria-labelledby="journal-tab-journal">
          <details class="highlights">
            <summary data-diorama-text="highlightsTitle"></summary>
            <ul class="highlight-list"></ul>
            <p class="highlights-empty" data-diorama-text="highlightsEmpty"></p>
          </details>
          <details class="newsletter">
            <summary data-diorama-text="newsletterTitle"></summary>
            <p class="newsletter-empty" data-diorama-text="newsletterPending"></p>
            <div class="newsletter-issue" hidden>
              <select class="newsletter-month" data-diorama-label="newsletterMonth"></select>
              <p class="newsletter-range"></p>
              <p class="newsletter-partial" data-diorama-text="newsletterPartial"></p>
              <section data-section="works"><strong data-diorama-text="newsletterWorks"></strong><ul class="newsletter-list"></ul></section>
              <section data-section="together"><strong data-diorama-text="newsletterTogether"></strong><ul class="newsletter-list"></ul></section>
              <section data-section="season"><strong data-diorama-text="newsletterSeason"></strong><ul class="newsletter-list"></ul></section>
              <p class="newsletter-quiet" data-diorama-text="newsletterQuiet"></p>
              <small data-diorama-text="newsletterNote"></small>
            </div>
          </details>
          <details class="works"><summary></summary><div class="work-gallery"></div></details>
          <label class="journal-filter"><span data-diorama-text="journalFilter"></span><select class="journal-filter-select"></select></label>
          <label class="journal-filter"><span data-diorama-text="journalResident"></span><select class="journal-resident-select"></select></label>
          <label class="journal-filter"><span data-diorama-text="journalDate"></span><input type="date" class="journal-date"></label>
          <ul class="journal-list"></ul>
          <p class="journal-empty" data-diorama-text="journalEmpty" hidden></p>
          <section class="shared-photo-album" aria-labelledby="shared-photo-title">
            <h3 id="shared-photo-title" data-diorama-text="sharedPhotoTitle" tabindex="-1"></h3>
            <p class="album-note" data-diorama-text="sharedPhotoNote"></p>
            <p class="shared-photo-album-status" role="status"></p>
            <ul class="shared-photo-list"></ul>
          </section>
          <div class="album-head"><strong data-diorama-text="albumTitle"></strong><button type="button" data-diorama-action="capture-photo" data-diorama-text="capturePhoto"></button></div>
          <p class="album-note" data-diorama-text="albumLocalNote"></p>
          <p class="album-status" role="status"></p>
          <div class="album-photos"></div>
          </div>
          <div id="journal-panel-book" class="journal-panel" role="tabpanel" aria-labelledby="journal-tab-book" tabindex="0" hidden></div>
        </div>
        <div class="diorama-live-status" aria-live="polite" hidden></div>
        <span class="throw-preview" hidden aria-hidden="true">⚾</span>
        <div class="diorama-camera-bar" role="group" data-diorama-label="cameraControls">
          <output class="photo-shutter-status" role="status"></output>
          <button type="button" data-diorama-action="take-shared-photo" data-diorama-label="sharedPhotoTake" data-diorama-title="sharedPhotoTake" hidden>${hudIcon("camera")}</button>
          <button type="button" class="throw-ball" data-diorama-title="throwBall" data-diorama-label="throwBall" aria-pressed="false" hidden>⚾</button>
          <span class="throw-hint" data-diorama-text="throwBall" role="status"></span>
          <button type="button" data-diorama-action="zoom-in" data-diorama-label="zoomIn" data-diorama-title="zoomIn">${hudIcon("zoomIn")}</button>
          <button type="button" data-diorama-action="zoom-out" data-diorama-label="zoomOut" data-diorama-title="zoomOut">${hudIcon("zoomOut")}</button>
          <button type="button" data-diorama-action="show-sensors" data-diorama-label="showSensors" data-diorama-title="showSensors" aria-pressed="false">${hudIcon("sensors")}</button>
          <button type="button" data-diorama-action="journal" data-diorama-label="journalButton" data-diorama-title="journalButton" aria-pressed="false">${hudIcon("journal")}</button>
          <details class="camera-settings">
            <summary data-diorama-label="cameraControls" data-diorama-title="cameraControls">${hudIcon("viewSettings")}</summary>
            <div class="camera-menu">
              <small data-diorama-text="cameraKeys"></small>
              <button type="button" data-diorama-action="ambient-sound" data-diorama-text="ambientEnable" aria-pressed="false"></button>
              <span class="ambient-status" role="status"></span>
              <button type="button" data-diorama-action="auto-cutaway" data-diorama-text="autoCutaway" aria-pressed="true"></button>
              <button type="button" data-diorama-action="top-view" data-diorama-text="topView" aria-pressed="false"></button>
              <button type="button" data-diorama-action="whole-home" data-diorama-text="wholeHome" hidden></button>
              <button type="button" data-diorama-action="reset-view" data-diorama-text="frontView"></button>
              <label class="quality-control"><span data-diorama-text="graphicsQuality"></span><select class="quality-select"><option value="low" data-diorama-text="qualityLow"></option><option value="balanced" data-diorama-text="qualityBalanced"></option><option value="high" data-diorama-text="qualityHigh"></option></select></label>
              <label class="tilt-shift-control"><input type="checkbox" class="tilt-shift-toggle"><span data-diorama-text="tiltShiftLabel"></span></label>
              <label class="frame-rate-control"><span data-diorama-text="frameRate"></span><select class="frame-rate-select"><option value="15">15 fps</option><option value="30" selected>30 fps</option><option value="60">60 fps</option></select></label>
              <label class="orientation-control"><span data-diorama-text="skyHeading"></span><select class="orientation-select"><option value="south" data-diorama-text="headingSouth"></option><option value="north" data-diorama-text="headingNorth"></option><option value="east" data-diorama-text="headingEast"></option><option value="west" data-diorama-text="headingWest"></option></select></label>
            </div>
          </details>
          <button type="button" class="camera-pad-toggle" data-diorama-action="toggle-camera-pad" data-diorama-label="cameraPad" data-diorama-title="cameraPad" aria-expanded="false">${hudIcon("move")}</button>
        </div>
        <div class="camera-direction-pad" role="group" data-diorama-label="cameraMovement">${cameraDirectionButtons}</div>
        <p class="diorama-fallback" data-text="dioramaUnavailable" hidden></p>
      </div>
      <div class="diorama-summary-bar" hidden>
        <p class="plan-summary" aria-live="polite"></p>
        <span class="diorama-hint" data-text="dioramaOrbitHint"></span>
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
      <div class="edit-tabs" role="tablist" data-diorama-label="editTabLabel">
        <button id="edit-tab-objects" type="button" role="tab" aria-controls="edit-panel-objects" data-diorama-action="edit-tab" data-edit-tab="objects" data-diorama-text="editTabObjects" aria-selected="true"></button>
        <button id="edit-tab-rooms" type="button" role="tab" aria-controls="edit-panel-rooms" data-diorama-action="edit-tab" data-edit-tab="rooms" data-diorama-text="editTabRooms" aria-selected="false"></button>
        <button id="edit-tab-residents" type="button" role="tab" aria-controls="edit-panel-residents" data-diorama-action="edit-tab" data-edit-tab="residents" data-diorama-text="editTabResidents" aria-selected="false"></button>
        <button id="edit-tab-settings" type="button" role="tab" aria-controls="edit-panel-settings" data-diorama-action="edit-tab" data-edit-tab="settings" data-diorama-text="editTabSettings" aria-selected="false"></button>
      </div>
      <div class="object-history" hidden>
        <button type="button" data-diorama-action="undo-move" data-diorama-text="undoMove"></button>
        <button type="button" data-diorama-action="redo-move" data-diorama-text="redoMove"></button>
      </div>
      <div id="edit-panel-objects" class="edit-panel" role="tabpanel" aria-labelledby="edit-tab-objects" data-edit-panel="objects">
        <button type="button" class="object-add-entry" data-diorama-action="open-object-add" data-diorama-text="addFurniture"></button>
        <button type="button" class="object-add-back" data-diorama-action="close-object-add" data-diorama-text="cancel" hidden></button>
        <form class="plan-placement" hidden>
          <p class="placement-hint" role="status"></p>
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
            <button class="confirm-placement" type="submit" data-diorama-text="apply"></button>
            <button type="button" data-diorama-action="rotate-draft" data-diorama-text="rotateObject" hidden></button>
            <button type="button" data-diorama-action="cancel" data-diorama-text="cancelPlacement"></button>
          </div>
        </form>
        <form class="opening-placement" hidden>
          <p class="placement-hint" data-diorama-text="placeOpeningHint"></p>
          <p class="opening-status" role="status"></p>
          <details class="placement-details">
            <summary data-diorama-text="wallPosition"></summary>
            <div class="opening-selects">
              <label><span data-diorama-text="targetRoom"></span><select name="room"></select></label>
              <label><span data-diorama-text="wallSide"></span><select name="side"></select></label>
              <label><span data-diorama-text="wallSlot"></span><select name="offset"></select></label>
            </div>
          </details>
          <div class="placement-actions">
            <button class="confirm-placement" type="submit" data-diorama-text="apply"></button>
            <button type="button" data-diorama-action="cancel" data-diorama-text="cancelPlacement"></button>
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
          <p class="object-destructive-status" role="status"></p>
          <details class="editor-details object-details">
            <summary data-diorama-text="objectDetails"></summary>
            <div class="editor-detail-content">
              <form class="object-rename-form" hidden>
                <label><span data-diorama-text="objectCustomName"></span><input name="objectName" maxlength="40"></label>
                <button type="submit" data-diorama-text="saveObjectName"></button>
              </form>
              <form class="soil-threshold-form" hidden>
                <label><span data-diorama-text="soilThreshold"></span><input type="number" name="threshold" min="1" max="95" step="1" required></label>
                <button type="submit" data-diorama-text="saveSoilThreshold"></button>
                <p data-diorama-text="soilThresholdHelp"></p>
              </form>
              <form class="furniture-finish-form" hidden>
                <strong data-diorama-text="furnitureFinish"></strong>
                <label><span data-diorama-text="finishColor"></span><select name="color"></select></label>
                <label><span data-diorama-text="finishMaterial"></span><select name="material"></select></label>
                <button type="submit" data-diorama-text="applyFinish"></button>
              </form>
              <form class="opening-finish-form" hidden>
                <strong data-diorama-text="openingFinish"></strong>
                <label><span data-diorama-text="finishColor"></span><select name="color"></select></label>
                <button type="submit" data-diorama-text="applyFinish"></button>
              </form>
              <form class="window-shade-form" hidden>
                <strong data-diorama-text="windowShade"></strong>
                <label><span data-diorama-text="shadeType"></span><select name="type"></select></label>
                <button type="submit" data-diorama-text="applyFinish"></button>
                <label class="window-shade-part"><span data-diorama-text="shadePart"></span><select name="part"></select></label>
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
                  <button type="button" data-diorama-action="control-vacuum" data-vacuum-action="start" data-diorama-text="vacuumStart" hidden></button>
                  <button type="button" data-diorama-action="control-vacuum" data-vacuum-action="pause" data-diorama-text="vacuumPause" hidden></button>
                  <button type="button" data-diorama-action="control-vacuum" data-vacuum-action="return" data-diorama-text="vacuumReturn" hidden></button>
                </div>
                <div class="inspector-ha-controls" hidden></div>
              </div>
              <label class="object-requestable" hidden><input type="checkbox" name="requestable"><span data-diorama-text="requestableToggle"></span></label>
              <p class="object-requestable-help" data-diorama-text="requestableHelp" hidden></p>
            </div>
          </details>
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
        <section class="editor-details furniture-picker" hidden>
          <div class="editor-detail-content">
            <label><span data-diorama-text="furnitureCategoryLabel"></span><select class="furniture-category"></select></label>
            <div class="furniture-options"></div>
            <button class="connect-existing" type="button" data-diorama-action="connect-existing" data-diorama-text="connectExisting"></button>
          </div>
        </section>
        <details class="editor-details room-lighting">
          <summary data-text="ceilingLights"></summary>
          <div class="editor-detail-content">
            <div class="fixture-switches"></div>
            <p class="no-fixtures" data-text="noFixtures"></p>
          </div>
        </details>
      </div>
      <div id="edit-panel-rooms" class="edit-panel" role="tabpanel" aria-labelledby="edit-tab-rooms" data-edit-panel="rooms" hidden>
        <div class="plan-navigation">
          <button type="button" data-diorama-action="create-room" data-diorama-text="addRoom"></button>
          <button type="button" data-diorama-action="move-space" data-diorama-text="moveRoom"></button>
        </div>
        <form class="plan-add-room" hidden>
          <label class="room-kind"><span data-diorama-text="roomType"></span><select name="kind"></select></label>
          <div class="room-size-inputs">
            <label><span data-diorama-text="roomWidth"></span><input type="number" name="roomWidth" min="1" max="${MAX_ROOM_SIZE}" value="3" required></label>
            <label><span data-diorama-text="roomHeight"></span><input type="number" name="roomHeight" min="1" max="${MAX_ROOM_SIZE}" value="3" required></label>
          </div>
          <p class="room-preview-status" role="status"></p>
          <details class="placement-details">
            <summary data-diorama-text="wallPosition"></summary>
            <div class="editor-detail-content">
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
            </div>
          </details>
          <div class="placement-actions">
            <button type="submit" data-diorama-text="apply"></button>
            <button type="button" data-diorama-action="cancel" data-diorama-text="cancel"></button>
          </div>
        </form>
        <details class="editor-details room-details">
          <summary data-diorama-text="roomDetails"></summary>
          <div class="editor-detail-content">
            <form class="plan-rename-room">
              <label><span data-diorama-text="roomName"></span><input name="roomName" maxlength="60" required></label>
              <button type="submit" data-diorama-text="renameRoom"></button>
            </form>
            <form class="plan-room-kind">
              <label><span data-diorama-text="roomKind"></span><select name="spaceKind"></select></label>
              <button type="submit" data-diorama-text="changeRoomKind"></button>
            </form>
            <form class="plan-resize-room">
              <strong data-diorama-text="roomSizeSection"></strong>
              <div class="room-size-inputs">
                <label><span data-diorama-text="roomWidth"></span><input type="number" name="width" min="1" max="${MAX_ROOM_SIZE}" required></label>
                <label><span data-diorama-text="roomHeight"></span><input type="number" name="height" min="1" max="${MAX_ROOM_SIZE}" required></label>
              </div>
              <div class="room-size-inputs">
                <label><span data-diorama-text="resizeWallX"></span><select name="sideX"><option value="east" data-diorama-text="wallRight"></option><option value="west" data-diorama-text="wallLeft"></option></select></label>
                <label><span data-diorama-text="resizeWallY"></span><select name="sideY"><option value="south" data-diorama-text="wallBottom"></option><option value="north" data-diorama-text="wallTop"></option></select></label>
              </div>
              <label class="wall-neighbors" hidden><input type="checkbox" name="neighbors"><span data-diorama-text="wallMoveNeighbors"></span></label>
              <p class="resize-status" role="status"></p>
              <button type="submit" data-diorama-text="resizeRoom"></button>
            </form>
            <form class="room-finish-form">
              <strong data-diorama-text="roomFinishes"></strong>
              <label><span data-diorama-text="wallpaper"></span><select name="wallpaper"></select></label>
              <label><span data-diorama-text="floorFinish"></span><select name="floor"></select></label>
              <button type="submit" data-diorama-text="applyFinish"></button>
            </form>
            <section class="room-area-overview" aria-labelledby="room-area-heading">
              <div class="room-area-heading">
                <h2 id="room-area-heading" data-diorama-text="roomArea"></h2>
                <button type="button" data-diorama-action="refresh-areas" data-diorama-text="refreshAreas"></button>
              </div>
              <p class="room-area-feedback" role="status"></p>
              <ul class="room-area-list"></ul>
              <template class="room-area-row-template">
                <li class="room-area-row">
                  <div class="room-area-details">
                    <strong class="room-area-name"></strong>
                    <span class="room-area-status" aria-live="polite"></span>
                  </div>
                  <form class="room-area-form">
                    <select name="area" required></select>
                    <button type="submit"></button>
                  </form>
                  <button class="room-area-import" type="button" data-diorama-action="import-area-name" hidden></button>
                  <details class="room-area-sensors" hidden>
                    <summary></summary>
                    <p class="room-area-sensors-empty" hidden></p>
                    <dl class="room-area-readings"></dl>
                  </details>
                </li>
              </template>
            </section>
          </div>
        </details>
        <details class="editor-details wall-details" hidden>
          <summary data-diorama-text="wallOpenSection"></summary>
          <div class="editor-detail-content">
            <form class="plan-wall">
              <label><span data-diorama-text="wallNeighbor"></span><select name="wall"></select></label>
              <div class="wall-cells" role="group" data-diorama-label="wallCells"></div>
              <p class="wall-status" role="status"></p>
              <div class="wall-actions">
                <button type="button" class="wall-open" data-diorama-text="wallOpen"></button>
                <button type="button" class="wall-close" data-diorama-text="wallClose"></button>
              </div>
            </form>
          </div>
        </details>
        <details class="editor-details merge-details" hidden>
          <summary data-diorama-text="mergeRooms"></summary>
          <form class="plan-merge">
            <label><span data-diorama-text="mergeOther"></span><select name="other"></select></label>
            <p data-diorama-text="mergeHint"></p>
            <button type="submit" data-diorama-text="mergeRooms"></button>
          </form>
        </details>
        <details class="editor-details split-details" hidden>
          <summary data-diorama-text="splitSection"></summary>
          <div class="editor-detail-content">
            <form class="plan-split">
              <div class="room-size-inputs">
                <label><span data-diorama-text="splitDirection"></span><select name="axis"><option value="vertical" data-diorama-text="splitLeftRight"></option><option value="horizontal" data-diorama-text="splitTopBottom"></option></select></label>
                <label><span data-diorama-text="splitLine"></span><input type="number" name="at" min="1" step="1" inputmode="numeric" required></label>
              </div>
              <div class="room-size-inputs">
                <label><span data-diorama-text="splitNewSide"></span><select name="newSide"></select></label>
                <label><span data-diorama-text="splitNewKind"></span><select name="kind"></select></label>
              </div>
              <label class="split-open"><input type="checkbox" name="open"><span data-diorama-text="splitOpen"></span></label>
              <p class="split-status" role="status"></p>
              <button type="submit" data-diorama-text="splitRoom"></button>
            </form>
          </div>
        </details>
        <p class="move-room-reason" role="status"></p>
        <p class="remove-room-reason" role="status"></p>
        <button class="danger remove-room" type="button" data-diorama-action="remove-space" data-diorama-text="removeRoom"></button>
      </div>
      <div id="edit-panel-residents" class="edit-panel" role="tabpanel" aria-labelledby="edit-tab-residents" data-edit-panel="residents" hidden>
        <div class="resident-list"></div>
        <button type="button" data-diorama-action="new-resident" data-diorama-text="addResident"></button>
        <form class="plan-resident-form" hidden>
          <label><span data-diorama-text="residentNameLabel"></span><input name="resName" maxlength="30" required></label>
          <label><span data-diorama-text="residentKindLabel"></span><select name="resKind"></select></label>
          <label><span data-diorama-text="residentRoomLabel"></span><select name="resRoom"></select></label>
          <fieldset class="color-fieldset">
            <legend data-diorama-text="residentColorLabel"></legend>
            <div class="color-swatches"></div>
          </fieldset>
          <div class="placement-actions">
            <button type="submit" data-diorama-text="saveResident"></button>
            <button type="button" data-diorama-action="cancel-resident" data-diorama-text="cancel"></button>
          </div>
        </form>
      </div>
      <div id="edit-panel-settings" class="edit-panel" role="tabpanel" aria-labelledby="edit-tab-settings" data-edit-panel="settings" hidden>
        <div class="diorama-source">
          <label for="diorama-source" data-text="weatherSource"></label>
          <select id="diorama-source"></select>
        </div>
        <form class="request-settings-form" hidden>
          <strong data-diorama-text="requestSettingsTitle"></strong>
          <p class="request-settings-help" data-diorama-text="requestableHelp"></p>
          <fieldset>
            <legend data-diorama-text="requestQuietHours"></legend>
            <label><span data-diorama-text="requestQuietFrom"></span><input type="time" name="quietFrom" required></label>
            <label><span data-diorama-text="requestQuietTo"></span><input type="time" name="quietTo" required></label>
          </fieldset>
          <label><span data-diorama-text="requestDailyLimit"></span><input type="number" name="dailyLimit" min="0" max="10" step="1" required></label>
          <label><span data-diorama-text="requestPresence"></span><select name="presenceEntity"></select></label>
          <label><span data-diorama-text="requestOutdoorPm25"></span><select name="outdoorPm25Entity"></select></label>
          <label><span data-diorama-text="requestLawnMower"></span><select name="lawnMowerEntity"></select></label>
          <label class="room-occupancy"><input type="checkbox" name="welcomeHome"><span data-diorama-text="welcomeHome"></span></label>
          <label class="room-occupancy"><input type="checkbox" name="roomOccupancy"><span data-diorama-text="roomOccupancy"></span></label>
          <label class="room-occupancy"><input type="checkbox" name="eventProps"><span data-diorama-text="eventProps"></span></label>
          <p class="request-settings-help" data-diorama-text="eventPropsHelp"></p>
          <fieldset>
            <legend data-diorama-text="requestClimateBounds"></legend>
            <label><span data-diorama-text="requestClimateMin"></span><input type="number" name="climateMin" min="5" max="35" step="0.5" required></label>
            <label><span data-diorama-text="requestClimateMax"></span><input type="number" name="climateMax" min="5" max="35" step="0.5" required></label>
          </fieldset>
          <button type="submit" data-diorama-text="requestSettingsSave"></button>
          <p class="request-settings-status" role="status"></p>
        </form>
        <div class="family-links" hidden>
          <strong data-diorama-text="familyTitle"></strong>
          <p class="request-settings-help" data-diorama-text="familyHelp"></p>
          <p class="request-settings-help" data-diorama-text="familyPrivacy"></p>
          <p class="request-settings-help" data-diorama-text="familyEmpty"></p>
          <div class="family-link-rows"></div>
        </div>
        <div class="world-reset">
          <label><span data-diorama-text="worldPreset"></span>
            <select class="world-reset-preset">
              <option value="tutorial" data-diorama-text="worldPresetTutorial"></option>
              <option value="minimal" data-diorama-text="worldPresetMinimal"></option>
            </select>
          </label>
          <button class="danger" type="button" data-diorama-action="reset-world" data-diorama-text="resetWorld"></button>
        </div>
      </div>
      </div>
    </aside>
    <dialog class="replay-dialog" aria-labelledby="replay-title" aria-describedby="replay-note">
      <div class="replay-head"><span class="replay-badge"></span><h2 id="replay-title" class="replay-title"></h2></div>
      <p class="replay-meta"></p>
      <div class="replay-stage"></div>
      <progress class="replay-progress" max="1" value="0"></progress>
      <p class="replay-caption" role="status" aria-live="polite"></p>
      <p id="replay-note" class="replay-note"></p>
      <div class="dialog-actions">
        <button type="button" class="replay-again" data-diorama-action="replay-again"></button>
        <button type="button" class="replay-close" data-diorama-action="close-replay"></button>
      </div>
    </dialog>
    <dialog class="confirm-dialog" aria-labelledby="confirm-dialog-message">
      <form method="dialog">
        <p id="confirm-dialog-message" class="confirm-dialog-message"></p>
        <div class="dialog-actions">
          <button type="button" value="cancel" data-diorama-action="confirm-cancel" data-diorama-text="cancel"></button>
          <button type="submit" class="danger confirm-dialog-ok" value="confirm"></button>
        </div>
      </form>
    </dialog>
  </section>
`;
