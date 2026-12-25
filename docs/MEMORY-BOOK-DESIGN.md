# 추억 도감과 장면 재연 (MEM)

화면에 가끔 들어오는 사용자는 지나간 일을 놓친다. 생활 일지의 **추억 도감** 탭은 있었던 일을 카드로 남기고(MEM-01), 뒤이어 카드에서 그 장면을 3D로 다시 보여 준다(MEM-02).

| 작업 | 상태 |
| --- | --- |
| MEM-01 추억 도감, 영구 기록, 장면 정보 저장, 벽지 보상 | 완료. 예전 도전 과제 3개를 대체한다 |
| MEM-02 도감 카드에서 장면 재연(10~15초) | 완료. 카드 44장 모두 |

<a id="cards"></a>

## 카드

카드 44장. 규칙은 [`memory_book.py`](../custom_components/homelife/memory_book.py)의 `CARDS`, 화면 순서와 그림은 [`memory-cards.js`](../custom_components/homelife/frontend/memory-cards.js)다. 두 목록이 다르면 프런트엔드 검사가 실패한다. 이름과 힌트는 `strings.js`의 `card_<id>`, `cardHint_<id>`다.

| 묶음 | 카드 |
| --- | --- |
| 특별한 날 | `kimjang` `birthday_soup` `birthday_cake` `dol` `seollal` `chuseok` `yutnori` `tree_trim` `gifts` |
| 계절을 따라 | `pyeongsang` `ondol` `fireplace` `azalea` `hammock` `tent` `frame` |
| 함께 | `greeting` `best_friends` `habit` `present` `lesson` `dream` `wish` `newcomer` |
| 만들고 먹고 | `artwork` `picture_book` `recital` `new_skill` `harvest` `cooking` `meal` `new_kimchi` |
| 눈에 담은 것 | `first_snow` `rain_window` `tropical_night` `music` `bird` `fledge` `rainbow` `stray` `parcel` `note` `ball` `library` |

`_alone`, `_homegrown` 같은 변형 이벤트는 한 카드다. 일지의 `season_*`, `resident_left`, `resident_work_archived`, `resident_project_started`는 카드가 없다.

**벽지:** 모은 카드 수로 연다. `blush` 5장, `lavender` 12장, `gold` 20장(`REWARDS`). 이미 얻은 벽지(`unlocks`)와 방에 바른 벽지는 유지하며, 줄지 않는다. 예전 조건(인사, 습관, 함께 보낸 시간)은 벽지를 직접 열지 않는다.

<a id="storage"></a>

## 저장 형식

`homelife.world`의 `memory_book`:

```json
{"version": 1, "cards": {"kimjang": {
  "count": 2, "first": 1700000000.0, "last": 1731000000.0,
  "who": [{"id": "mori", "name": "Mori"}],
  "scene": {}
}}}
```

