# 주민 행동 결정 구조 개선 에이전트 지시서 (PLAN)

[설계](RESIDENT-PLANNER-DESIGN.md) · [저장소 지침](../AGENTS.md) · [전체 개발 순서](GAME-DESIGN.md#전체-개발-순서)

PLAN-00~10과 그 사이에 먼저 하는 PLAN-CI의 작업 지시서다. 설계와 다르면 설계의 원칙(§2)과 완료 기준(§5)이 우선한다. 이 묶음의 역할과 리뷰 방식은 저장소 지침의 기본값보다 우선한다.

## 1. 역할

| 역할 | 모델 | 맡는 일 |
|---|---|---|
| 조율 | Sonnet으로 충분하다 | 세션을 하나씩 열고, 머지를 확인한 뒤 다음을 연다. 코드를 읽거나 고치지 않는다 |
| 구현 | **Sonnet**, PR마다 새 세션·새 워크트리 | 작업 ID 하나를 구현하고 머지까지 맡는다 |
| 사전 점검 | Opus 에이전트 1회. **PLAN-02·04·08만** | 코드를 쓰기 전에 구현자가 만든 [이동 표](#move-table)의 빠진 곳을 찾는다 |
| 리뷰 | Opus 에이전트, 회차마다 새로 | [리뷰 기준](#review)만 본다. 코드를 고치지 않는다 |

구현을 Opus로 올리는 경우는 하나다. PR을 나눈 뒤에도 같은 이유로 막히면, 조율이 사용자에게 알리고 그 PR만 Opus로 바꿀지 묻는다.

## 2. 진행 순서

1. 조율은 열린 PR, [진행 상황](RESIDENT-PLANNER-DESIGN.md#9-진행-상황)을 확인하고 첫 미완료 작업을 고른다. 순서는 [작업 카드](#cards)에 적힌 순서이며 **PLAN-CI는 PLAN-00 다음, PLAN-01 앞**이다. 두 문서가 `main`에 없으면 먼저 머지한다. 열린 기능 PR이 `room_snapshot.py`를 바꾸고 있으면 그 PR이 끝난 뒤 시작한다.
2. 구현 세션 **하나**를 열고 [구현 요청문](#build-prompt)을 보낸다. 다음 세션을 미리 열지 않는다.
3. 구현 세션은 [공통 절차](#common)와 해당 [작업 카드](#cards)를 따른다.
4. 리뷰를 통과하고 필수 CI가 성공하면 묻지 않고 squash 머지한다.
5. 조율은 머지 커밋을 확인하고 다음 작업을 연다. 머지 뒤 `main`의 CI는 기다리거나 확인하지 않는다. 작업 사이에 계속할지 묻지 않는다.

**멈추고 사용자에게 알릴 때**

- 2회차 리뷰에도 막음이 있고, PR을 나눠도 풀리지 않음
- 결과를 재현하려면 새 구조에 예외를 더해야 함
- 저장 형식의 버전을 올려야 하거나 실제 기기를 조작해야 함

앱이 새 세션 시작을 거부하면 시작 카드를 남긴다. 구현 세션은 결과를 마지막 메시지로만 보고한다.

<a id="build-prompt"></a>

### 구현 요청문

`<ID>`와 `<작업 이름>`만 바꾼다. 내용을 다시 설명하거나 문서를 붙여 넣지 않는다.

> HomeLife의 **<ID> <작업 이름>** 하나만 구현해 주세요. `docs/RESIDENT-PLANNER-AGENT.md`의 §2~§5와 §6의 <ID> 카드, `docs/RESIDENT-PLANNER-DESIGN.md`의 §2·§3과 §4의 해당 절만 읽고 시작하세요. 최신 `origin/main`에서 만든 새 워크트리에서 작업합니다. 다른 PLAN 작업, 새 행동, 관련 없는 정리는 하지 마세요. 리뷰를 통과하고 필수 CI가 성공하면 squash 머지까지 해 주세요. 사용자가 승인했습니다. 중간에 계속할지 묻지 말고, 결과는 §7 형식의 마지막 메시지로만 보고해 주세요.

<a id="compare"></a>

### 비교 도구

- `scripts/planner_map.py` — 결정 함수의 구간, 행동·방·가구를 정하는 줄, 상태 쓰기. `--activity nap`처럼 거른다.
- 테스트에서 지금 계획하면 나올 결과만 보려면 `tests/components/homelife/helpers.py`의 `preview`를 쓴다. 집의 기록은 바뀌지 않는다.
- `scripts/compare_plans.py <기준 커밋>` — 기준 커밋과 작업 트리의 `custom_components`를 작업 트리의 테스트 도구로 돌려 매 틱의 화면·저장 데이터를 비교한다. 상황은 `tests/components/homelife/plan_scenes.py`와 `plan_situations.py`에 있고, 통합 코드를 부르는 곳은 `plan_scenes.py`의 `Home` 하나다. 함수 모양을 바꾸면 여기를 고친다.
- 결정하는 줄이 하나도 실행되지 않으면 CI의 `compare plans coverage`가 실패한다. 상황을 더하거나, 못 지나가는 이유를 `UNREACHED`에 적는다.

<a id="common"></a>

## 3. 공통 절차

### 시작

1. `git status -sb`, `git log -1`, 열린 PR을 확인한다.
2. 작업 카드의 **읽을 곳**만 읽는다. 줄 번호는 바뀌므로 심볼 이름으로 찾는다.
3. PLAN-04~09는 [이동 표](#move-table)를 먼저 만든다. 이 표가 곧 작업 목록이자 PR 설명이다.

<a id="move-table"></a>

### 이동 표

옮길 행동의 방, 행동, 가구를 **정하거나 바꾸는 모든 대입**을 적는다. `scripts/planner_map.py`(PLAN-01)의 출력에서 시작한다.

| 지금 위치(심볼·조건) | 정하는 값 | 바꾸는 앞의 결과 | 읽는 상태 | 쓰는 기록 | 옮길 규칙 | 비교 상황 |
|---|---|---|---|---|---|---|

- **바꾸는 앞의 결과**가 비어 있지 않으면 뒤에서 덮어쓰는 코드다. 규칙이 미리 계산해 한 번에 제안하도록 옮긴다.
- **비교 상황**이 비어 있으면 비교 도구가 지나가지 않는 곳이다. 상황을 먼저 더하고 옮긴다.

### 옮기기

1. 비교 도구로 옮기기 전 결과가 기준과 같은지 확인한다. `python scripts/compare_plans.py origin/main --quick`(Python 3.14와 테스트 요구 사항이 있는 환경, 1분 안). 전체 비교와 [실행하지 않은 줄](#compare) 검사는 PR 제목에 `PLAN-`이 있으면 CI의 `compare plans` 작업이 한다.
2. 행동 하나를 옮기고 큰 함수에서 **바로 지운다**. 복사본, 재수출, 옛 이름을 남기지 않는다.
3. 관련 테스트와 빠른 비교를 돌린다. 다르면 다음으로 넘어가지 않고 처음 달라진 틱부터 고친다.
4. 카드의 행동을 모두 옮길 때까지 반복한다. 행동 단위로 커밋한다.

옮긴 심볼을 쓰던 테스트는 불러오는 위치만 고친다. **기대값은 바꾸지 않는다.** 바꿔야 한다면 결과가 달라진 것이므로 원인을 찾는다.

옮기는 코드가 600줄을 넘을 것 같으면 시작할 때 `a`, `b`로 나눈다. 각각 따로 머지할 수 있어야 하며, 나눈 이유를 진행 상황 표에 적는다. 이미 연 PR을 키우지 않는다.

### 규칙을 쓸 때

- 규칙은 `Tick`, 주민, 자리 조회만 받는다. `self`, `hass`, 다른 규칙 모듈을 받거나 불러오지 않는다.
- 여러 규칙이 쓰는 판정은 기존 순수 모듈이나 `planner/checks.py`에 둔다. 규칙이 두 개 이상 쓸 때만 옮긴다.
- 기록할 것은 `Proposal.record`로 돌려준다. 규칙에서 기록이나 `_world_dirty`를 바꾸지 않는다.
- 무작위 값의 키, 주민 순서, 자리 잡는 시점, 비교 부등호를 바꾸지 않는다.
- 이름 정리, 조건 단순화, 최적화를 함께 하지 않는다. 결함을 찾으면 재현한 채로 옮기고 설계의 [남길 목록](RESIDENT-PLANNER-DESIGN.md#later)에 적는다.

## 4. 토큰 아끼기

**읽기**

- `room_snapshot.py`를 통째로 읽지 않는다. `scripts/planner_map.py`로 구간을 찾고 필요한 줄만 읽는다. 한 번에 300줄을 넘기지 않는다.
- CHOICE, PLAY, 다른 설계 문서를 읽지 않는다. 필요한 표는 카드에 링크한다.
- 이미 읽은 구간을 다시 읽지 않는다. 고친 뒤에는 `git diff -- <파일>`로 그 부분만 본다.
- 옮기는 코드를 답변이나 PR 설명에 옮겨 적지 않는다. 심볼 이름만 쓴다.

**실행**

- 테스트는 `-q`로 돌리고 출력은 끝부분만 본다. 실패하면 그 테스트 하나만 다시 돌려 로그를 읽는다.
- 로컬에서는 카드의 테스트와 빠른 비교만 돌린다. 전체 pytest, 전체 `npm test`, 브라우저 테스트, 전체 비교는 PR의 CI에 맡긴다. 이 묶음은 화면 코드를 바꾸지 않으므로 프런트엔드 테스트를 로컬에서 돌리지 않는다(PLAN-10 제외).
- CI를 반복해서 조회하지 않는다. 실패하면 실패한 작업의 로그에서 `FAILED`와 `Error` 줄부터 본다.
- 큰 이동은 손으로 다시 쓰지 말고 파일 사이로 옮긴 뒤 필요한 부분만 고친다. 다시 쓰면 토큰도 더 들고 조건이 빠지기 쉽다.

**에이전트**

- 구현 세션은 사전 점검과 리뷰 외의 서브 에이전트를 열지 않는다.
- 리뷰에는 PR 번호, 이동 표, 비교 결과만 준다. 이전 대화나 구현 과정을 전달하지 않는다.
- 리뷰 전에 [구현자 점검](#self-check)을 끝낸다. 리뷰 한 회를 줄이는 것이 가장 큰 절약이다.

아끼려고 비교, 테스트, 리뷰를 건너뛰지 않는다.

<a id="self-check"></a>

## 5. 구현자 점검과 리뷰

### PR을 열기 전

- [ ] 이동 표의 모든 줄을 옮겼고, 큰 함수에서 지웠다
- [ ] 빠른 비교의 차이가 0이다. PLAN-02는 허용한 차이만 있다
- [ ] 옮긴 규칙 하나를 일부러 바꾸면 비교나 테스트가 실패한다. 확인한 뒤 되돌렸다
- [ ] 규칙이 상태를 바꾸거나 다른 규칙을 불러오지 않는다
- [ ] 저장 데이터와 `explain_behavior`의 이유가 그대로다
- [ ] 관련 pytest와 Ruff(`requirements_lint.txt`의 버전) 통과
- [ ] 크기 상한을 줄어든 만큼 낮췄다
- [ ] 진행 상황 표를 갱신했다. 다음 작업의 읽을 곳이 바뀌었으면 카드도 고쳤다

<a id="review"></a>

### 리뷰 요청문

> HomeLife PR <번호>를 리뷰해 주세요. 결과를 바꾸지 않고 코드를 옮기는 PR입니다. 코드를 고치지 마세요. `docs/RESIDENT-PLANNER-DESIGN.md`의 §2와 `docs/RESIDENT-PLANNER-AGENT.md` §5의 R1~R7만 판정하고, 항목마다 근거를 한두 줄로 적어 주세요. CI가 돌린 검사는 결과만 확인하고 다시 돌리지 마세요. 원래 있던 결함, 이름, 취향, 추가 개선은 막음이 아닙니다. 막음에는 재현 조건과 잘못된 결과를 적어 주세요.

| # | 항목 | 막음이 되는 경우 |
|---|---|---|
| R1 | 결과 | 비교에 차이가 있거나, 이동 표에 있는데 비교가 지나가지 않은 곳이 있다 |
| R2 | 빠진 곳 | 이동 표에 없는 대입이 남아 옮긴 행동을 바꾼다 |
| R3 | 중복 | 같은 판단이 옛 함수와 새 규칙에 모두 있다 |
| R4 | 책임 | 규칙이 상태를 바꾸거나 다른 규칙에 기댄다. 정한 뒤에 행동을 바꾼다 |
| R5 | 저장 | 저장 데이터가 달라지거나 이전 데이터를 열지 못한다 |
| R6 | 테스트 | 기대값을 바꾸거나 검사를 약하게 했다. 규칙을 깨도 실패하지 않는다 |
| R7 | 범위 | 새 행동이나 관련 없는 변경이 있다 |

막음을 고친 뒤 새 에이전트에게 다시 맡긴다. 2회차에도 막음이 나오면 막음을 함께 놓고 공통 원인을 적은 뒤 PR을 나눈다. 리뷰 뒤에 코드가 바뀌면 그 판정은 무효다. `main` 병합, 문서 변경, CI 실패만 고친 커밋은 예외다. CI를 고치며 기대값, 검사 강도, 제품 동작을 바꿨다면 마지막 보고에 적는다.

<a id="cards"></a>

## 6. 작업 카드

틱의 입력은 `planner/tick.py`의 `Tick`, 자리 장부는 `planner/seats.py`, 기록 쓰기는 `planner/commit.py`에 있다. 위치는 `custom_components/homelife/` 기준이고, 따로 적지 않은 심볼은 `room_snapshot.py`의 `_evaluate_all` 안에 있다. 테스트는 `tests/components/homelife/` 기준이다.

### PLAN-00 · 테스트의 ID와 시각 고정

- **읽을 곳** — `conftest.py`, `helpers.py`, `.github/workflows/tests.yml`. `uuid4`를 쓰는 모듈은 `apartment.py`, `hazards.py`, `room_notices.py`, `room_requests.py`, `room_storage.py`, `diagnostic_*.py`다. 원인 설명은 PR #308, #312, #320.
- **할 일**
  1. 자동으로 적용되는 fixture에서 ID를 정해진 순서로 만든다. 제품 코드의 ID 방식은 바꾸지 않는다.
  2. 통합 설정(`entry`)이 끝나기 전부터 시각을 고정한다. 설정 뒤에 고정하면 #308과 같은 실패가 남는다.
  3. 실제 시각을 읽는 테스트 파일 38개를 확인한다. 고정한 시각에서 그대로 통과하면 고치지 않는다.
  4. 여러 시드로 ID와 시각을 바꿔 돌리는 정기 작업을 더한다. 실패하면 시드를 출력한다.
- **주의** — 고정한 뒤 실패하는 테스트는 무작위에 가려진 결함일 수 있다. 기대값을 바꾸기 전에 원인을 적는다. 눈사람 PR에서 실패한 `test_new_world_has_mori_as_an_ordinary_resident`의 원인도 확인한다.
- **로컬 테스트** — `test_storage.py`, `test_visitors.py`, `test_plant_objects.py`, `test_room_onboarding.py`, `test_pet_devices.py`
- **끝** — 같은 커밋의 전체 pytest를 CI에서 3번 돌려 결과가 같다.

### PLAN-CI · CI 시간 줄이기

PLAN-01부터는 PR마다 CI를 기다리므로 먼저 한다.

- **지금 값(2026-12-27, PR #328)** — 백엔드 작업 6개가 동시에 돌며 4~10분(가장 느린 것이 대기 시간), 그중 pytest가 대부분이고 준비는 약 40초다. 프런트엔드는 browser 6개가 5~10분, `frames`가 8분, `unit`이 4분이다.
- **읽을 곳** — `.github/workflows/tests.yml`, `frontend.yml`, `.github/scripts/backend_changes.py`, `conftest.py`의 `--shard`
- **할 일**
  1. 먼저 잰다. 느린 테스트 30개(`--durations`)와 작업별 시간을 PR에 적는다.
  2. 백엔드 작업을 개수가 아니라 걸린 시간으로 고르게 나눈다. 그래도 길면 작업 수를 늘린다.
  3. 느린 테스트의 반복 준비를 줄인다. 검사하는 상황과 기대값은 그대로 둔다.
  4. `frames`는 필수 검사가 아니므로 동작·장면 파일이 바뀐 PR과 수동 실행에서만 돌린다. browser 작업의 불균형도 같은 방법으로 맞춘다.
- **주의** — 테스트를 지우거나 건너뛰지 않는다. 필수 검사 이름과 브랜치 보호 설정을 바꾸지 않는다. 지원 최소 버전(HA minimum) 검사를 PR에서 빼는 것은 사용자에게 먼저 묻는다.
- **로컬 테스트** — 나누기 코드의 테스트
- **끝** — 모든 테스트가 그대로 한 번씩 돈다(수집 수가 같다). 백엔드 대기 시간이 3번 실행에서 6분 이하이고, 못 미치면 이유와 실제 값을 적는다. 진행 상황 표에 PLAN-CI 줄을 더한다.

### PLAN-01 · 비교 도구와 크기 제한

- **읽을 곳** — `day_sim.py`, `choice_engine.py`, `choice_metrics.py`, `test_choice_refuge_matrix.py`, `diagnostic_planner.py`의 `_Planner`, `room_storage.py`의 `_storage_data`
- **할 일**
  1. `scripts/planner_map.py` — 결정 함수의 구간, 행동·방·가구를 정하는 대입, 상태 쓰기를 심볼과 줄 번호로 짧게 출력한다. 행동 이름으로 거를 수 있다.
  2. `scripts/compare_plans.py <기준 커밋>` — 현재 테스트 도구로 두 커밋의 통합 코드를 각각 돌려 화면 데이터와 저장 데이터를 비교한다. `--quick`은 로컬용으로 1분 안에 끝낸다. 처음 달라진 틱, 주민, 항목과 두 값만 출력한다.
  3. 두 커밋의 함수 모양이 달라도 돌도록 호출을 어댑터 하나로 감싼다. PLAN-02에서 `update_plan`이 없어진다.
  4. 저장한 뒤 다시 열어 이어서 돌리는 비교를 넣는다.
  5. 대입 54곳의 실행 여부를 재고 빈 곳에 상황을 더한다. `_Planner`는 계절, 김장, 명절, 마당을 비워 두므로 이것들은 `choice_engine.py`처럼 실제 엔진으로 돌린다.
  6. 크기 제한 검사와 CI 작업을 더한다.
- **주의** — 내부 기록 이름은 비교하지 않는다. 옮기면서 바뀐다. 화면 데이터와 저장 데이터가 기준이다.
- **CI 시간** — PLAN-CI가 맞춘 대기 시간을 늘리지 않는다.
- **로컬 테스트** — 새 도구의 테스트. 규칙 하나를 임시로 바꿔 차이를 찾는지 확인한다.
- **끝** — 54곳을 모두 지나가거나 못 지나가는 이유가 있다. CI에서 10분 안에 끝난다.

### PLAN-02 · 계획과 읽기 분리 · 사전 점검

- **읽을 곳** — `room_residents.py`의 `_advance_world`, `room_snapshot.py`의 `snapshot`·`_plan_residents`·`_resident_members_snapshot`·`_evaluate_residents`, `room.py`의 `_tick`·`_changed`·`_schedule_and_publish`·`_event_opportunities`·`_window_opened`, `room_notices.py`의 `_awake_residents`, `room_lighting.py`의 `_readers`·`_react_to_lights_out`, `room_requests.py`의 `_evaluate_residents` 호출부, `room_residents.py`의 `async_throw_ball`
- **할 일**
  1. 재결정 조건 표를 만든다. 열은 변경, 지금 화면에 반영되는 시점, 재결정 필요 여부, 테스트다. 이 표를 사전 점검에 맡긴다.
  2. 표의 테스트를 먼저 쓰고 지금 코드에서 통과하는지 확인한다.
  3. `_advance_world`의 계획을 저장하고 `snapshot()`부터 저장된 계획을 쓰게 한다. 그다음 나머지 읽기 7곳을 하나씩 바꾼다.
  4. `parcel_candidates`와 `conversation_turn.urgent`를 계획 결과로 옮긴다.
  5. `update_plan`과 조건 49개를 지운다.
- **주의** — 조명이 꺼질 때 `_readers`는 **끄기 전의** 밝은 방으로 읽던 주민을 찾는다. 저장된 계획을 써도 끄기 전 계획이어야 한다. 재시작 직후처럼 계획이 없을 때는 읽기가 아니라 호출한 쪽이 계획을 만든다. 저장된 계획을 화면 코드가 고치지 못하게 복사하거나 바꿀 수 없게 한다.
- **로컬 테스트** — `test_choice_tick.py`, `test_lights_out.py`, `test_notices.py`, `test_requests.py`, `test_conversations.py`, `test_world_events.py`, `test_editing.py`, `test_choice_engine_matrix.py`
- **끝** — 허용한 차이는 읽기가 계획과 다르던 경우뿐이며, PR에 목록이 있다.
- **나눌 때** — `a`: `snapshot()`과 재결정 표, `b`: 나머지 읽기와 `update_plan` 삭제

### PLAN-03 · 입력, 자리, 기록, 표시 분리

- **읽을 곳** — `_Seats`, `_Look`, `_evaluate_all`의 주민 반복문 앞(입력과 기록 불러오기), 반복문 끝의 `result.append`, 반복문 뒤의 기록 정리, `room_choice.py`의 `_keep_choices`, `activity.py`의 `commit`
- **할 일** — `planner/`에 `tick.py`, `seats.py`, `commit.py`, `present.py`를 만들고 옮긴다. 기록(`_bowl_log`, `_bed_log`, `_sleep_log`, `_tree_log`, `_errand_log`, `_wash_state`, `_toilet_log`, `_shower_log`, `_ball_log`, `_cooking`, `_coffee_brews`, `_baths`, `_lids`, `_shades`)은 행동별로 묶어 `commit.py`가 쓴다.
- **주의** — 반복문 안에서 앞 주민의 기록을 뒤 주민이 읽는 곳이 있다. `Tick`에 넣기 전에 틱 도중에 바뀌는 값인지 확인하고, 바뀌면 자리 장부처럼 따로 둔다.
- **로컬 테스트** — `test_seats.py`, `test_choice_tick.py`, `test_choice_restart.py`, `test_storage.py`, `test_daily_rhythm.py`

### PLAN-04 · 결정 함수, 고정·급한 욕구·불편 · 사전 점검

- **읽을 곳** — 행동을 정하는 첫 분기(`if pinned:`부터 `dark_bedtime`까지), 주민 순서를 정하는 `sorted`, `base_room`, `_choose_temperature_coping`, `_coping_target`, `_cope_with_darkness`, `_cope_with_air`, `_bored_leisure`, `outings.py`의 `stage`·`entry_door`
- **할 일** — `decide.py`와 `Proposal`을 만들고 `rules/fixed.py`, `rules/urgent.py`, `rules/comfort.py`로 옮긴다. 남은 행동은 옛 함수를 부르는 임시 규칙 하나가 맡는다. 사전 점검에는 이동 표와 `Proposal`의 모양을 함께 맡긴다. 뒤 PR이 모두 이 모양을 쓴다.
- **주의** — 불편 대응은 방을 먼저 바꾸고 나중에 행동을 정한다. 방 결정까지 규칙 하나가 맡아야 한다. 피난의 시작과 끝을 여러 곳에 두지 않는다. CHOICE-01에서 리뷰가 길어진 원인이다.
- **로컬 테스트** — `test_outings.py`, `test_coping.py`, `test_coping_drinks.py`, `test_air_quality.py`, `test_humidity_light.py`, `test_feelings.py`, `test_choice_refuge_matrix.py`, `test_room_onboarding.py`
- **나눌 때** — `a`: `decide`와 고정·급한 욕구, `b`: 불편

### PLAN-05 · 잠

- **읽을 곳** — `sleeping_run`, `sleep_furniture`, `sleeping_place`, `place_before`, `sleeper_rank`, `bed_record`, `_sleep_spot`, `_pet_spot`, `_note_night_sleep`, `activity in ("sleep", "nap")`인 구간, 로봇의 `charge`, `WAKE_ALARM`
- **할 일** — `rules/sleep.py`. 밤잠, 낮잠, 일과의 잠, 어두운 방의 잠은 우선순위가 다르므로 규칙을 나눠 등록하고 잠자리 찾기는 함께 쓴다.
- **주의** — 자는 주민의 순서(`sleeper_rank`)는 자리 경쟁에 영향을 준다. 그대로 옮긴다. 잠자리가 없을 때 바뀌는 행동(`tired_rest`, `sweep`, `nap`)은 잠 규칙이 직접 제안한다.
- **로컬 테스트** — `test_daily_rhythm.py`, `test_pet_bed.py`, `test_choice_defects.py`, `test_routine.py`, `test_sleep_dreams.py`, `test_adaptation.py`

### PLAN-06 · 식사와 위생

- **읽을 곳** — 식사: `continuing_meal`, `_new_meal`, `kimchi_left`, `bowl_has_food`, `bowl_wants_food`, `continuing_coffee`, `_coffee_stage`, `EAT_BOWL`·`REFILL_BOWL` 구간. 위생: `toilet_turn`, `wash_turn`, `wash_preempted`, `bathing`, `drying`, `washed`, `shower_room_preempted`, `_mirror_step`
- **할 일** — `rules/meals.py`, `rules/hygiene.py`. 식사와 위생을 따로 커밋한다.
- **주의** — 커피와 샤워는 두 틱에 걸친다. 둘째 틱의 자리와 순서를 지킨다. 급한 배고픔과 일과의 식사는 순서가 다르다.
- **로컬 테스트** — `test_meals.py`, `test_cooking.py`, `test_pet_bowl.py`, `test_coffee_machine.py`, `test_washbasin.py`, `test_toilet.py`, `test_mirror.py`, `test_shower_booth.py`, `test_bath.py`
- **나눌 때** — `a`: 식사, `b`: 위생

### PLAN-07 · 기기 반응과 집안일

- **읽을 곳** — 기기: `_appliance_reaction`, `_notice_context`, `_notice_reaction`, `_member_device_reaction`, `_resident_device_reaction`, `_pet_vacuum_reaction`, `_error_robot`, `error_helper`, `welcoming` 분기. 집안일: `_chore_options`, `_supply_job`, `wanted_in`, `comfortable_job`, `jar_to_cover`, `chore_item`, `chore_log`
- **할 일** — `rules/devices.py`, `rules/chores.py`
- **주의** — PLAN-05에서 어두운 방의 잠과 일과의 잠 사이에 `devices.vacuum_help`를 등록했다. `decide.first`가 해당 순서에서만 청소기를 조회하므로 입력을 옮길 때도 이 순서를 지킨다. 마중은 주민 한 명만 한다(`greeted`). 틱 도중에 바뀌는 값이다. PLAN-06b에서 욕조 심부름은 `hygiene.Turns.continuing_tub`으로, 기기 반응과 커피가 욕실 방문보다 앞서는 판정은 `hygiene.preempted`로 옮겼다. 집안일의 시작 조건과 이어 하기 조건이 달라지면 한 틱 만에 끊긴다.
- **로컬 테스트** — `test_device_reactions.py`, `test_appliance_objects.py`, `test_notice_objects.py`, `test_robot_vacuum.py`, `test_family.py`, `test_welcome.py`, `test_choice_errands.py`, `test_plant_objects.py`, `test_jangdok.py`, `test_housework.py`
- **나눌 때** — `a`: 기기 반응, `b`: 집안일

### PLAN-08 · 취미·창작과 반려동물 · 사전 점검

- **읽을 곳** — 취미: `_occasional_leisure`, `hobby_soon`, `housework.choose`(방 후보는 `rules/chores.wanted_in`, 실제 시작은 `_evaluate_all`), `chore_rule.cover`, `_start_project`, `_project_places`, `creativity` 호출부, 도서관 책과 `admire` 분기. 반려동물: `tree_prior`, `tree_due`, `_cat_tree_step`, `cat_kind`, `ball_clock`, `_ball_tick`, `pet_care` 호출부
- **할 일** — `rules/hobbies.py`, `rules/pets.py`. 먼저 **여가의 답에 기대는 조건**(`leisure_pick`, `reason == "leisure"`, `activity in ("play", "rest", …)`)을 모두 표로 만들고 사전 점검에 맡긴다.
- **주의** — 이 PR이 가장 어렵다. 규칙을 여가 앞으로 옮기면 시작 횟수가 달라지기 쉽다. 여가 후보를 먼저 물어 지금 조건을 재현하되, 물어보는 것만으로 여가의 선택이 저장되면 안 된다. 창작의 시작·완성 수, 취미와 캣타워 횟수가 정확히 같은지 비교한다.
- **로컬 테스트** — `test_creativity.py`, `test_creativity_days.py`, `test_leisure_objects.py`, `test_music.py`, `test_together.py`, `test_cat_tree.py`, `test_pet_ball.py`, `test_pet_care.py`, `test_choice_metrics.py`
- **나눌 때** — 처음부터 `a`: 취미·창작, `b`: 반려동물로 나누는 것을 권한다.

### PLAN-09 · 여가와 함께 하는 일

- **읽을 곳** — `room_choice.py`, `choice_start`, `closed_now`, `company_of`, 반복문 뒤의 `event_phase` 구간, `quiet`, `welcoming`, `_shared_event`, `_shared_leisure`, `_claim_ball_pets`, `_pair_pet_play`, `_pair_friends`, `_listen_to_recitals`, `_watch_bird`, `sofa_ball.py`·`paper.py`·`parcel.py`의 `plan_*`, `separate_targets`
- **할 일** — `rules/leisure.py`와 `joint.py`. 임시 규칙을 지운다. `choice.py`의 점수와 규칙은 바꾸지 않는다.
- **주의** — `joint`는 `open_to_joint`인 주민만 바꾼다. 지금 바꾸는 주민과 정확히 같은지 비교한다. 처리 순서(공 → 행사 → 함께 놀기 → 반려동물 → 연주 듣기 → 춤 → 대화 → 사건)를 지킨다.
- **로컬 테스트** — `test_choice_wiring.py`, `test_choice_selector.py`, `test_choice_idle.py`, `test_shared_leisure.py`, `test_birthday.py`, `test_christmas.py`, `test_holidays.py`, `test_conversations.py`, `test_world_events.py`, `test_media_scenes.py`
- **나눌 때** — `a`: 여가, `b`: 함께 하는 일

### PLAN-10 · 마무리

- **읽을 곳** — `room_snapshot.py`에 남은 심볼 목록, `planner/decide.py`의 마지막 규칙 `leisure.propose`, `planner/joint.py`의 `open_to_joint`·`pair_balls`·`gathering`·`social`과 `shared.py`·`joint_events.py`, 프런트엔드의 `resident-thought.js`, `activity-icons.js`, `journal-filter.js`, `resident-diff.js`, `memory-replay.js`, `scene/pose-table.js`, `scene/state-signature.js`, `tests/frontend/motion-coverage.test.mjs`, `tests/frontend/motion-audit/scenes.mjs`
- **할 일**
  1. `_evaluate_all`과 쓰지 않는 코드를 지운다.
  2. 새 행동의 연결 누락 검사를 만든다. 이미 있는 검사를 합치고, 새 등록 형식은 꼭 필요할 때만 더한다. 화면 동작은 바꾸지 않는다.
  3. 설계 §5의 기준을 실제 값으로 채운다. 못 채운 항목은 숨기지 않고 적는다.
  4. `AGENTS.md`, PLAY 지시서의 "먼저 볼 곳", 전체 개발 순서를 고치고 PLAY-04를 다음 작업으로 적는다.
- **로컬 테스트** — 새 연결 검사와 관련 프런트엔드 단위 테스트

## 7. 보고와 인계

구현 세션의 마지막 메시지는 아래만 적는다.

```text
작업: ID, PR, 머지 커밋
옮긴 것: 행동 목록 / 줄어든 줄 수(결정 함수 전 → 후)
비교: 상황 수, 차이(없음 또는 허용 목록)
리뷰: 회차, 막음과 고친 방법
남긴 결함: 설계 §8에 적은 것
다음 작업에 필요한 것: 바뀐 심볼 위치, 주의할 점
확인하지 못한 것:
```

PR 제목은 `refactor: <옮긴 것> (<ID>)` 형식이다. 도구와 테스트만 바꾸면 `test:`를 쓴다. PR 설명에는 이동 표, 비교 결과, 점검 목록을 넣고 진행 과정은 쓰지 않는다.

릴리스는 이 지시서의 범위가 아니다. PLAN-02와 PLAN-10을 머지한 뒤에는 실제 집에서 확인할 것을 조율이 사용자에게 알린다.
