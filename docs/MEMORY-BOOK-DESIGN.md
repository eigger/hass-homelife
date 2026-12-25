# 추억 도감과 장면 재연 (MEM)

화면에 가끔 들어오는 사용자는 지나간 일을 놓친다. 생활 일지의 **추억 도감** 탭은 있었던 일을 카드로 남기고(MEM-01), 뒤이어 카드에서 그 장면을 3D로 다시 보여 준다(MEM-02).

| 작업 | 상태 |
| --- | --- |
| MEM-01 추억 도감, 영구 기록, 장면 정보 저장, 벽지 보상 | 완료. 예전 도전 과제 3개를 대체한다 |
| MEM-02 도감 카드에서 장면 재연(10~15초) | **다음 작업** |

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

**읽기:** 관리자 웹소켓 `{"type": "homelife/memory_scene", "card": "kimjang"}`. 장면이 없으면 `null`(과거 기록에서 채운 카드), 장면 카드가 아닌 id는 오류다. 읽기 전용이다.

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

## MEM-02 — 장면 재연 (다음 작업)

**선행 조건:** MEM-01 병합. 장면은 병합·배포 뒤에 끝난 행사에만 있으므로, 확인에는 장면을 직접 만든 픽스처를 쓴다.

**할 일:** 장면이 있는 카드(`scene: true`)에 재연 버튼을 두고 `memory_scene`을 읽어 10~15초로 압축해 보여 준다.

**주의:**

- 읽기 전용이다. 현재 세계의 주민, 가구, 일지, 도감을 바꾸지 않는다. 대시보드 카드도 같은 계약을 지킨다.
- 현재 세계를 참조하지 말고 장면 값으로만 그린다. 주민과 가구가 삭제됐거나 옮겨졌을 수 있다.
- `steps`는 55초 단위의 단계다. 단계별 동작 길이를 그대로 쓰지 말고 2~3초씩 보여 준다. `activity-icons.js`, `character-motion.js`가 `shared_step`으로 동작과 소품을 고른다.
- 방은 크기·벽지·바닥만 있다. 창문, 문, 쓰지 않은 가구는 없다.
- 스크린 리더용 설명, `prefers-reduced-motion`, 닫은 뒤 초점 복귀, WebGL 자원 해제를 처리한다.
- 알 수 없는 `version`, 종류, 단계는 재연하지 않고 안내한다.
