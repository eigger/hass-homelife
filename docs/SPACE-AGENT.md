# 평면도와 디오라마 구조 개선 에이전트 지시서 (SPACE)

[설계](SPACE-DESIGN.md) · [저장소 지침](../AGENTS.md) · [전체 개발 순서](GAME-DESIGN.md#전체-개발-순서)

SPACE-01~08의 작업 지시서다. 설계와 다르면 설계의 [원칙과 저장 규칙](SPACE-DESIGN.md#2-원칙), 작업별 완료 기준이 우선한다. 이 묶음의 역할과 리뷰 방식은 저장소 지침의 기본값보다 우선한다.

## 1. 역할

| 역할 | 모델 | 맡는 일 |
|---|---|---|
| 조율 | Sonnet으로 충분하다 | 작업을 하나씩 열고, 머지를 확인한 뒤 다음을 연다. 코드를 고치지 않는다 |
| 구현 | Sonnet. 작업마다 새 세션과 새 워크트리 | 작업 ID 하나를 구현하고 머지까지 맡는다 |
| 리뷰 | Opus 에이전트. 회차마다 새로 | [리뷰 기준](#review)만 판정한다. 코드를 고치지 않는다 |

SPACE-01과 02는 저장과 핵심 규칙을 바꾸지 않으므로 [구현자 점검](#self-check)과 CI로 끝낸다. 나머지는 모두 리뷰를 받는다.

## 2. 진행 순서

1. 열린 PR과 [진행 상황](SPACE-DESIGN.md#progress)을 확인하고 표에서 첫 `대기` 작업을 고른다.
2. 구현 세션을 **하나만** 열고 [구현 요청문](#build-prompt)을 보낸다. 동시에 두 작업을 진행하지 않는다. 이 묶음의 작업은 대부분 `apartment.py`와 `scene/room.js`를 함께 고친다.
3. 리뷰에 막음이 없고 PR의 CI가 끝나면 묻지 않고 squash 머지한다. 실패가 있으면 로그로 원인을 확인한다. 제품이 잘못되는 실패(저장, 되돌리기, 연결, 주민 행동, 실기기, 화면 오류)나 원인을 모르는 실패는 이 PR에서 고친다. 그 밖의 실패(테스트 대역과 오래된 기대값, 문구, 린트, 원인을 확인한 타이밍)는 CI를 다시 돌리지 않고 머지한 뒤 다음 PR에서 고친다. 머지 뒤 `main`의 CI는 기다리지 않는다.
4. 머지를 확인하고 다음 작업을 연다. 작업 사이에 계속할지 묻지 않는다.

**멈추고 사용자에게 알릴 때**

- 저장 버전을 올리거나 `Space`·`Furniture`에 필드를 더해야만 풀린다
- 기존 집의 배치나 주민의 행동이 편집 없이 바뀐다
- 2회차 리뷰에도 막음이 있고, 원인을 정리하거나 PR을 나눠도 풀리지 않는다
- SPACE-09를 시작할 차례다

앱이 새 세션 시작을 거부하면 시작 카드를 남긴다. 구현 세션은 결과를 마지막 메시지로만 보고한다.

<a id="build-prompt"></a>

### 구현 요청문

`<ID>`와 `<작업 이름>`만 바꾼다.

> HomeLife의 **<ID> <작업 이름>** 하나만 구현해 주세요. `docs/SPACE-AGENT.md`의 §3~§5와 §6의 <ID> 카드, `docs/SPACE-DESIGN.md`의 §2와 §4의 <ID> 절만 읽고 시작하세요. 최신 `origin/main`에서 만든 새 워크트리에서 작업합니다. 다른 SPACE 작업, 새 주민 행동, 관련 없는 정리는 하지 마세요. 로컬에서는 필요한 테스트만 돌리고 전체 검사는 PR의 CI에 맡기세요. 점검과 리뷰를 통과하면 §2의 3번 기준으로 squash 머지까지 진행하고, 마지막 메시지에 바뀐 점, 검증 결과, 남은 문제를 짧게 적어 주세요.

## 3. 공통 절차

### 시작

1. `git status -sb`, `git log -1`, 열린 PR을 확인한다.
2. 카드의 **읽을 곳**만 심볼 이름으로 찾아 읽는다. `scene/room.js`, `apartment.py`, `diorama.test.mjs`를 통째로 읽지 않는다.
3. 화면을 바꾸는 작업은 고치기 전 화면을 먼저 찍는다. [확인용 집](#sample)을 쓴다.

### 구현 규칙

- **검사는 서버가 정한다.** 화면의 판정은 미리보기다. 같은 규칙이 서버와 화면에 모두 있으면 같은 사례 표를 양쪽 테스트에서 돌린다.
- **구조 명령의 순서**는 복사본 만들기 → 바꾸기 → `_prune_invalid_openings` → `remount_fixtures` → 가구 검사 → `_validate_space_change` → 한 번에 적용이다. 중간에 `self`를 바꾸지 않는다. 기존 `resize_space`를 본으로 삼는다.
- **한 번 바꾸면 한 번 알린다.** 명령 하나가 `_changed`를 여러 번 부르지 않는다.
- **웹소켓 명령**은 관리자만 쓰고, 기존 `_ROOM_DIM`과 `vol.In` 검사를 재사용한다. 기존 명령에 더하는 값은 선택 항목으로 둔다.
- **오류**는 `HomeAssistantError`의 키로 내고 `strings.js`에 한국어와 영어 문구를 넣는다. 걸린 물건을 알려 줄 때는 ID를 돌려주고 이름은 화면이 붙인다.
- **화면 서명** — 장면을 다시 만들 조건은 `scene/state-signature.js`에 있다. 새 값이 그림을 바꾸면 여기에 넣는다.
- **자원 해제** — 새 형상과 재질은 기존 공유 자원이나 `disposeObjectTree`로 해제한다. 선택한 대상 때문에 공유 재질을 바꾸지 않는다.
- **문서** — 같은 PR에서 진행 상황 표와 [전체 개발 순서](GAME-DESIGN.md#전체-개발-순서)를 갱신한다. 사용법이 바뀌면 `USER-GUIDE.ko.md`와 `USER-GUIDE.md`를 함께 고친다.

<a id="sample"></a>

### 확인용 집

SPACE-01에서 `tests/browser/fixture.html`에 `?plan` 상황으로 더하고 이후 작업이 함께 쓴다. 사용자의 실제 집 데이터를 넣지 않는다.

| 방 | 종류 | 위치 | 크기 |
|---|---|---|---|
| 거실 겸 주방(`home`) | bedroom | 0, 0 | 5×8 |
| 방 1, 방 2 | bedroom | −6, 0 / −3, 0 | 3×4 |
| 안방 | bedroom | 5, 0 | 4×5 |
| 욕실 | bathroom | 5, 5 | 2×3 |
| 복도 | hallway | −6, 4 | 6×1 |
| 현관, 다용도실 | hallway | −6, 5 / −5, 5 | 1×3, 5×3 |
| 마당 | yard | −6, 8 | 11×4 |

가구는 거실 쪽에 소파·TV·러그·수조·캣타워, 주방 쪽에 조리대·식기세척기·냉장고·김치냉장고·식탁을 둔다. 벽걸이 온도조절기와 스마트 패널을 하나씩 넣는다.

## 4. 토큰과 시간 아끼기

- 로컬에서는 카드의 테스트 가운데 필요한 것만 돌린다. 전체 pytest, 전체 `npm test`, 전체 브라우저 테스트는 CI가 한다. 브라우저 테스트는 고치는 데 필요한 것 하나만 이름으로 골라 돌린다.
- 서로 관계없는 검사는 동시에 돌린다. 화면은 한 번 실행으로 여러 장을 찍는다.
- 실패한 테스트는 그것만 다시 돌리고 로그의 필요한 줄만 본다. CI를 반복해서 조회하지 않는다.
- 이미 읽은 구간은 다시 읽지 않는다. 고친 뒤에는 `git diff -- <파일>`로 본다.
- 구현 세션은 리뷰 외의 서브 에이전트를 열지 않는다. 리뷰에는 PR 번호와 작업 ID만 준다.

<a id="self-check"></a>

## 5. 구현자 점검과 리뷰

### PR을 열기 전

- [ ] 설계의 완료 기준마다 테스트나 화면이 있다. 확인하지 못한 것은 PR에 적었다
- [ ] 새 규칙을 일부러 깨면 테스트가 실패한다. 확인한 뒤 되돌렸다
- [ ] 편집하지 않은 기존 집은 저장 데이터가 그대로다
- [ ] 거부된 명령은 배치를 하나도 바꾸지 않는다
- [ ] 관련 테스트와 Ruff(`requirements_lint.txt`의 버전)를 통과했다
- [ ] 화면을 1440×900과 390×844에서 고치기 전과 비교했다
- [ ] 한국어·영어 문구, 진행 상황 표, 사용 안내를 고쳤다

<a id="review"></a>

### 리뷰 요청문

> HomeLife PR <번호>(<ID>)를 리뷰해 주세요. 코드를 고치지 마세요. `docs/SPACE-DESIGN.md`의 §2와 §4의 <ID> 절, `docs/SPACE-AGENT.md` §5의 S1~S7만 판정하고 항목마다 근거를 한두 줄로 적어 주세요. CI가 돌린 검사는 결과만 확인하고 다시 돌리지 마세요. 막음이 아닌 제안은 한 줄로만 적어 주세요.

| # | 항목 | 막음이 되는 경우 |
|---|---|---|
| S1 | 저장 | 기존 데이터를 열지 못하거나, 예전 버전에서 집이 열리지 않는다. 편집 전 데이터가 바뀐다 |
| S2 | 전부 아니면 전무 | 거부된 명령이 배치의 일부를 바꾼다 |
| S3 | 잃는 것 | 가구, 기기 연결, 이름, 마감, 작품이 알림 없이 사라지거나 멀리 옮겨진다 |
| S4 | 연결 | 갈 수 없는 방이 생긴다. 서버와 화면, 또는 양쪽 방의 판정이 다르다 |
| S5 | 실기기 | 구조 편집이 HA 서비스를 호출한다. 카드에서 구조를 바꿀 수 있다 |
| S6 | 테스트 | 기대값이나 검사를 약하게 했다. 완료 기준의 경계 사례가 빠졌다 |
| S7 | 범위 | 관련 없는 변경이나 새 주민 행동이 있다 |

막음만 고친다. 고친 뒤에는 새 에이전트에게 다시 맡긴다. 2회차에도 막음이 나오면 바로 고치지 말고, 막음을 함께 놓고 공통 원인을 찾아 판정을 한곳으로 모은다. 빠진 조합의 표 테스트를 먼저 쓴 뒤 고친다. `main` 병합, 문서 변경, CI 실패만 고친 커밋은 다시 리뷰하지 않는다. CI를 고치며 기대값이나 제품 동작을 바꿨다면 마지막 보고에 적는다.

<a id="cards"></a>

## 6. 작업 카드

서버 경로는 `custom_components/homelife/`, 화면 경로는 그 아래 `frontend/` 기준이다. 테스트는 `tests/components/homelife/`와 `tests/frontend/`에 있다.

### SPACE-01 · 평면도 보기

- **읽을 곳** — `scene/camera-render.js`의 `_updateDefaultFraming`부터 `restorePose`까지와 `render`의 카메라 위치 계산, `projectRoomLabel`, `diorama.js`의 `roomBadgeEl`, `isTopView`를 쓰는 곳, `view/auto-camera.js`와 `scene/climate-rugs.js`의 `camera.fov`
- **할 일**
  1. [확인용 집](#sample)을 픽스처에 더한다.
  2. 화각과 거리를 함께 바꾸는 함수를 하나 만들고 `setTopView`, `enterPlacementCamera`, 자세 저장과 복원이 쓰게 한다. `cameraPose`에 화각을 더한다.
  3. 이름표 층을 만든다. 글자는 `textContent`로 넣고, 위치는 기존 `_setOverlayTransform`을 쓴다. 방 목록이나 이름이 바뀔 때만 요소를 다시 만든다.
- **주의** — `orbit`은 기울기를 0.12 이상으로 제한한다. 수직에서 끌기 시작할 때 화면이 튀지 않게 한다. 확대 한계(`_zoomTo`)는 일반 보기의 거리로 정해져 있으므로 화각에 맞춰 환산한다. 추억 재연(`memory-player.js`)도 카메라 값을 직접 바꾼다.
- **로컬 테스트** — `camera-input`, `camera-walls`, `auto-camera`, `climate-model`. 브라우저는 "the card's climate rugs tint the faulty room and keep the top view"와 새 평면도 검사
- **끝** — 설계의 완료 기준. 새 브라우저 검사는 네 방의 이름표 위치, 평면도에서 누른 가구의 ID, 일반 보기로 돌아온 카메라 값을 본다.

### SPACE-02 · 화면 가림 정리

- **읽을 곳** — `view/layout.js`의 `camera-direction-pad`와 `diorama-hint`, `diorama.css`의 같은 선택자, `diorama.js`의 `overlayCache`, `_updateDefaultFraming`
- **할 일** — 접는 버튼, 안내 위치, 가리는 폭을 반영한 전체 보기
- **주의** — 가리는 폭은 크기가 바뀔 때만 잰다. 매 프레임 레이아웃을 읽지 않는다. 카드에는 이 버튼이 없으므로 폭이 0이어야 한다. 감상 모드에서 숨기는 동작을 유지한다.
- **로컬 테스트** — `camera-input`. 브라우저는 "keyboard camera controls follow focus and leave settings and shortcuts alone", "camera directions and resident thought markers stay separate on mobile"
- **끝** — 세 화면 크기에서 버튼 영역과 투영한 방 영역이 겹치지 않는지 브라우저에서 계산한다.

### SPACE-03 · 방 크기 변경

- **읽을 곳** — `apartment.py`의 `resize_space`·`_furniture_position_error`·`_furniture_footprint`, `wall_mount.py`의 `remount_fixtures`, `room_editing.py`의 `async_resize_space`, `websocket.py`의 `resize_space`, `view/refresh.js`의 `resizeRoom`
- **할 일**
  1. 위치 계산을 HA에 기대지 않는 순수 모듈로 만든다. 입력은 옛 방, 새 방, 가구 목록, 움직인 벽이고 출력은 새 위치나 걸린 가구다.
  2. `sides`를 더하고 가구, 스탠드, 천장등에 적용한다.
  3. 방향 선택과 미리보기를 만든다. 미리보기는 `setRoomPreview`를 쓴다.
- **주의** — 스탠드는 `apartment.furniture`가 아니라 `room.lamp`에 있다. 회전한 가구는 가로와 세로가 바뀐다. 러그, 담요, 일반 가구는 겹침을 따로 검사한다. `sides` 없이 부르는 기존 테스트의 방 위치는 그대로여야 한다. 가구 위치의 기대값은 이 작업의 목적이므로 바뀔 수 있고, 바꾼 이유를 PR에 적는다.
- **로컬 테스트** — `test_editing.py`, `test_wall_mount.py`, `test_yard.py`, `test_shade.py`와 새 위치 계산 테스트
- **끝** — 방향 4개 × 늘림·줄임 × 1·2·3·4·20칸 × 회전 0·90도의 표 테스트를 통과한다.

### SPACE-04 · 구조 되돌리기

- **읽을 곳** — `room_editing.py`의 `async_apply_furniture_history`와 구조 명령, `apartment.py`의 `dump`·`_prune_invalid_bindings`, `view/placement.js`의 `recordFurnitureHistory`·`replayFurnitureMove`, `undoMoves`를 쓰는 곳
- **할 일**
  1. 배치 기록 모듈을 만든다. 기록할 값, 비교할 값, 되돌릴 때 유지할 값을 상수 표 하나로 정한다.
  2. 구조 명령을 감싸 직전과 직후를 남기고 응답에 `history_id`를 넣는다. 아무것도 바뀌지 않으면 남기지 않는다.
  3. 화면의 목록을 가구와 구조가 함께 쓰게 한다.
- **주의** — `add_space`처럼 이미 값을 돌려주는 명령은 기존 응답 키를 유지한다. 방 추가를 되돌리면 그 사이 들어간 주민과 물건이 있을 수 있다. 가구가 있으면 비교에서 걸리고, 주민은 `remove_space`와 같은 방법으로 기본 방에 옮긴다. `_watch_light`와 `_tidy_works`가 필요한 경우를 확인한다.
- **로컬 테스트** — `test_editing.py`, `test_shade.py`, `test_storage.py`와 새 기록 테스트, 프런트엔드 `editor-gestures`
- **끝** — 대상 명령마다 되돌리기와 다시 실행의 `dump()`가 같다는 표 테스트를 통과한다.

### SPACE-05a · 연결 함수로 통일

- **읽을 곳** — `apartment.py`에서 `self.doors`를 쓰는 곳과 `_shared_rooms_for_cell`, `event_sites.py`의 `door_points`, `scene/shared.js`의 `ownDoors`, `resident-routing.js`의 `roomDoors`, `resident-floor-spot.js`의 `doorways`, `climate-model.js`의 통로 계산, `robot-vacuum-path.js`, `view/placement.js`의 `preservesConnections`, `view/actions.js`의 `movableRoomDoor`
- **할 일** — 서버와 화면에 `connections`를 만들고 위 코드를 옮긴다. 바깥으로 나가는 문과 마당 문은 따로 구별해 돌려준다.
- **주의** — 벽에 놓은 문이 한쪽 방에서만 보이던 곳은 결과가 달라진다. 달라지는 곳과 이유를 PR에 표로 적는다. 그 외의 결과는 같아야 한다. 마당 문은 실내 연결로 세지 않는다.
- **로컬 테스트** — `test_editing.py`, `test_yard.py`, `test_event_props.py`, `test_world_events.py`, 프런트엔드 `resident-routing`, `floor-spot`, `climate-model`, `robot-vacuum`
- **끝** — 같은 집을 서버와 화면에 넣어 연결 목록이 같은지 비교하는 테스트가 있다.

### SPACE-05b · 벽 없는 연결

- **읽을 곳** — `apartment.py`의 `_opening_fits`·`_door_on_cell`·`_prune_invalid_openings`·`_wall_cell`, `OPENING_KINDS`를 쓰는 곳, `resident-routing.js`의 `linkDoors`, `scene/wall-mount.js`의 `edgesFor`·`clearRuns`, `scene/room.js`의 벽 반복문(`for (const edge of edges)`), `scene/wall-details.js`, `room_photos.py`의 사진 검사, `memory-replay.js`
- **할 일**
  1. 저장, `set_wall_open`, 되돌리기
  2. 이동 경로와 청소기. 이어진 칸을 하나의 통로로 묶는다
  3. 벽, 바닥 이음매, 사진과 재연
  4. 방 구조 탭의 조작과 미리보기
- **주의**
  - `OPENING_KINDS`는 웹소켓 검사, 추가 목록, 사진 검사에 함께 쓰인다. `open`은 저장과 사진에서 받고 `add_opening`과 추가 목록에서는 뺀다.
  - `linkDoors`는 문 하나에 지나갈 점 하나를 만든다. 넓은 통로에는 칸마다 지나갈 점을 두고, 가까운 점이 막히면 다른 점으로 가게 한다.
  - `_full_wall`(서버)과 `clearRuns`(화면)는 같은 판정이다. 함께 고친다.
  - 방 집중 보기의 벽 자르기(`camera-walls.js`)와 벽 끝 마감(`ends`)을 확인한다.
- **로컬 테스트** — `test_editing.py`, `test_wall_mount.py`, `test_storage.py`, `test_room_photos.py`, 프런트엔드 `resident-routing`, `resident-traffic`, `robot-vacuum`, `camera-walls`, `photo-replay`. 브라우저는 새 검사 하나
- **끝** — 설계의 완료 기준. 예전 버전 확인은 `git show c356ef9:custom_components/homelife/apartment.py`의 `restore`에 새 데이터를 넣어 한 번 하고 결과를 PR에 적는다.

### SPACE-06 · 방 나누기

- **읽을 곳** — SPACE-03의 위치 계산, SPACE-04의 기록 모듈, `set_wall_open`, `apartment.py`의 `add_space`·`remove_space`, `room_editing.py`의 `_match_unlinked_room_areas`, `room_id`를 저장하는 기록(`room_storage.py`의 `_storage_data`)
- **할 일**
  1. 방 ID를 저장하는 기록을 표로 만든다. 열은 기록, 가리키는 것, 나눈 뒤 쓸 방, 테스트다.
  2. `split_space`를 만든다.
  3. 나눌 선을 고르는 화면을 만든다. 움직일 가구, 걸린 가구, 새 방 크기를 보여 준다.
- **주의** — 가구를 지우고 다시 만들지 않는다. ID가 바뀌면 연결과 작품이 끊어진다. 폭이나 깊이가 3칸보다 작아지는 쪽은 가구 크기도 줄어든다. 지금 계획에 남은 방 ID를 쓰는 읽기가 없는지 확인한다.
- **로컬 테스트** — `test_editing.py`, `test_storage.py`, `test_stored_plan.py`, `test_creativity.py`, `test_conversations.py`와 새 나누기 테스트
- **끝** — 확인용 집을 거실과 주방으로 나누고 되돌린 저장 데이터가 원래와 같다. 나눈 뒤 하루를 돌려 오류와 갈 수 없는 방이 없다.

### SPACE-07 · 방 종류

- **읽을 곳** — `ROOM_SIZES`, `sunbathe.py`의 `ROOMS`, `event_props.py`의 `BARRED_ROOMS`, `parcel.py`의 `_edges`, `room_residents.py`에서 `"living"`을 비교하는 정렬, `room_editing.py`의 `DEFAULT_ROOM_NAMES`와 구역 자동 연결, `view/catalog.js`의 `roomNameKind`, `view/refresh.js`의 `kinds`, `scene/characters.js`의 `cleaningTool`, `scene/room.js`의 `floorMatByKind`, `scene/wall-details.js`
- **할 일** — 종류를 읽는 곳의 표를 먼저 만든다. 서버의 종류별 성질을 상수 하나로 모으고, 새 종류와 `set_space_kind`, 이름, 바닥을 더한다.
- **주의** — `home`의 종류는 기존 집에서 `bedroom`이다. 저장된 값과 부르는 이름을 자동으로 바꾸지 않는다. 종류를 바꾸면 햇볕 낮잠이나 소포 자리처럼 행동이 달라지는데, 이는 사용자가 고른 결과이므로 정상이다.
- **로컬 테스트** — `test_editing.py`, `test_sunbathe.py`, `test_event_props.py`, `test_world_events.py`, 프런트엔드 `ha-area`, `interior-finishes`
- **끝** — 종류마다 모든 성질이 정해졌는지 확인하는 테스트가 있다. 모르는 종류를 가진 저장 데이터도 열린다.

### SPACE-08a · 이어진 방 옮기기

- **읽을 곳** — `apartment.py`의 `move_space`·`_placement`·`_yard_door`, `view/actions.js`의 `movableRoomDoor`·`beginRoomMove`, `view/input.js`의 `roomMoveCandidate`
- **할 일** — 빼낸 뒤 나머지의 연결을 검사하고, 지워질 문과 창문을 미리보기로 보여 준다. 화면의 "연결이 하나일 때만" 조건을 같은 판정으로 바꾼다.
- **주의** — `_validate_space_change`는 옮긴 뒤의 전체 연결을 본다. 나머지 방만의 연결은 따로 검사해야 이유를 알려 줄 수 있다. 다른 화면이 먼저 바꾼 경우의 `room_moved`를 유지한다.
- **로컬 테스트** — `test_editing.py`, `test_room_placement_offset.py`, `test_yard.py`. 브라우저는 "room dragging previews placement and applies or cancels it"

### SPACE-08b · 벽 밀기

- **읽을 곳** — SPACE-03의 위치 계산, `resize_space`, `view/input.js`의 끌기 처리, `scene/interaction.js`의 `setRoomPreview`
- **할 일**
  1. 벽 한 칸에서 시작해 함께 움직일 구간과 방을 찾는 순수 함수를 서버와 화면에 만들고, 같은 사례 표로 검사한다.
  2. `move_wall`과 되돌리기
  3. 평면도에서 끄는 손잡이와 방 상세의 "옆 방도 함께 바꾸기"
- **주의** — 벽을 끄는 동작과 카메라 회전, 방 끌기가 겹친다. 평면도의 방 구조 탭에서 방을 골랐을 때만 손잡이를 보인다. 터치 손잡이는 44px 이상이다. 두 번째 손가락, 창 이탈, Esc로 취소할 때 명령을 보내지 않는다.
- **로컬 테스트** — `test_editing.py`와 새 벽 밀기 테스트, 프런트엔드 `editor-gestures`. 브라우저는 새 검사 하나
- **끝** — 설계에 적은 다섯 배치에서 겹침, 틈, 끊긴 방이 없다.

### SPACE-09 · 큰 가구

사용자가 하겠다고 답하기 전에는 시작하지 않는다. 1단계(러그)만 이 지시서의 절차로 진행하고, 2단계는 별도 설계부터 쓴다.

## 7. 시작 프롬프트

### 전체 진행

> docs/SPACE-AGENT.md의 조율 역할을 맡아 SPACE-01부터 순서대로 진행해 주세요. 작업마다 새 세션을 하나씩 열고, 머지되면 묻지 않고 다음 작업을 시작하세요. SPACE-09 앞에서 멈추고 결과를 알려 주세요.

### 한 작업만

[구현 요청문](#build-prompt)을 쓴다. 추천하는 첫 작업은 **SPACE-01 평면도 보기**다.
