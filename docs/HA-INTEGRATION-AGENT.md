# HomeLife 실제 기기 연동 구현 에이전트 지시서

2026-12-24 · HA-01~15 구현 · 실기기 확인 남음 · [설계와 완료 조건](HA-INTEGRATION-DESIGN.md) · [모션 구현 지시서](RESIDENT-ACTION-AGENT.md) · [전체 개발 순서](GAME-DESIGN.md#전체-개발-순서) · [저장소 지침](../AGENTS.md)

## 1. 복사해서 전달할 요청

**1단계 · 연동 기반 (완료)**

> docs/HA-INTEGRATION-DESIGN.md와 docs/HA-INTEGRATION-AGENT.md를 읽고 HA-01~03을 구현해 주세요. 저장 형식은 바꾸지 말고, 완료 반응이 재시작 후 반복되지 않는지 먼저 테스트로 고정해 주세요. 머지 전 독립 리뷰를 받고 진행 기록을 갱신해 주세요.

**2단계 · 동작 중 반응, 방별 재실, 귀가 맞이, 안전 안내, 화분 수분 완료. 3단계 공기질과 환기, 4단계 세부 조작과 콘텐츠별 미디어 반응, 5단계 할 일과 장보기 메모판, 에너지·태양광·전기차, 반려동물 급식기와 화장실, 잔디깎이와 온수기 구현. 남은 것은 [실기기 확인](HA-INTEGRATION-DESIGN.md#13-진행-기록)**

> 같은 두 문서의 실기기 미확인 항목 중 확인할 수 있는 것을 점검하고 결과를 기록해 주세요. 실제 기기 조작은 먼저 물어봐 주세요.

**이후 단계**

> 같은 두 문서에 따라 HA-<번호>를 구현해 주세요. 설계의 선행 작업과 "먼저 결정할 것"을 확인하고, 필요한 모션까지 함께 완료해 주세요.

특정 ID를 지정하면 그 범위와 선행 작업만 진행한다. 지정하지 않은 "다음 작업" 요청은 [전체 개발 순서](GAME-DESIGN.md#전체-개발-순서)를 따른다. 설계 문서가 있다는 이유로 완료로 표시하지 않는다.

## 2. 착수 전 확인

1. `git status -sb`, 최신 기본 브랜치, 열린 PR을 확인한다. 설계의 "현재 구조와 한계"는 `fa1f93c` 기준이므로 달라진 부분이 있는지 해당 심볼만 다시 확인한다.
2. 설계의 [경계](HA-INTEGRATION-DESIGN.md#3-지켜야-할-경계)와 해당 ID의 완료 조건을 읽는다. [먼저 결정할 것](HA-INTEGRATION-DESIGN.md#12-먼저-결정할-것)에 해당하면 사용자에게 확인한다.
3. 상태값은 기억에 의존하지 않는다. HA 공식 소스의 `strings.json`과 `sensor.py`를 [최소 지원 버전](../requirements_test_min.txt)의 태그와 [현재 테스트 버전](../requirements_test.txt)에서 확인하고, 확인한 버전을 코드 주석과 진행 기록에 남긴다.
4. 특정 개발자의 집에 있는 엔티티 이름이나 기기 구성을 코드, 테스트, 문서에 넣지 않는다. 테스트에는 가상의 엔티티 ID를 쓴다.

## 3. 먼저 볼 코드

경로는 `custom_components/homelife/` 기준이다.

| 책임 | 파일과 심볼 |
|---|---|
| 연결과 직접 조작 | `room_lighting.py`의 `async_bind_object`, `async_toggle_object`, `_watch_light`, `_SNAPSHOT_ATTRIBUTES` · `apartment.py`의 `set_binding` |
| 같은 기기의 엔티티 찾기 | `appliances.py`의 `vacuum_mopping` (HA-01이 일반화할 기존 사례) |
| 가전 해석 | `appliances.py`의 `appliance_phase`와 이를 복제한 `frontend/appliance-state.js` |
| 알림 해석 | `signals.py`의 `doorbell_ringing`과 이를 복제한 `frontend/notice-state.js` |
| 기기 반응 | `room_snapshot.py`의 `_device_activity`, `_resident_device_reaction`, `_appliance_reaction`, `_notice_reaction`, `AMBIENT_TURNS`, `_ambient_due` |
| 스냅샷 | `room_snapshot.py`의 `_apartment_snapshot` (`enriched_bindings`) |
| 인지와 센서 목록 | `room_perception.py`의 `RoomView` · `room_environment.py`의 `_find_sensor_sources`, `_sensor_readings` |
| 불편도와 부탁 | `feelings.py`의 `AXES` · `requests_rules.py` · `requests_apply.py`의 `plan_apply` · `safety.py`의 `KIND_DOMAINS` |
| 안내 | `room_notices.py`의 `NOTICE_KINDS`, `_update_window_notices` |
| 연결·조작 화면 | `frontend/view/object-info.js`, `frontend/view/input.js`, `frontend/view/catalog.js`의 `TOGGLEABLE_DOMAINS` |
| 모션 | `frontend/scene/pose-table.js`의 `POSES`, `chore-motion.js`, `social-motion.js`, `companion-motion.js`, `characters.js` |

## 4. 공통 구현 규칙

- **해석은 한 곳에서 한다.** 원시 상태를 공통 의미로 바꾸는 순수 함수를 서버에 두고 스냅샷에는 결과를 보낸다. 프런트엔드에 같은 해석을 새로 복제하지 않는다. HA-02에서 `appliance-state.js`의 상태 목록을 서버가 보낸 단계 값으로 바꾼다.
- **시각은 전환으로 판단한다.** `last_changed`는 HA 재시작으로 바뀐다. 시작과 완료는 이전 상태와 새 상태를 모두 아는 경우에만 기록한다. 이전 상태가 없거나 `unavailable`·`unknown`이면 기록하지 않는다.
- **평가는 부작용이 없어야 한다.** `_evaluate_residents`는 조명 반응과 진단에서도 호출된다. 전환 기록은 상태 변경 콜백에서 하고 평가에서는 읽기만 한다.
- **레지스트리는 틱마다 훑지 않는다.** 역할 목록은 연결이나 레지스트리가 바뀔 때 만들고 틱에서는 상태만 읽는다.
- **점유 규칙을 재사용한다.** 한 명만 하는 행동은 `_Seats`로 자리를 잡는다. 같은 가구를 다른 주민이 쓰고 있으면 기다리거나 다른 행동을 고른다.
- **허용 목록은 함께 바꾼다.** `ENTITY_LINK_DOMAINS`, `REQUEST_KINDS`, `AXES`, 가구 종류를 추가하면 저장값 검증, 진단 도구, 번역, 프런트엔드 목록, 관련 테스트를 같은 PR에서 바꾼다.
- **개인 정보를 내보내지 않는다.** 스냅샷, 일지, 로그, [MCP 진단](MCP-DESIGN.md)에 제목, 위치, 사람 이름, 방별 재실 이력이 없는지 테스트한다.

## 5. 모션은 필수 범위

새 행동을 추가하는 작업은 [설계의 모션 목록](HA-INTEGRATION-DESIGN.md#motions)에 있는 모션까지 구현해야 완료다. **서버 행동과 모션을 다른 PR로 나누지 않는다.** 모션을 끝내지 못하면 그 행동을 서버에서도 배정하지 않는다.

1. 번호를 확인한다. [모션 설계](RESIDENT-ACTION-DESIGN.md)와 열린 PR에서 마지막 ACT 번호를 찾고 겹치면 다음 번호를 쓴다.
2. 사람은 `pose-table.js`의 자세와 박자부터 만들고, 가구와 닿거나 두 명이 함께하면 해당 모션 파일을 쓴다. 반려동물, 로봇, 모리는 `companion-motion.js`에 추가한다.
3. 손 소품은 `attachProp`으로 붙이고 행동이 끝나면 원래대로 되돌린다. 매 프레임 형상과 재질을 만들지 않는다.
4. `strings.js`에 한국어·영어 행동 이름, 생각, 감정을, `activity-icons.js`에 아이콘을 추가한다.
5. [모션 누락 검사](../tests/frontend/motion-coverage.test.mjs)를 통과시킨다. 이 검사는 이름이 있는 행동에 사람 모션이 있는지 본다. 새 행동을 `GAPS`에 넣어 통과시키지 않는다. 반려동물 전용 행동은 이 검사의 `OTHERS` 규칙에 추가하고, 실제로 움직이는지는 [반려동물 모션 테스트](../tests/frontend/companion-motion.test.mjs)에서 확인한다.
6. 모션 설계 문서에 ACT 번호와 결과를 추가한다. 손과 소품의 접촉, 박자, 전환 기준은 [모션 지시서의 검증 절](RESIDENT-ACTION-AGENT.md#checks)을 따른다.

## 6. 작업별 지침

### 1단계 · HA-01~03

- **HA-01** — 역할을 고르는 순수 함수와 레지스트리 조회를 분리한다. `_bound_entities`에 역할로 찾은 엔티티를 더해 구독한다. `_room_sensor_registry_changed`는 구역이 연결된 방이 없으면 바로 끝나므로 역할 갱신을 그 조건 앞에 둔다. `vacuum_mopping`은 결과가 같다는 테스트를 먼저 만든 뒤 옮긴다.
- **HA-02** — 통합별 표를 데이터로 두고 `platform`으로 고른다. 전력 판단은 시각을 입력으로 받는 상태 기계로 만들어 고정 시각으로 검사한다. 상태 센서와 이벤트가 몇 초 차이로 완료를 알리는 경우와 `end`에서 바로 꺼지는 경우를 모두 테스트한다. 기존 `last_changed` 기준을 전환 기록으로 바꾸므로 기존 [가전 테스트](../tests/components/homelife/test_appliance_objects.py)에서 의도한 차이만 고친다.
- **HA-03** — `hvac_action` 속성이 **없는** 경우와 `idle`인 경우를 구분한다. 초인종 규칙은 서버와 `notice-state.js`가 어긋나지 않게 한다. 잠금 해제 확인은 `toggle_object` 요청에 선택 필드를 추가하고, 이전 화면이 보낸 요청은 안전하게 거절한다. 기존 화면은 디오라마에서 잠금장치를 누르면 바로 요청하므로 `input.js`와 `object-info.js` 두 경로를 모두 바꾼다.

### 2단계 · HA-15, HA-04~06

- **HA-15** — 기존 반응의 결과를 고정 시드로 기록한 뒤 시작한다. `_device_activity`를 기기 종류별 표로 정리하고 시작·동작 중·완료 구간을 더한다. 기존 순서는 종류 이름의 고정 순서로 하나만 고르므로, 최근에 반응하지 않은 기기를 고르는 규칙으로 바꿀 때 회귀를 확인한다. 범위가 크면 ① 가전과 조리 기기 ② 음악과 TV ③ 바람·온기·습기·커튼 순으로 PR을 나누되 각 PR에 모션을 포함한다.
- **HA-04** — 켜고 끈 집에 같은 시각과 시드를 주어 비교한다. 1분마다 바뀌는 동작 센서로 방 왕복이 없는지 하루를 시뮬레이션한다.
- **HA-05** — `presence_from_state`를 재사용한다. 도착 판정은 상태 기계로 만들고 위치 흔들림, 재시작, `unknown` 경유를 테스트한다. LIFE-10·11의 외출 상태를 만들지 않는다.
- **HA-06** — 안내 우선순위와 `MAX_NOTICES`로 잘리는 순서를 확인해 안전 안내가 다른 안내에 밀려 사라지지 않게 한다. 문구는 HomeLife를 경보 장치로 오해하지 않게 쓴다.

### 3단계 · HA-07~08

- **HA-07** — 가상 물주기는 집안일, 창작 재료, 여가 후보 등 여러 경로에서 시작될 수 있다. `water_plant`를 쓰는 곳을 모두 찾아 연결된 화분을 제외한다. 이 문서의 대상은 `plant`이며 `planter_box`의 재배 규칙은 바꾸지 않는다.
- **HA-08** — `AXES`를 순회하는 코드와 저장값 복원, 학습(`coping_value`)이 새 축에서도 맞는지 확인한다. `ventilate`는 `requests_apply.py`의 단일 동작 원칙과 실행 직전 재검사를 따른다.

### 4단계 · HA-09~10

- **HA-09** — 조작마다 별도 스키마로 값의 형식과 범위를 검증한다. 클라이언트가 HA 액션 이름이나 임의 데이터를 넘길 수 없어야 한다. 기존 `_toggling_entities`의 중복 요청 방지를 재사용한다. 관리자 검사를 유지한다.
- **HA-10** — 곡이 바뀌며 상태가 `buffering`이나 `idle`을 잠깐 거치는 경우에 행동이 끊기지 않게 한다. 제목과 가수가 스냅샷에 들어가지 않는지 테스트한다.

### 5단계 · HA-11~14

- **HA-11** — `todo` 상태의 숫자만 읽고 `todo.get_items`는 호출하지 않는다. 벽걸이는 `wall_mount.py`의 기존 규칙을 따른다.
- **HA-12** — 단위 변환은 HA의 변환기를 쓴다. 새 오브제의 모델과 크기는 [오브제 공통 규칙](OBJECT-INTERACTION-ROADMAP.md#공통-규칙)을 따른다.
- **HA-13** — 통합 소스에서 확인하지 못한 값은 넣지 않는다. 열린 O-10 작업과 같은 오브제를 중복으로 만들지 않는다.
- **HA-14** — 새 도메인 두 개를 추가하는 것부터 시작한다. 잔디깎이는 바깥 배경에만 그린다.

## 7. 검증

변경한 범위부터 실행한다. 백엔드는 Linux나 WSL의 HA 테스트 환경을 사용한다.

```bash
python -m pytest tests/components/homelife/test_appliance_objects.py tests/components/homelife/test_climate_objects.py tests/components/homelife/test_notice_objects.py -q
python -m pytest tests/components/homelife -q
ruff check . && ruff format --check .
node --test tests/frontend/motion-coverage.test.mjs tests/frontend/companion-motion.test.mjs
npm test
npm run test:browser
```

모든 작업에서 아래 경우를 확인한다.

| 경우 | 기대 결과 |
|---|---|
| 연결 없음 | 기존 가상 일과와 같다 |
| `unavailable`, `unknown`, 처음 보는 값 | 반응하지 않고 오류도 없다 |
| HA 시작, 통합 다시 불러오기, 재연결 | 시작·완료·귀가·울림 반응이 새로 생기지 않는다 |
| 상태가 짧은 간격으로 반복 변경 | 행동이 흔들리지 않는다 |
| 하루 종일 켜진 기기 | 주민이 붙잡히지 않는다 |
| 반응 도중 기기 정지, 오브제 삭제, 연결 해제 | 행동과 소품이 정리되고 일과로 돌아간다 |
| 주민의 자율 행동 | HA 서비스 호출이 0회다 |
| 새 행동 | 주민 종류별 모션이 있고 모션 줄이기에서도 구별된다 |

Chromium에서는 패널과 카드 모두에서 기기의 시작·동작 중·완료 장면을 확인한다. 반응하는 주민이 가구를 바라보고, 손이나 얼굴이 가구를 뚫지 않으며, 콘솔 오류가 없어야 한다.

## 8. 리뷰와 인계

- **독립 리뷰가 필요한 작업:** HA-01~10, HA-15. 행동 우선순위, 저장 형식, 실기기 조작 가운데 하나 이상을 바꾼다. 특히 HA-03의 잠금 해제와 HA-09의 조작은 권한과 재검사 경로를 중점으로 본다.
- 나머지는 기존 규칙만 쓰면 자체 점검으로 충분하다. 핵심 규칙이나 저장 형식을 바꾸게 되면 독립 리뷰를 받는다.
- 같은 PR에서 [설계의 작업 목록과 진행 기록](HA-INTEGRATION-DESIGN.md#13-진행-기록), [모션 설계](RESIDENT-ACTION-DESIGN.md), [전체 개발 순서](GAME-DESIGN.md#전체-개발-순서)를 갱신한다. 기존 계약을 바꾸면 [오브제 로드맵](OBJECT-INTERACTION-ROADMAP.md)의 해당 설명도 고친다.
- 자동 테스트와 실제 HA 기기 확인을 구분한다. 확인한 통합과 버전, 확인하지 못한 통합, 자체 점검과 독립 리뷰 여부, 다음 작업 ID를 남긴다.
