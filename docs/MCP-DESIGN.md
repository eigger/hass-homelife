# HomeLife LLM API와 MCP 설계

2026-12-18 · MCP-01~07 구현 완료 · [구현 지침서](MCP-AGENT.md) · [전체 개발 순서](GAME-DESIGN.md#전체-개발-순서)

## 1. 목표와 첫 검증 장면

개발자가 실행 중인 집을 바꾸지 않고 주민 행동의 근거를 확인할 수 있게 한다. 첫 범위는 관리자용 조회와 진단(MCP-01~04)이다. LLM은 실행 결과를 설명한다. 행동 선택, 점유 판정, 시간 진행은 계속 HomeLife가 맡는다. LLM 연결이 없어도 모든 게임 기능이 동작한다.

예를 들어 “왜 보리가 공을 따라가지 않았어?”라는 질문은 다음 순서로 조사한다.

1. `get_world`로 주민·방·공의 ID와 관찰 시점을 찾는다. 같은 이름이 여럿이면 사용자가 대상을 고른다.
2. `get_resident`로 실제 위치와 활동을, `get_occupancy`로 해당 공의 점유자를 확인한다. 배치한 방과 지금 있는 방을 구별한다.
3. `explain_behavior`로 해당 결정에서 실제 검사한 조건을 찾는다. WE-05가 공을 선점한 기록이라면 `get_events`에서 같은 사건을 확인한다. 현재 점유만으로 과거 행동의 이유를 추정하지 않는다.
4. 이전 결정 기록이 없으면 그 사실을 알린다. 다음 정상 평가를 기다린다. 조회를 위해 사건을 만들거나 행동을 다시 뽑지 않는다.

## 2. BLE ESL에서 가져올 구조

기준은 [hass-ble-esl의 llm_api.py](https://github.com/eigger/hass-ble-esl/blob/31ac1a1d2d0f2515afbc066b5c5ecd96214f9a91/custom_components/ble_esl/llm_api.py), [등록부](https://github.com/eigger/hass-ble-esl/blob/31ac1a1d2d0f2515afbc066b5c5ecd96214f9a91/custom_components/ble_esl/__init__.py), [테스트](https://github.com/eigger/hass-ble-esl/blob/31ac1a1d2d0f2515afbc066b5c5ecd96214f9a91/tests/components/ble_esl/test_llm_api.py), [연결 안내](https://github.com/eigger/hass-ble-esl/blob/31ac1a1d2d0f2515afbc066b5c5ecd96214f9a91/README.ko.md#ai-에이전트-mcp)다. 구현 시 [HA LLM API](https://contributors.home-assistant.io/core/internals/llm-api/)와 [공식 MCP 통합](https://www.home-assistant.io/integrations/mcp_server/)의 동작을 지원 버전별로 대조한다.

```text
MCP 클라이언트 → HA 공식 MCP 통합 ─┐
HA 내부 LLM 에이전트 ────────────┴→ HomeLife llm.API → llm.Tool → 진단용 읽기 모델
                                                                  ↑
                                               RoomRuntime의 정상 갱신에서 복사
```

- [async_setup](../custom_components/homelife/__init__.py)에서 HA 인스턴스당 한 번 `llm.async_register_api`로 등록한다. ID는 `homelife`, 이름은 `HomeLife`다. 별도 MCP 프로세스, 자체 HTTP 인증, 내부 WebSocket 클라이언트가 필요 없다.
- `async_get_api_instance`가 호출자별로 `llm.APIInstance`를 만든다. `api_prompt`에는 조회 순서와 제한을 넣는다. 각 도구 설명만 읽어도 대상 ID, 단위, 시점, 부작용을 알 수 있게 한다. 설명에 실제 집의 데이터는 넣지 않는다.
- BLE ESL의 목록 검색과 상세 조회, 호출별 관리자 재검사, 버전별 결과 변환을 적용한다. 태그 렌더링이나 이미지 입력은 가져오지 않는다. 쓰기 전 미리보기와 호출 제한은 후속 가상 상호작용에 적용한다.
- 진단 도구는 HomeLife 설정에서 명시적으로 켠 경우에만 노출한다. 초기값은 꺼짐이다. API 등록과 접근 허용을 분리한다. 비활성·미로드·비관리자는 빈 목록을 받고, 이전에 받은 도구도 실행할 수 없다.

### 연결과 검증 범위

[연결 안내](USER-GUIDE.ko.md#관리자용-mcp-진단) · 진단을 켜면 구독자 수와 무관하게 다음 정상 틱에서 [조회용 사본](../custom_components/homelife/diagnostic_world.py)을 만든다. 편집·투척·초기화 뒤에는 새 틱까지 `data.ready=false`이며 `revision`과 `observed_at`은 null이다. 주민이 없으면 다음 틱까지 오래 걸릴 수 있다. 진단 해제와 언로드 시에도 사본을 폐기한다.

HA 2026.9.3과 2026.10.4에서 도구 테스트와 공식 MCP 서버의 로컬 HTTP 목록·호출을 확인했다. 운영 HA 로그인과 여러 API를 함께 노출한 공용 경로 검증은 남아 있다.

HA에서 HomeLife 진단을 켜고 공식 MCP 통합을 추가한다. 관리자 계정으로 인증하고 전용 URL `https://<HA 호스트>/api/mcp/homelife`에서 도구 목록을 확인한다. 첫 호출은 `get_diagnostics`다. 응답의 `data.ready`가 참이면 `get_world`에서 ID를 찾는다. 인증은 HA의 로그인 절차를 우선한다. HomeLife가 토큰을 수집하거나 저장하지 않는다.

공용 `/api/mcp`에서는 HA 버전과 노출 설정에 따라 API 선택, 도구 이름 접두어, 읽기 전용 필터가 달라진다. 클라이언트는 반환된 실제 이름을 사용한다. 전용 URL에는 공용 URL의 읽기 전용 옵션이 적용되지 않는다. 공용 URL에는 다른 통합의 기기 제어 도구가 섞일 수 있으므로 HomeLife만 연결할 때는 전용 URL을 권장한다.

## 3. 읽어도 바뀌지 않는 상태

[websocket_subscribe](../custom_components/homelife/websocket.py)는 구독자를 추가하고 예보 확인을 요청하며 종료 시 방문을 기록한다. [snapshot](../custom_components/homelife/room_snapshot.py)은 계절을 기록하고 주민 일과를 진행하거나 직접 놀이 점유를 정리할 수 있다. 두 경로를 진단에서 호출하지 않는다. `update_plan=False`만으로 무부작용을 보장하지 않는다.

- [RoomRuntime](../custom_components/homelife/room.py)의 정상 틱과 이미 확정된 변경에서 필요한 원시 값만 복사한다. 조회는 한 번에 같은 불변 사본을 읽는다. 진단을 켰을 때만 수집하고 새 타이머, 구독, 센서 갱신, 저장, 방송을 만들지 않는다.
- 한 집의 한 실행 세대에만 유효한 불투명 `revision`을 발급한다. 편집이나 투척 등으로 사본이 낡으면 즉시 교체하거나 무효화한다. 최초 수집 전은 `not_ready`, 비활성화·초기화·언로드 시 사본과 추적을 폐기한다. 재로드 후 이전 참조를 재사용하지 않는다.
- 각 성공 응답은 `schema_version`, `revision`, `observed_at`(UTC ISO 8601), `data`, `warnings`를 갖는다. 관련 도구에 선택 인자 `revision`을 보내면 같은 사본만 허용한다. 바뀌면 `revision_changed`를 반환해 다시 조회하도록 한다. 행동 기록은 별도 `decided_at`과 `decision_id`를 갖는다.
- 목록은 안정된 ID 순서로 정렬하고 기본 10개, 최대 50개까지 반환한다. 다음 페이지는 같은 revision에 묶인 `next_cursor`로 조회한다. 보존 범위가 짧으면 실제 시작·종료 시각과 `truncated`를 표시한다. 기록이 없는 기간을 사건 0건으로 집계하지 않는다.

## 4. 도구 계약

MCP-01~07의 이름은 전용 URL 기준이다. 입력은 명시한 필드와 공통 조회 인자만 허용한다. 이름은 검색에만 쓰며 최종 대상은 HomeLife 내부 ID로 선택한다.

- `get_diagnostics`는 인자가 없다. 두 미리보기 도구는 `revision`이 필수이며 나머지 도구는 선택이다. 목록은 `limit`(1~50)과 `cursor`를 받는다. `data.items` 다음 페이지는 같은 필터에 `data.next_cursor`를 `cursor`로 전달한다. 마지막 페이지에서는 null이다.
- `get_world`의 방 좌표는 평면도 단위, 가구와 주민 좌표는 방 안의 백분율이다. 주민의 방 필터는 현재 방 기준이다. 별도 이름이 없는 가구는 종류를 표시한다.
- `get_memories`의 `since`는 시간대가 있는 ISO 8601 시각을 포함해 조회한다. `start`와 `end`는 페이지 분할 전 해당 기록의 양 끝 시각이다. 보존 기록이 없거나 요청이 가장 오래된 기록보다 앞서면 `truncated=true`다. 반복해서 요약된 기억은 마지막 발생 시각을 쓴다. 기록 사이의 연속성은 보장하지 않는다.
- `get_events`는 재발 제한을 `phase=cooldown`으로 구분한다. `get_relationships`의 `affinity_seconds`는 함께 보낸 누적 초, `last_interaction`은 보존된 두 주민의 최근 공동 기록이다. `get_bindings`의 `stale`은 온도계에 적용하며 판정 대상이 아니면 null이다.

| 단계 | 도구와 주요 입력 | 반환할 근거 |
|---|---|---|
| MCP-01 | `get_diagnostics()` | 스키마 버전, 활성 기능, 수집 준비 여부와 마지막 수집 시각. 첫 사본 전에도 준비 상태를 반환 |
| MCP-02 | `get_world(query?, room_id?)` | 방·주민·가구의 ID, 표시명, 종류와 위치 요약 |
| MCP-02 | `get_resident(resident_id)` | 배정 방, 현재 방, 활동, 가구 없는 여가의 종류(`idle_step`), 목표물, 욕구와 반응, 피난 정보(`shelter`: 떠나온 방, 이유, 시작 시각. 가족과 연결된 주민은 시각을 비운다) |
| MCP-02 | `get_events(room_id?, kind?)` | 진행 사건의 단계·대상·만료 시각과 기록된 재발 제한 |
| MCP-02 | `get_memories(resident_id?, since?, source?)` | 보존된 일지·기억·마당 방문의 종류·시각·관련 ID, 실제 조회 범위 |
| MCP-02 | `get_relationships(resident_id)` | 상대 ID, 기록된 관계와 최근 교류 요약 |
| MCP-02 | `get_bindings(room_id?)` | 오브제 ID, 연결 도메인, 가용성·오래된 값 여부. 원본 엔티티 ID와 속성은 제외 |
| MCP-03 | `explain_behavior(resident_id, decision_id?)` | 마지막 또는 지정한 결정의 선택·거절 근거, 평가 순서와 기록 공백 |
| MCP-04 | `get_occupancy(room_id?, furniture_id?)` | 좌석별 점유·예약 주체와 출처, 물어오기·WE-05·직접 놀이 구별 |
| MCP-04 | `validate_world(room_id?)` | 잘못된 참조, 중복 점유, 만료된 예약을 코드·관련 ID·근거와 함께 반환 |
| MCP-05 | `create_clone()` | 최신 진단 사본에서 본인의 복제본 생성 또는 교체. `clone_id`, UTC `expires_at`, 진행 중인 사건 반환 |
| MCP-05 | `inspect_clone(clone_id, resident_id?)` | 복제본의 진행 사건과 지정한 주민의 욕구 |
| MCP-05 | `set_needs(clone_id, resident_id, needs)` | `energy`, `hunger`, `fun`, `comfort` 중 하나 이상을 정수 0~100으로 변경하고 해당 주민의 전체 욕구 반환 |
| MCP-05 | `trigger_event(clone_id, room_id, kind)` | `rainbow` 또는 `parcel`을 해당 방에 추가하고 진행 사건 반환 |
| MCP-06 | `simulate(clone_id, resident_id, seed, weather, start_hour?, steps?, mode?, temperature?)` | 가상 시작·종료 시각, 스텝 수와 간격, 행동별 횟수와 마지막 욕구 |
| MCP-07 | `get_daily_summary(resident_id?)` | 현재 활동별 주민 수와 최근 24시간의 일지·기억·마당 방문 집계, 기록 범위 |
| MCP-07 | `preview_greeting(revision, resident_id)` | 인사 대상과 승인 대기 상태, 만료 시각 |
| MCP-07 | `preview_ball_throw(revision, room_id, x, y)` | 방 안의 정수 백분율 좌표(0~100), 선택한 반려동물과 공 ID, 승인 대기 상태, 만료 시각 |

### 생활 연동

`get_daily_summary`는 관찰 시각 기준 24시간 동안 보존된 행을 출처별로 집계한다. 반복 기억은 마지막 시각을 쓰며 같은 사건이 두 출처에 있을 수 있다. `start`와 `end`는 실제 기록의 양 끝이다. 집계하는 출처 중 하나라도 시작 시점까지 기록이 없으면 `truncated=true`다. 비어 있는 집계로 활동이 없었다고 판단하지 않는다.

- `get_world(room_id=마당 ID)`와 `get_occupancy`는 마당 가구와 임시 소품도 포함한다. 실내 계획이 사용하는 가구 목록은 그대로다.
- `get_memories`의 `source`는 `journal`, `memory`, `yard` 중 하나이며 생략 시 모두 포함한다. 최근 256건의 `yard_visit`은 시작 시각(`at`), 주민 한 명과 마당 ID, 처음 나타난 순서의 중복 없는 `activities`를 제공한다. 읽기와 재시작으로 방문을 추가하지 않는다.
- `get_daily_summary`의 `yard_visits`는 최근 24시간 안에 시작한 주민별 방문 건수다. `yard_activities`는 해당 활동이 있었던 방문 수다. 한 번 나가서 청소하고 쉬면 방문은 1건, 두 활동은 각각 1건이다. 함께 눈싸움을 하면 두 주민의 방문이 각각 기록된다. 도입 전 방문은 확인할 수 없다.

진단과 별도 가상 상호작용 옵션을 모두 켜면 미리보기 두 개를 추가한다. 집마다 5초에 한 번 요청할 수 있다. 성공하면 이전 요청을 교체하고 `pending_approval`과 UTC `expires_at`을 반환한다. 미리보기는 공을 점유하거나 월드를 진행하지 않는다. 승인 키와 요청자 ID는 MCP 응답과 저장본에서 제외한다.

관리자가 HA의 HomeLife 구성 화면을 다시 열어 제안을 선택하고 저장해야 실행된다. 다음 틱이나 사본 무효화, 옵션 해제, 재로드 또는 60초 경과 시 만료된다. 요청자 권한과 현재 설정·revision을 재검사하고 한 번만 처리한다. 인사는 기존 친밀도·일지·반응 규칙을 따르고 공놀이는 기존 투척 규칙으로 같은 공과 반려동물을 확인한다. 두 경로 모두 기기 서비스나 주민 요청 승인을 호출하지 않는다. MCP에는 승인 도구가 없다.


### 격리 디버깅

[복제본](../custom_components/homelife/diagnostic_clone.py)은 진단 JSON에서 방 ID, 주민별 욕구·성격·놀이와 요리 습관·현재 방의 창문 여부, 진행 사건을 가져온다. 전체 행동용 입력에는 방 크기, 가구와 개구부 배치, 회전, 밥그릇 잔량, 주민 종류·배정 방·성향·선호·습관도 포함한다. 기기 연결은 복사하지 않는다. 관리자 계정당 1개, 월드당 최대 8개다. 생성 후 5분 동안 사용할 수 있고 호출로 연장되지 않는다. 만료된 데이터는 다음 복제본 접근이나 정상 틱에 정리한다. 진단 해제·월드 초기화·언로드 시 모두 폐기한다.

모든 복제본 응답에 `data.clone_id`와 `data.expires_at`을 포함한다. `revision`과 `observed_at`은 생성에 사용한 정상 틱을 가리킨다. 이후 틱과 편집은 복제본에 반영되지 않는다. 변경 후 `inspect_clone`으로 확인한다. 기존 월드 조회 도구는 계속 실제 집의 진단 사본을 읽는다.

사건은 배경(무지개)과 전경(택배) 각 한 자리만 허용한다. 발생 확률·시간대·재발 제한을 건너뛰고 원본 관찰 시각부터 규칙의 최소 지속 시간으로 도착 단계를 만든다. 사건의 `expires_at`은 이 고정 시각 기준이다. 시간 진행, 주민 재평가, 실제 저장·방송·서비스 호출은 없다.

### 하루 시뮬레이션

[simulate](../custom_components/homelife/diagnostic_simulation.py)의 기본 모드(`mode="basic"`)는 한 주민의 복제본 욕구에서 매번 새로 시작한다. 관찰일 UTC `start_hour`(정수 0~23, 기본 0)부터 15분씩 `steps`(정수 1~96, 기본 96)회 진행한다. 시작 시점마다 기본 일과를 선택하고 해당 행동의 욕구 변화와 습관을 반영한다. `seed`(정수 0~2147483647)는 습관과 날씨 관찰 순번에 더한다. 0이면 원래 순번을 쓴다.

고정 날씨 센서 `weather`는 `sunny`, `cloudy`, `rainy`, `pouring`, `snowy`, `snowy-rainy` 중 하나다. 뒤 네 조건에서는 창문이나 파티오 문이 있는 방에서 휴식 중 창밖을 볼 수 있다. 방 이동, 사건, 가구 경합, 기기 반응과 쾌적도 변화는 모델링하지 않는다. 실제 월드와 복제본은 진행되지 않는다.

같은 복제본과 시드로 날씨만 바꿔 `activity_counts`를 비교한다. 횟수 합은 `steps`와 같다. `start`, `end`, `step_seconds`, `final_needs`와 함께 주민 ID·시드·날씨를 반환한다.

[전체 모드](../custom_components/homelife/diagnostic_planner.py)는 `mode="full"`로 선택한다. 같은 UTC 시작 시각과 15분 단위 실행 길이를 사용하며, HA 현지 시각과 55초 이동·일과·정시 및 30분 경계에 맞춰 모든 주민의 욕구와 계획을 함께 계산한다. 시드는 습관·날씨·일반 여가 선택에 적용하며 0이면 원래 순서를 따른다. 방마다 같은 `temperature`(정수 −30~50°C, 기본 22°C), 습도 50%, 조명 켜짐으로 가정한다. 가구 경합과 기후 대처를 포함한다. 매번 새 계획으로 시작하며 기존 행동 이력, 진행 중 프로젝트, 온보딩, 실제 기기, 사건과 브라우저 이동은 재현하지 않는다. 복제본의 사건 추가는 결과에 영향을 주지 않는다.

전체 모드는 지정 주민의 행동·방·가구·개구부·좌석 조합이 시작된 횟수(`activity_counts`), 행동별 총 초(`activity_seconds`), 같은 목표의 최장 연속 초(`longest_target_seconds`), 15초 미만 전환(`early_changes`), 바뀐 뒤 10초 이내 직전 목표 복귀(`rapid_returns`), 계획 평가 횟수(`ticks`)와 참여 주민 수(`residents`)를 반환한다. 총 초의 합은 `steps × 900`이다. 예를 들어 같은 복제본과 주민으로 `seed=0`, `weather="sunny"`, `mode="full"`을 고정하고 `temperature`를 18과 22로 바꿔 비교한다.

월드당 동시 1회, 실행당 기본 모드 1초, 전체 모드 5초가 한도다. 실행 중 취소 또는 한도 초과 시 요청에 사용한 복제본을 폐기한다. 실행 중 교체·만료된 복제본의 결과는 반환하지 않는다.

### 점유와 무결성

[점유 진단](../custom_components/homelife/diagnostic_occupancy.py)은 정상 틱에서 확정된 목표와 예약을 읽는다. 브라우저의 이동 성공 여부와 실제 도착 시각은 검사하지 않는다.

- `get_occupancy`는 빈 자리도 포함해 가구별로 0부터 시작하는 `seat_index`마다 한 행을 반환한다. `room_id`는 가구 배치 기준이다. 소파 전체를 쓰면 양쪽에 같은 주민이 표시된다.
- `occupants`에는 주민 ID와 활동, 출처(`plan`, `ball_play`, `pet_play`)가 담긴다. 공놀이와 교감은 단계와 상대 ID도 제공한다. 서로를 가리키는 추격·투척, 물어오기·대기, 교감 한 쌍은 한 자리를 공유할 수 있다.
- `reservations`에는 WE-05(`sofa_event`)와 직접 놀이(`direct_throw`)가 예약한 공의 반려동물 ID와 만료 시각이 담긴다. WE-05는 사건 ID와 소파 ID, 역할도 제공한다. 관찰 시각이 시작 이상, 종료 미만인 예약만 표시한다. 재발 제한은 예약이 아니다.
- `validate_world`는 없는 참조(`invalid_reference`), 범위를 벗어난 좌석(`invalid_seat`), 같은 자리의 점유·예약 충돌(`duplicate_occupancy`), 만료 후 남은 예약(`expired_reservation`)을 관련 ID와 함께 보고한다. 문제가 없으면 `items`가 비어 있다. 원본은 수정하지 않는다.

### 행동 설명 예시

`explain_behavior`는 정상 틱마다 주민별로 한 번 기록한다. `decision_id`를 생략하면 최신 결정이 나온다. 과거 결정을 조회할 때 응답의 `revision`과 `observed_at`은 조회한 사본 기준이며 `decided_at`은 결정 당시 시각이다. 진단 해제·초기화·언로드 시 이력을 지운다.

- `evaluation_order`는 해당 틱의 주민 평가 순서(1부터)다. `checks`는 실제로 거친 선택, 자원 제약, 짝짓기와 사건 배정에 따른 변경을 순서대로 담는다. 예를 들어 `urgent_sleep`은 수면 우선, `seats_full`은 빈 좌석 없음, `continue_fetch`는 이전 추격에 이은 물어오기다. `keep_ball_step`은 같은 슬롯에서 기존 단계를 유지한 경우다.
- `get_resident`와 `plan`의 `idle_step`은 가구 없이 쉬며 하는 일이다. `stretch`(스트레칭), `stroll`(방 안 걷기), `muse`(생각에 잠기기), `floor_sit`(바닥에 앉기), `look_around`(둘러보기) 중 하나이며 `activity`는 `rest` 그대로다. 평범한 휴식이거나 행사·놀이가 자리를 대신했거나 외출 중이면 null이다.
- `selected`와 `plan`은 최종 계획의 활동과 대상·짝·사건을 보여 준다. LIFE-07 투척 중인 반려동물의 `display_override`에는 임시 놀이 표시 후보를 담는다. 화면용 재검증을 실행하지 않으므로 `applied`는 `not_observed`다. 다른 경우에는 null이다.
- 아래는 WE-05 예약으로 공이 제외된 결정에서 일부 필드만 발췌한 예다.

```json
{
  "schema_version": 1,
  "revision": "run7-42",
  "observed_at": "2026-12-18T09:00:01Z",
  "data": {
    "resident_id": "dog1",
    "decision_id": "run7-d19",
    "decided_at": "2026-12-18T09:00:00Z",
    "selected": "play",
    "checks": [{"target_id": "ball1", "reason": "reserved_by_sofa_event", "event_id": "e4"}]
  },
  "warnings": []
}
```

실제 평가가 우선순위 분기라면 순서와 조건을 기록한다. 계산하지 않은 점수나 미평가 후보를 만들어 내지 않는다. 추적은 주민별 최근 8회, 결정별 최대 16개 조건으로 제한하고 잘린 경우 표시한다. 이전 기록이 없으면 `trace_unavailable`을 반환한다. 서버가 모르는 브라우저의 최종 이동 경로와 화면상 충돌은 `not_observed`로 구별한다.

### 실패와 재시도

| 코드 | 호출자가 할 일 |
|---|---|
| `access_denied` | 사용자 권한과 진단 허용 설정을 확인한다. 다른 경로로 우회하지 않는다. |
| `not_ready` | 첫 정상 갱신을 기다린다. 진단 호출로 갱신을 유도하지 않는다. |
| `invalid_arguments` / `not_found` | 스키마와 현재 ID를 확인한다. 유사한 이름을 자동 선택하지 않는다. |
| `revision_changed` | 커서를 버리고 첫 조회부터 다시 시작한다. |
| `rate_limited` | 5초 이내 재요청을 중지한다. |
| `interaction_cooldown` / `ball_unavailable` | 인사 대기 시간이나 공·반려동물·착지 지점 상태를 확인한다. |
| `clone_unavailable` | 만료·교체·타인 소유 여부를 구분하지 않는다. 본인 복제본을 새로 만든다. |
| `clone_limit` | 기존 복제본이 만료될 때까지 기다린다. |
| `simulation_limit` | 96스텝·1초·동시 실행 한도를 확인하고 실행이 끝나면 새 복제본을 만든다. |
| `event_conflict` | 같은 자리에 진행 중인 사건이 있다. `inspect_clone`으로 확인한다. |
| `trace_unavailable` | 근거가 남지 않았음을 알린다. 같은 요청을 반복하지 않는다. |

## 5. 권한과 후속 확장

호출자의 HA 계정이 현재 활성 관리자인지 목록 생성과 도구 실행에서 모두 확인한다. 사용자 문맥이 없거나 권한이 사라지면 거부한다. 도구 주석은 권한 검사를 대신하지 않는다. 표시명·일지 등 사용자 입력은 신뢰하지 않는 데이터로 취급하며, 지시문으로 실행하지 않는다. 토큰, 사용자 ID, 위치 정보, 원시 로그, 전체 저장본, 서비스 호출 인자는 내보내지 않는다.

| 단계 | 선행 조건과 허용 범위 | 중단 기준 |
|---|---|---|
| MCP-05 격리 디버깅 | MCP-04 이후 테스트 전용 복제본에만 `set_needs`, `trigger_event` 적용. 복제본 ID와 만료 시각 확인 | 실세계 참조나 저장·서비스 경로가 남으면 등록 금지 |
| MCP-06 시뮬레이션 | MCP-05 복제본에서 `simulate`로 고정 시각·시드·센서 입력을 사용해 행동 분포 비교 | 실행 시간·스텝·동시 실행 한도를 정하고 초과·취소 시 복제본 폐기 |
| MCP-07 생활 연동 | MCP-04 이후 사용자용 요약과 선택적 인사·공놀이. 실시간 변경은 별도 설정을 켠 관리자만 사용 | 미리보기 후 대상·revision 재검사, 명시적 승인과 중복 방지, 호출 제한이 갖춰질 때까지 조회만 제공 |

실제 기기 토글, 주민 요청 승인, 임의 서비스·템플릿 실행, 월드 초기화는 전 단계에서 제외한다. 가상 행동이 간접적으로 기기 자동화를 실행할 가능성도 검토한다. 안전성을 입증하지 못한 동작은 노출하지 않는다.