- 카드는 정해진 id뿐이라 개수에 상한이 있다. `who`는 최근 6명, 글자 값은 64자, `count`는 100만까지다. `fledge` `stray` `note` `ball`은 목격한 때와 사건이 끝난 때에 각각 기록되므로, 최근 사건 id 8개를 `refs`에 두고 같은 사건은 한 번만 센다. 장면은 장면 카드마다 가장 최근 1개다.
- 장면 카드가 아닌 28장은 가장 최근 **순간**(`moment`) 1개를 둔다. [장면 정보](#scene)의 형식에서 `steps`·`step_seconds`·`extra`를 뺀 것으로, 기록할 때의 방·가구와 그 기록의 주민 중 아직 사는 사람을 복사한다. 방이나 주민이 없으면 두지 않는다. 가구는 방의 32개까지다. 재연에 필요한 가구가 순간에 없어 더하면 당시 방이라고 안내하지 않는다. 같은 시각의 사본(이정표의 추억 복사)은 덮어쓰지 않는다. MEM-02 전에 모은 카드와 과거 기록에서 채운 카드에는 없다.
- 일지와 추억에 기록할 때(`_note_in_book`) 함께 쓴다. 이후에는 일지·추억에서 다시 만들지 않으므로 오래된 기록이 지워져도 남는다.
- **업그레이드:** `memory_book` 키가 없으면 복원할 때 남은 일지·추억으로 한 번 채운다. 같은 카드의 같은 시각 기록(추억으로 복사된 이정표, 선물의 양쪽 기록)은 한 번으로 센다. 반복된 추억의 `count`는 그 기간에 이미 센 순간을 뺀 만큼만 더하고, 기간이 겹치는 추억은 큰 값을 쓴다. 채운 카드에는 `scene`이 없다. 저장한 뒤에는 저장 값만 읽으므로 횟수가 중복되지 않는다.
- **손상:** 읽을 수 없는 카드와 장면만 버린다. 시각이 하나라도 읽히면 카드는 남긴다. `memory_book`이 객체가 아니면 다시 채운다.
- **시계 역행:** `first`는 가장 이른 값, `last`는 가장 늦은 값이다.
- **주민·가구 삭제:** 카드와 장면은 당시의 이름·외형·위치를 복사해 두어 영향을 받지 않는다. **월드 초기화**는 도감과 벽지를 비운다.
- **화면 전송:** 스냅샷의 `memory_book`은 `{"rewards": {...}, "cards": {id: {count, first, last, who, scene: bool}}}`이며 장면 상세를 싣지 않는다.
- **개인정보와 다른 경로:** 엔티티 ID, `person` 연결, 구역 ID는 저장하지 않는다. MCP 진단 도구와 격리 복제본은 도감을 읽거나 복사하지 않는다. 내보내기·가져오기 기능은 없다.

<a id="scene"></a>

## 장면 정보

장면 카드(16종): `kimjang` `birthday_soup` `birthday_cake` `dol` `seollal` `chuseok` `yutnori` `tree_trim` `gifts` `pyeongsang` `ondol` `fireplace` `azalea` `hammock` `tent` `frame`. 모두 `shared_step`으로 진행하는 공동 행사이며, 마지막 단계에서 `_finish_event`가 저장한다. 같은 날 같은 생일을 다시 기록하지 않을 때는 장면도 바꾸지 않는다.

**읽기:** 관리자 웹소켓 `{"type": "homelife/memory_scene", "card": "kimjang"}`. 장면 카드는 장면을, 다른 카드는 순간을 돌려준다. 둘 다 없으면 `null`, 카드가 아닌 id는 오류다. 읽기 전용이다.

| 필드 | 내용 |
| --- | --- |
| `version` | 1 |
| `event` | 일지 이벤트 이름(변형 포함) |
| `at`, `date`, `season` | 기록 시각(초), 현지 날짜, 계절. 의상과 조명을 고를 때 쓴다 |
| `step_seconds` | 단계 하나의 실제 길이(55) |
| `room` | `id` `kind`(기본 마감의 모습을 정한다) `name` `width` `height` `wallpaper` `floor` `yard` |
| `actors[]` | `id` `name` `kind` `color` |
| `furniture[]` | `id` `kind` `x` `y`(방 안 퍼센트) `rotation` `color` `material`. 행사 소품도 포함 |
| `steps[].cast[]` | `actor`(actors의 id) `step`(`shared_step`) `activity` `furniture_id` `seat_index` `x` `y`, 선물 교환은 `present` |
| `extra` | 있을 때만 `dol_pick`, `winner`(윷놀이 승자 id), `recall`(액자의 추억 종류), `crop`(김장 재료) |

`steps`는 실제로 화면에 보인 순서다. 실내 행사는 서버의 실행 기록(`_event_run["trail"]`)에서, 마당 행사는 두 주민의 작업 단계에서 만든다. 행사가 중간에 끊기면 저장하지 않고, 재시작 뒤에는 첫 단계부터 다시 하므로 앞 단계가 빠지지 않는다.

<a id="mem-02"></a>

## MEM-02 — 장면 재연

본 카드의 **다시 보기**를 누르면 별도 창에서 방·가구·주민이 있는 3D 장면을 10~15초 재생한다. 행사 이름, 날짜, 함께한 주민, "지난 장면 재연" 표시가 보이고 **처음부터 다시**와 **닫기**(Esc)가 있다.

**구조:** 카드별 화면을 따로 만들지 않는다. [`memory-replay.js`](../custom_components/homelife/frontend/memory-replay.js)가 저장 값(또는 카드의 기본 단계)을 실시간 스냅샷과 같은 모양의 단계별 값으로 바꾸고, [`memory-player.js`](../custom_components/homelife/frontend/memory-player.js)가 그것을 기존 렌더러에 그대로 넣는다. 자세·소품·가구 변화는 실시간 화면의 코드가 만든다. 새 카드를 더할 때는 `SHARED_STAGES`나 `CARD_STAGES`에 기본 단계를 적는다(빠지면 프런트엔드 검사가 실패하고, `SHARED_STAGES`의 단계가 서버의 행사 정의와 달라도 실패한다).

| 기록 | 그리는 것 | 안내 |
| --- | --- | --- |
| 장면(장면 카드 16종) | 저장한 방·가구·주민·단계 | 없음 |
| 순간(그 밖의 28종) | 저장한 방·가구·주민, 동작은 카드의 기본 단계 | 방은 당시 배치, 동작은 비슷하게 꾸몄다 |
| 없음(예전 카드) | 기본 방, 카드의 `who`, 기본 단계 | 당시 배치가 남아 있지 않아 비슷하게 꾸몄다 |

- **압축:** 같은 단계가 이어지면 하나로, 많아야 6단계를 고르게 고른다. 한 단계는 2~5초이고 합이 10~15초다. 긴 동작은 핵심 구간부터(`STEP_SKIP`) 그린다. 단계 사이는 화면을 흐렸다가 새로 그려, 걷거나 순간 이동하는 모습이 없다.
- **소품을 쥐는 단계:** 식사 단계의 `meal_kind`에는 식탁이 아니라 음식(밥솥, 김치냉장고)을 넣어야 숟가락과 식탁 자리가 생긴다. 소포는 실시간처럼 상자 앞 0.52에 선 사람이 `lead`로 열어야 화분이 손에 들어온다. 사람이 없으면 열린 상자만 보여 준다. 어기면 그릇이나 화분이 공중에 뜬다.
- **실시간과 분리:** 자기 canvas와 렌더러를 쓰고 닫으면 WebGL 컨텍스트까지 버리고, 실시간 화면과 함께 쓰는 재질·모델·텍스처도 해제해 닫힌 렌더러가 남지 않게 한다(실시간 화면은 다음 그림에서 다시 올린다). 재생 중 실시간 렌더링은 멈추고 스냅샷 수신은 이어진다. 서버에는 읽기 요청 하나만 보낸다. 외형을 읽는 것 말고는 현재 세계를 쓰지 않는다(예전 카드의 외형, 가구 크기표, 하늘 방위·지역).
- **예전 카드의 주민:** 지금 사는 주민이면 지금 외형, 없으면 기본 사람 외형. 둘이 하는 행사는 사람만 하므로 동물·로봇·모리 외형이 된 주민도 사람으로 그린다.
- **버튼을 숨기는 경우:** 함께한 주민이 없는 카드, 장면이 없고 둘이 해야 하는 행사(김장·설날·추석·윷놀이·선물·평상·온돌)에 `who`가 한 명인 카드. 지금 제외한 카드 종류는 없다.
- **접근성·예외:** 단계마다 설명을 `role="status"`로 읽어 주고, 닫으면 누른 버튼으로 초점이 돌아온다. `prefers-reduced-motion`에서는 단계별 정지 화면, 탭을 숨기면 멈췄다가 이어진다. 읽기 실패, WebGL을 쓸 수 없거나 잃은 경우, 알 수 없는 `version`·단계, 그리다 난 오류는 창에 알리고 닫을 수 있다.
- **비관리자:** 패널은 관리자 전용이고 `memory_scene`도 관리자 명령이다. 대시보드 카드에는 추억 도감이 없어 읽기 전용 계약이 그대로다.

**한계:** 순간을 둔 28종의 동작은 당시 동작의 기록이 아니라 그 종류의 대표 모습이다. 장면 방에는 저장하지 않은 문과 다른 방이 없고, 창문은 창가 장면에만 더한다. 날씨는 눈·비·열대야 카드에만 정해진 값을 쓴다.
