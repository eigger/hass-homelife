# HomeLife LLM API와 MCP 구현 에이전트 지침서

2026-12-18 · MCP-01~07 완료 · [설계와 도구 계약](MCP-DESIGN.md) · [저장소 지침](../AGENTS.md)

## 1. 복사해서 전달할 요청

> docs/MCP-DESIGN.md와 docs/MCP-AGENT.md를 읽고 MCP-07 이후 남은 연결 검증을 진행해 주세요. 공용 다중 API와 읽기 전용 필터의 지원 여부를 HA 버전별로 구분해 주세요.

묶음 구현을 요청받으면 지정한 단계까지 아래 순서로 진행한다. 설계 문서가 있다는 이유로 구현 완료로 표시하지 않는다. [전체 개발 순서](GAME-DESIGN.md#전체-개발-순서)의 우선순위 변경은 별도 결정이다.

## 2. 착수 전 확인

1. 현재 브랜치와 작업 트리, 기본 브랜치와 열린 PR을 확인한다. 저장소 지침에 따라 단독 구현을 기본으로 한다.
2. [BLE ESL 등록과 도구 코드](https://github.com/eigger/hass-ble-esl/blob/31ac1a1d2d0f2515afbc066b5c5ecd96214f9a91/custom_components/ble_esl/llm_api.py)에서 `async_setup_llm_api`, `async_get_api_instance`, `_require_admin`, `_tool_result`, `ListTagsTool`을 확인한다. [테스트](https://github.com/eigger/hass-ble-esl/blob/31ac1a1d2d0f2515afbc066b5c5ecd96214f9a91/tests/components/ble_esl/test_llm_api.py)의 권한·직렬화·반환 형식 검증을 참고한다. 외부 통합을 런타임 의존성으로 추가하지 않는다.
3. [최소 버전](../requirements_test_min.txt)과 [현재 테스트 환경](../requirements_test.txt)의 `homeassistant.helpers.llm`과 공식 MCP 통합을 비교한다. 최소 지원 버전은 작성 시점 2026.9.3이다. 특정 개발 환경에만 있는 타입을 모듈 로딩 시 강제로 참조하지 않는다.
4. [통합 수명 주기](../custom_components/homelife/__init__.py), [구독과 해제](../custom_components/homelife/websocket.py), [일과 진행](../custom_components/homelife/room_residents.py), [저장과 초기화](../custom_components/homelife/room_storage.py)를 먼저 추적한다. 도구가 패널을 열거나 방문을 기록하는 경로를 재사용하지 않는다.

## 3. MCP-01 · 등록과 최소 진단

- `custom_components/homelife/llm_api.py`에 API 등록, `llm.API` 구현, 공통 권한 검사, 결과 변환, `GetDiagnosticsTool`을 둔다. `async_setup`에서 한 번 등록하고 `async_setup_entry`마다 중복 등록하지 않는다. MCP 통합 미설치 상태에서도 기존 패널과 카드가 로드돼야 한다.
- 진단 허용은 기본 꺼짐인 설정 항목 옵션으로 정의한다. [설정 흐름](../custom_components/homelife/config_flow.py)과 번역을 함께 갱신한다. 게임 저장본에 권한을 넣지 않는다. 옵션을 끄면 이미 발급된 API 인스턴스의 호출도 막고 수집 데이터를 지운다.
- `llm_context.context.user_id`가 있을 때만 `hass.auth.async_get_user`를 호출하고 `is_active`와 `is_admin`을 확인한다. BLE ESL보다 목록 노출을 좁혀 비관리자에게는 도구를 주지 않는다. 실행 시 권한 조회를 마친 뒤 현재 옵션과 `hass.data[DOMAIN]["room"]`을 다시 읽는다. 도구 객체에 런타임이나 권한을 캐시하지 않는다.
- 각 `llm.Tool`에 `name`, `integration = DOMAIN`, 독립적인 설명, 직렬화 가능한 `parameters`를 선언한다. `async_call`에서도 스키마로 `tool_args`를 검증한다. 알 수 없는 키, 과도한 길이, 잘못된 타입을 거절한다. HA의 스키마 변환기를 거친 결과까지 검사한다. 선택자를 쓰면 `llm.selector_serializer` 호환성을 확인한다.
- 지원 시 조회 도구에 `ToolAnnotations(read_only=True, destructive=False, idempotent=True, open_world=False)`를 설정한다. 결과는 `llm.ToolResult(data=...)`를 지원할 때 감싸고 구버전에서는 JSON 객체를 반환한다. 이 차이를 공통 함수 한 곳에서만 처리한다. 실패는 민감한 값이 없는 `HomeAssistantError`로 전달한다.
- `get_diagnostics`는 첫 사본 전에도 `ready=false`, `revision=null`, `observed_at=null`을 반환할 수 있다. 준비 상태를 만들기 위해 틱을 실행하지 않는다. 비인가 호출에는 집의 존재나 준비 여부를 알려 주지 않는다.

**완료 조건** — 등록 1회, 비활성·비관리자 목록 비노출, 사용자 문맥 누락·비활성 계정·권한 회수·언로드 후 호출 거부, 재로드 후 새 런타임 사용, 실제 도구 스키마 직렬화와 두 반환 형식을 검증한다. 구현된 연결 방법과 버전별 주의사항만 한국어·영어 README에 추가한다.

**MCP-01 검증 기록 (2026-12-18)** — HA 2026.9.3과 2026.10.4에서 [도구 테스트](../tests/components/homelife/test_llm_api.py)로 등록 유지, 옵션 전환, 권한 회수, 언로드·재로드, 스키마 변환, 버전별 반환 형식과 무부작용을 확인했다. 별도 임시 환경에서 공식 MCP 서버와 HA 테스트 클라이언트로 전용 URL 및 HomeLife만 선택한 공용 URL의 `tools/list`와 `tools/call`을 검증했다. 운영 계정 로그인, 공용 다중 API와 읽기 전용 필터는 미검증이다.

## 4. MCP-02 · 월드 조회

[설계의 도구 표](MCP-DESIGN.md#4-도구-계약)에서 MCP-02 행을 구현한다. 조회용 자료 생성은 `llm_api.py`와 분리한다.

1. [정상 틱](../custom_components/homelife/room.py)의 확정 계획과 현재 방·가구·사건에서 필요한 필드만 복사한다. 구독자 0명일 때도 정상 틱만으로 갱신되는지 확인한다. 복사본에 원본 리스트, 주민 객체, HA 상태 객체를 남기지 않는다.
2. 같은 사본에서 주민 ID를 찾고 세부 정보를 읽는다. 이름 중복, 존재하지 않는 ID, 낡은 revision, 다른 집의 커서, 마지막 페이지, 일지 보존 범위보다 긴 요청을 검사한다. 응답에서 내부 키와 원시 엔티티 ID가 빠졌는지 확인한다.
3. 진단을 끈 집과 켠 집에 같은 시각·입력을 준다. 한쪽에서만 도구 목록 조회와 모든 읽기를 반복한다. 다음 정상 틱의 행동과 사건도 같아야 한다.

**무부작용 검사** — 고정 시각에서 조회 전후 `_storage_data()`의 독립 복사본과 방문·관찰 시각, 구독자 수, 점유 기록, `_throw`, 사건 타이머, 저장 예약을 비교한다. 조회 중 `snapshot`, `_advance_world`, `async_mark_seen`, 예보 요청, 방송, HA 서비스 호출이 발생하면 실패시킨다. 비교를 위해서도 `snapshot()`을 호출하지 않는다.

**MCP-02 검증 기록 (2026-12-18)** — [도구 테스트](../tests/components/homelife/test_llm_api.py)로 구독자 없는 수집, 사본 격리·폐기, 이름 중복, 필터와 페이지, 기록 범위, 엔티티 비노출과 반복 조회 후 다음 틱의 동등성을 확인했다. HA 2026.9.3과 2026.10.4의 공식 MCP 서버와 로컬 HA 테스트 클라이언트로 전용 URL 및 HomeLife만 선택한 공용 URL의 도구 7개 목록·호출을 확인했다. 운영 계정 로그인, 공용 다중 API와 읽기 전용 필터는 미검증이다.

## 5. MCP-03 · 결정 근거

[주민 평가](../custom_components/homelife/room_snapshot.py)의 `_evaluate_all`, `_Seats`, `_ball_offer`와 최종 짝짓기·사건 배정을 따라간다. 정상 계획 확정 경로에서 이미 계산한 분기 결과만 선택적으로 수집한다. 조회용 재평가, 후보 재정렬, 추가 난수 사용을 금지한다.

- 첫 사례로 긴급 욕구 우선, 가구 선점, WE-05에 의한 공 제외, 기존 물어오기 유지, LIFE-07 임시 표시를 구분한다. 임시 화면 표시와 계획상 행동을 별도 필드로 표현한다.
- 선택 후 다른 단계가 행동을 바꾸면 최종 결과와 변경 근거를 기록한다. 미평가·미수집·버퍼 만료를 거절로 집계하지 않는다. 재조회로 중복 기록이 쌓이지 않아야 한다.
- [주민](../tests/components/homelife/test_residents.py), [좌석](../tests/components/homelife/test_seats.py), [공놀이](../tests/components/homelife/test_pet_ball.py) 테스트의 고정 입력을 사용한다. 추적을 켜고 끈 두 실행에서 행동·욕구·관계·사건·저장 결과를 대조한다.

**MCP-03 검증 기록 (2026-12-18)** — [도구 테스트](../tests/components/homelife/test_llm_api.py)와 [공놀이 테스트](../tests/components/homelife/test_pet_ball.py)에서 긴급 욕구, 좌석 선점, WE-05 제외·미평가와 역할 배정, 물어오기 유지, LIFE-07 표시 후보, 기록 한도와 폐기를 검증했다. 추적 전후 계획·저장·사건과 반복 조회 후 다음 틱을 대조했다. HA 2026.9.3과 2026.10.4의 공식 MCP 서버 및 로컬 HA 테스트 클라이언트로 전용 URL과 HomeLife만 선택한 공용 URL에서 도구 8개 목록과 `explain_behavior` 호출을 확인했다. 운영 로그인, 공용 다중 API와 읽기 전용 필터는 미검증이다.

## 6. MCP-04 · 점유와 무결성

좌석 인덱스와 공유 규칙, [WE-05](../custom_components/homelife/sofa_ball.py), [직접 놀이](../custom_components/homelife/direct_play.py), [사건 수명](../custom_components/homelife/world_events.py)을 대조한다. 가구 ID가 같아도 허용된 동석이나 물어오기 한 쌍은 충돌로 세지 않는다. 브라우저만 아는 이동 실패는 서버 검사 범위에서 제외한다.

**완료 조건** — 정상 동석과 실제 이중 점유, 삭제된 목표, 만료 직전·직후 예약을 구별한다. 손상 사례는 테스트 사본에만 주입한다. `validate_world`는 문제 코드와 관련 ID를 보고하고 원본을 고치지 않는다. 첫 검증 장면을 도구 호출만으로 재현하고 추적이 없을 때의 응답도 확인한다.

**MCP-04 검증 기록 (2026-12-18)** — [도구 테스트](../tests/components/homelife/test_llm_api.py)에서 동석과 충돌, 삭제된 목표, 물어오기 한 쌍, 직접 놀이의 만료 경계, WE-05의 점유·결정·사건 대조와 추적 부재를 확인했다. HA 2026.9.3과 2026.10.4의 공식 MCP 서버와 로컬 HA 테스트 클라이언트로 전용 URL 및 HomeLife만 선택한 공용 URL에서 도구 10개 목록과 두 새 도구 호출, 진단 해제와 재로드를 확인했다. 운영 로그인, 공용 다중 API와 읽기 전용 필터는 미검증이다.

## 7. MCP-05 · 격리 디버깅

[복제본](../custom_components/homelife/diagnostic_clone.py)은 진단 JSON에서 방 ID, 욕구, 일과 입력과 진행 사건만 복사한다. [도구 계약](MCP-DESIGN.md#격리-디버깅)에 따라 `create_clone`, `inspect_clone`, `set_needs`, `trigger_event`를 제공한다. 실제 RoomRuntime이나 HA 객체를 복제본에 넣지 않는다.

**MCP-05 검증 기록 (2026-12-18)** — [도구 테스트](../tests/components/homelife/test_llm_api.py)에서 소유자, 만료 경계, 교체·폐기, 자원 한도, 사건 충돌, 저장·서비스·방송 차단과 다음 정상 틱의 동등성을 확인했다. HA 2026.9.3과 2026.10.4의 공식 MCP 서버와 로컬 HA 테스트 클라이언트로 전용 URL과 HomeLife만 선택한 공용 URL에서 도구 14개 목록과 새 도구 4개 호출, 진단 해제와 재로드를 확인했다. 운영 로그인, 공용 다중 API와 읽기 전용 필터는 미검증이다.

## 8. MCP-06 · 시뮬레이션

[하루 시뮬레이션](MCP-DESIGN.md#하루-시뮬레이션)은 고정 시드, UTC 가상 시계, 고정 날씨로 주민 한 명의 기본 일과를 비교한다. [도구 테스트](../tests/components/homelife/test_llm_api.py)에서 반복 재현, 시드와 날씨 차이, 욕구 편집, 실행 한도와 취소·교체·만료, 다음 정상 틱의 동등성을 확인했다. HA 2026.9.3과 2026.10.4 공식 MCP 서버와 로컬 HA 테스트 클라이언트로 전용 URL과 HomeLife 단독 공용 URL에서 도구 15개 목록, 복제본 생성과 하루 실행, 진단 해제와 재로드를 확인했다. 운영 로그인, 공용 다중 API와 읽기 전용 필터는 미검증이다.

## 9. MCP-07 · 생활 연동

[생활 연동](MCP-DESIGN.md#생활-연동)은 최근 24시간 요약과 선택적 미리보기를 분리한다. [승인 처리](../custom_components/homelife/diagnostic_interaction.py)는 HA 구성 화면에서만 호출한다. HA 2026.9.3과 2026.10.4의 [도구 및 옵션 흐름 테스트](../tests/components/homelife/test_llm_api.py)에서 기록 경계, 권한 회수, 만료·교체·재사용 거부, 기기 호출 차단과 인사·공놀이를 확인했다. 독립 리뷰 후 거부된 투척이 일과를 진행하지 않도록 수정했다.

두 버전의 공식 MCP 서버와 로컬 HA 테스트 클라이언트에서 전용 URL과 HomeLife 단독 공용 URL의 도구 16개 및 추가 허용 시 18개 목록, 요약과 인사 미리보기, 구성 흐름 승인, 진단 해제와 재로드를 확인했다. 운영 로그인, 실제 HA 구성 화면 조작, 공용 다중 API 및 읽기 전용 필터는 미검증이다. 지정된 MCP 단계는 모두 완료했다. 다음 기본 작업은 [전체 개발 순서](GAME-DESIGN.md#전체-개발-순서)의 주민 성장 P4다.

## 10. 검증 인계

- 새 테스트는 `tests/components/homelife/test_llm_api.py`부터 시작한다. 관련 pytest 후 공통 로직 변경 시 전체 pytest와 Ruff를 실행한다. 최소·현재 HA 환경을 모두 검증한다. 프런트 변경 시 `npm test`와 `npm run test:browser`도 실행한다.
- 실제 HA에서는 전용 URL의 목록과 호출, 공용 URL의 노출·읽기 전용 설정, 권한 회수와 재로드를 확인한다. 도구 단위 테스트와 실제 MCP 연결 결과를 구분한다. 테스트에 운영 토큰이나 실제 집 데이터를 남기지 않는다.
- 핵심 동작이나 저장 형식이 바뀌면 머지 전 독립 리뷰를 받는다. 이 문서와 설계에 완료 ID, 검증 결과, 미확인 조건과 다음 작업을 남긴다. 전체 개발 순서에 편입된 작업은 해당 표도 함께 갱신한다.
