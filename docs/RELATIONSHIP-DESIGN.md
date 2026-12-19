# HomeLife 관계 시스템 설계 — 현황 분석과 로드맵

> **Same environment. Different lives. Shared decisions.**
>
> **구현 상태:** 로드맵 P0–P13 완료. P0–P7(PR #58–#68), P8(리뷰 후속 정리·문서 동기화) #69, P9(습도·조도 불편) #70, P10(오늘의 이야기) #71, P11(온도 밖의 선호 성장) #72, P8–P11 최종 리뷰 정리 PR #73, P12(대처 음료는 요리가 아니다) #74, P13(깨어 있을 때의 성장 표본과 커튼·음악 정의 통일) #75. 본문 중 §1·§3·§14.1은 구현 전 분석(기록)이며, 나머지 절은 구현된 코드를 기준으로 갱신했다.
>
> 기준: 최초 분석 `86f7394`, 재검토 `main` `2610a2a`(PR #55·#56·#57 머지 후) — 이후 P0–P7이 구현되어 현재 코드는 이 기준과 다르다.
>
> **재검토 메모 (2610a2a):** #57로 주민 종류가 15종(`RESIDENT_KINDS`)으로 늘고 `PET_KINDS`(cat·dog·dog_shiba·dog_husky·fox)가 생겼으며, `scene/characters.js`가 GLB 캐릭터 모델 기반으로 재작성됐다(`mori`는 여전히 절차적 모델·전용 그룹). #56은 대시보드 카드 리소스를 자동 등록한다 — D7의 “패널·대시보드 카드에서만 노출”과 일치. 설계 변경 사항: ① 종별 기본 선호(§5.1)는 `kind` 문자열이 아니라 `PET_KINDS`/사람/로봇 범주로 유도, ② P0.5의 장면 작업은 새 `characters.js` 구조를 기준으로 한다, ③ 펫 반응(`pet_cat/pet_dog/pet_fox`)은 관계 모델(P5)의 상호작용 입력으로 그대로 사용. 그 외 결정 D1–D11과 로드맵은 유효.
> 표기: **[확인]** 코드에서 직접 확인한 사실 · **[추론]** 코드에 근거한 추론 · **[미확인]** 이번 조사에서 확인하지 못한 항목

## 0. 확정된 결정 사항 (2026-12-15)

| # | 주제 | 결정 | 설계 영향 |
| --- | --- | --- | --- |
| D1 | 모리 모델 | **추가 주민 모델(`ResidentMember`)로 통합** | `Resident`/`Room.advance` 생활 로직 제거(구현됨, `simulation.py` 자체도 P8에서 제거), 모리는 `id="mori"`인 일반 주민 |
| D2 | 조명 튜토리얼 | **첫 실행 온보딩으로 유지** | `Tutorial` 상태 머신은 온보딩 모듈로 분리. 책 흔적(`Trace`)은 “소등 반응” 일반 규칙의 한 결과로 재정의 |
| D3 | 데이터 호환 | **(역사적 결정: P7까지) 저장 데이터 전체 리셋 허용, 마이그레이션 없음** | 새 저장 키/버전으로 시작, 구 파일은 읽지 않으며 **백업도 만들지 않는다**(개발 단계·단일 사용자). 마이그레이션·백업 코드와 테스트 불필요. **P7에서 형식이 동결되어(`homelife.world` v1) 이후에는 기본값 채우기 마이그레이션만 쓴다** |
| D4 | 요청 설정 위치 | **HomeLife 패널 안** | 편집 모드에서 오브제별 “주민이 요청할 수 있음” 토글 + 집 설정(조용한 시간·일일 한도·재실 엔티티) |
| D5 | 재실 판단 | **선택 사용** | 기본: 조용한 시간 + 패널 시청 여부. 사용자가 `person.*`를 고르면 `not_home`일 때 요청 생성 안 함 |
| D6 | 다중 사용자 | **하나의 ‘집 사람’** | 관계는 주민당 1개. `response.by`에 `user_id`는 기록만 해 두어 향후 분리 가능하게 |
| D7 | 알림 채널 | **패널 안에서만** | HA 알림·notify 연동 없음. 요청은 패널/대시보드 카드에서만 노출 |
| D8 | 잠금장치 탭 토글 | **현재대로 유지** | 라이브 화면 직접 조작은 변경 없음. 단, **주민 요청 대상에서는 `lock` 영구 제외**(별개 경로) |
| D9 | 벽지 해금 보상 | (기본값) 현재 도전 과제 유지, 출석·반복형으로 확장하지 않음 | 추억과의 연결은 P6에서 재검토 |
| D10 | 리셋 허용 기간 | **(역사적: P7 완료까지)** 형식이 바뀌면 리셋 허용 → **P7에서 동결 완료** | 각 단계는 필요하면 저장 형식을 바꾸고 읽을 수 없으면 백업 없이 새로 시작(새 필드는 기본값으로 채움). P7 완료 시점에 형식을 동결하고 이후엔 기본값 채우기 마이그레이션 |
| D11 | 온보딩 중 모리 | **온보딩 중 모리 생활 고정** | 조명을 연결해 온보딩이 진행 중(`GAME_ON`·`EXTERNAL_OFF`)일 때만 모리를 침실 책상 독서 상태로 고정하고 욕구 감소를 멈춘다. 연결 전(`CONNECT`)과 완료 후(`DONE`)에는 일반 생활. 소등 반응(흔적)은 온보딩의 마지막 단계에서 한 번 발생 |

---

## 1. 기존 HomeLife 구현 현황

> **[기록]** 이 절은 P0 착수 전(`86f7394`/`2610a2a`)의 분석이다. `simulation.py`의 `Resident`·`Tutorial`, `player_bond` 등은 이후 단계에서 제거·대체되었으므로 현재 코드와 다를 수 있다.

### 1.1 전체 구조 [확인]

| 영역 | 파일 | 요약 |
| --- | --- | --- |
| 런타임 | `room.py` `RoomRuntime` | 6개 Mixin(Storage·Lighting·Editing·Residents·Snapshot·Environment)을 합친 단일 런타임. `async_track_point_in_utc_time` 타이머로 다음 결정 시점에 깨어남. 브라우저 구독자가 없어도 진행. |
| 모리 | `simulation.py` | `Room`/`Resident`. 피로도(fatigue) 1개 변수, `DESK/CHAIR/REST/SLEEP` 4개 활동, 조명 튜토리얼(`Tutorial`) 상태 머신, 소등 시 `Trace`(책 흔적) 생성. |
| 추가 주민 | `routine.py`, `room_snapshot.py::_evaluate_residents` | `energy/hunger/fun` 3개 욕구, 성격 `calm/playful/social`, 습관 카운터, 주민 간 `affinity`(함께 보낸 초). 15분(`STEP`) 단위 결정, 최대 7일 오프라인 보정. |
| 환경 인식 | `room_environment.py`, `room_snapshot.py` | 구역/오브제 연결 센서 인덱싱, 방 온도(`_room_temperatures`), 날씨 상태, 조명 점등 방(`_lit_rooms`), 연결 기기 상태(TV·미디어·팬·냉난방·청소기·창문) 반응, 내일 비 예보(`weather.get_forecasts`, 10분 캐시). |
| 기기 제어 | `room_lighting.py`, `websocket.py` | 모든 실제 제어는 WebSocket 명령(`light`, `toggle_object`, `set_fixture` 계열)에서만 발생, `@require_admin` + 사용자 `Context`로 서비스 호출. 주민 로직에는 서비스 호출 경로가 없음. |
| 상호작용 | `room_residents.py::async_interact_resident` | `greet/play/pet`, 60초 쿨다운, `player_bond` +1(최대 100), 15초 반응 표시, `play/pet` 시 `fun` 증가. |
| 기록 | `room_residents.py` | `journal`(최대 100), `memories`(최대 100). 기억은 `habit:<activity>`(습관 4회 이상), `friend:<id>`(공유 1시간 이상) 마일스톤과 계절 변화 일지. 보상으로 벽지 `unlocks`(blush/lavender/gold). |
| 저장 | `room_storage.py` | HA `Store` v3, 마이그레이션·백업·부분 복원. 사진 앨범은 브라우저 `localStorage`(`memory-album.js`, 최대 8장). |
| 표현 | `frontend/` | Three.js 디오라마, `resident-thought.js`(스냅샷에서 즉석 도출하는 비영속 생각 풍선), `view/home-conditions.js`(집 상태 묻기, 비 예보·열린 창문 안내). |
| 테스트 | `tests/components/homelife/*` (약 90개), `tests/frontend/*.mjs` | 루틴·저장·편집·주민·환경 단위 테스트, 프런트 모듈 테스트, 브라우저 테스트. |

### 1.2 세계관 관점의 핵심 관찰

1. **자율 생활의 골격은 이미 있다.** [확인] 백엔드 타이머 기반 시뮬레이션, 오프라인 보정, 욕구·성격·습관·가구 선택이 존재한다. “화면을 열면 이미 살아 있는 세계”라는 전제는 기술적으로 충족된다.
2. **환경 공유는 “반응”까지는 있지만 “경험”은 아니다.** [확인] 추위(`<19°C`)·더위(`>27°C`)·비·소등·TV·음악·창문에 반응해 활동이 바뀐다. 그러나 임계값은 전 주민 공통 상수이고, 불편이 **얼마나 오래** 지속됐는지, 무엇을 **원했는지**는 상태로 남지 않는다.
3. **의사소통은 프런트엔드의 일회성 안내다.** [확인] 비 예보·열린 창문 안내는 브라우저별 `localStorage`로 중복을 막고, 생각 풍선은 매 스냅샷에서 다시 계산된다. 백엔드에 “요청” 개념도, 응답 이력도 없다.
4. **사용자 관계는 단일 수치다.** [확인] `player_bond`/`mori_player.bond`는 탭할 때마다 +1 되는 0–100 정수이고 행동 변화로 이어지지 않는다. 설계 원칙 §6·§11과 정면으로 충돌한다.
5. **기억은 마일스톤 로그다.** [확인] 습관 4회(15분 단위이므로 약 1시간이면 달성)·우정 1시간이 기준이라 거의 모든 주민이 초반에 같은 기억을 얻는다. 실제 환경 사건(첫눈, 열대야 등)과 연결된 기억은 없다.
6. **권한 경계는 건강하다.** [확인] 주민 결정 코드 경로(`simulation.py`, `routine.py`, `_evaluate_residents`)는 HA 서비스를 호출하지 않는다. 다만 라이브 화면에서 **잠금장치(`lock`)를 탭 한 번으로 토글**할 수 있다(`TOGGLEABLE_ENTITY_DOMAINS`) — 생명체 권한 문제는 아니지만 §9 안전 원칙상 검토가 필요하다.
7. **LLM 의존 없음.** [확인] 모든 결정·대사는 결정적 규칙 + 번역 문자열. 원칙 §10과 일치.

---

## 2. 핵심 세계관 및 설계 철학 정리

| 원칙 | HomeLife에서의 해석 | 설계 규칙 |
| --- | --- | --- |
| 환경 공유 | 같은 비, 같은 온도, 같은 밤을 겪는다 | 모든 환경 입력은 출처(`real` / `estimated` / `virtual`)와 신선도를 가진다 |
| 자율성 | 사용자를 기다리지 않는다 | 요청은 행동 후보 중 하나일 뿐, 자가 해결이 항상 먼저 평가된다 |
| 제한된 제어 | 가상 세계는 자유, 현실은 부탁 | 주민 코드 경로에서 HA 서비스 호출 금지(테스트로 강제) |
| 의사소통 | 요구보다 교감 | 메시지 중 행동 요청은 소수, 나머지는 공유·감사·회상 |
| 적응 | 거절돼도 산다 | 거절·무응답은 “그 방법의 기대값”만 낮추고 관계 점수를 깎지 않는다 |
| 기억과 성장 | 집마다 다른 존재가 된다 | 단기(기분) / 중기(선호 학습) / 장기(성격 드리프트, 추억)를 분리 |
| 안전 | 재미를 위해 생활을 희생하지 않는다 | 요청 가능 기기는 사용자 허용 목록(옵트인), 서버에서 재검증 |

**한 줄 정의:** 주민은 *같은 환경 데이터를 감각으로 받아* *자기 선호로 불편을 느끼고*, *스스로 먼저 적응한 뒤*, *필요할 때만 사용자에게 부탁하며*, *그 결과를 기억해 다음 삶을 바꾼다*.

---

## 3. 현재 구현과 목표 시스템의 차이 (Gap Analysis)

> **[기록]** 구현 전 시점의 Gap 분석이다. 여기서 🆕·🔧로 표시된 항목은 P0–P7에서 대부분 구현되었다(실제 구성은 §4.3·§11 참고).

분류: ✅ 이미 구현 · 🟡 부분 구현 · 🔧 기존 기능 확장 · 🆕 신규 · ⚠️ 기존 구조와 충돌 · ❓ 추가 검토

| 항목 | 분류 | 근거 | 조치 |
| --- | --- | --- | --- |
| 브라우저 종료 후 생활 지속 | ✅ | `RoomRuntime._tick`, `_schedule_and_publish` | 유지 |
| HA 재시작 후 복원 | ✅ | `room_storage.py` v3, 오프라인 7일 보정 | 신규 상태도 같은 경로로 |
| 시간·계절·일출몰 | 🟡 | `_season`, 프런트 `sun.sun` 사용. 백엔드 행동엔 `sun` 미사용 | 백엔드 인식층에 일조 상태 추가 |
| 날씨 | 🟡 | `_weather_condition` (비·눈 → 창가) | 인식층으로 이동, 계절 첫 사건 감지에 활용 |
| 실내 온도 | 🟡 | `_room_temperatures`, 고정 19/27°C | 주민별 선호 범위로 대체 🔧 |
| 습도·조도·커튼·재실 | 🆕 | 습도는 표시용 문자열만, `person.*`/조도/커튼(비-창문 cover) 미사용 | 인식층 신규 |
| 실제/추정/가상 데이터 구분 | 🟡 | 가상 조명(`entity_id=None, on`) vs 실제 조명 구분만 | 모든 신호에 `source` 태그 🔧 |
| 욕구 | 🟡 | 모리=fatigue, 주민=energy/hunger/fun | “쾌적(comfort)” 욕구를 누적형으로 추가 🔧 |
| 감정·기분 | 🆕 | 없음(생각 풍선은 즉석 도출) | 단기 mood(valence/arousal) 신규 |
| 성격 | 🟡 | 3종, id 해시로 고정 배정 | 성격 = 특성 벡터로 확장, 기존 3종은 프리셋 🔧 |
| 환경 선호 | 🆕 | 없음 | 주민별 선호 범위 + 학습 |
| 자가 적응 행동 | 🟡 | `cold_rest`, `hot_rest`, 침대·에어컨 쪽으로 이동 | “담요·따뜻한 음료·자리 이동” 가상 대처로 명명·확장 🔧 |
| 환경 변경 요청 | 🆕 | 없음 | 백엔드 `RequestsMixin` 신규 |
| 요청 응답 UI | 🆕 | 없음(안내는 닫기만 가능) | 라이브 화면 요청 카드 |
| 실제 변화 확인 후 확정 | 🟡 | 튜토리얼이 조명 상태 피드백·context로 확인(`_update_tutorial`) | 이 패턴을 요청 해결 검증으로 일반화 🔧 |
| 반복·과다 알림 제한 | 🟡 | 프런트 `localStorage` 기반 날짜별 1회 | 백엔드 예산·쿨다운으로 이전 ⚠️(브라우저별 상태 → 서버 상태) |
| 관계 모델 | ⚠️ | `player_bond` 단일 수치, 탭 반복으로 상승 | 다차원 모델로 대체(D3에 따라 기존 값은 버림) |
| 상호작용 기억 | 🆕 | 일지에 상호작용 기록 없음 | 의미 있는 상호작용만 에피소드화 |
| 추억(환경 사건) | 🆕 | 계절 일지만 | 에피소드 기억 + 선별·중복 제거 |
| 장기 성장 | 🟡 | 습관 카운터, 주민 간 affinity | 선호 드리프트, 습관 → 루틴 반영 🔧 |
| 보상·도전 과제 | ❓ | 벽지 해금 | 유지하되 출석·반복형으로 확장하지 않음 |
| 사진 | 🟡 | 브라우저 로컬 8장 | 추억과 연결은 메타데이터만(서버엔 사진 미저장) ❓ |
| 실제 기기 제어 보안 | 🟡 | `require_admin`, 사용자 context. 잠금장치 탭 토글 허용 | 요청 경로는 별도 허용 목록, 잠금장치 토글 확인 단계 검토 ⚠️ |
| 모리 vs 추가 주민 이원화 | ⚠️ | 서로 다른 모델·스케줄러 | D1: 모리를 `ResidentMember`로 통합, 튜토리얼은 온보딩 모듈로 분리 |
| 오프라인 보정 시 환경 | 🟡 | `advance_needs` 오프라인은 환경 없이 계산 | 의도된 단순화. 요청은 오프라인 중 생성하지 않음 |
| LLM | ✅(미사용) | — | 선택적 문장 다듬기만, 기본 off |

---

## 4. 권장 시스템 아키텍처

### 4.1 대안 비교

| 대안 | 설명 | 장점 | 단점 |
| --- | --- | --- | --- |
| A. 프런트 확장 | 요청·관계를 `home-conditions.js`처럼 브라우저에서 계산 | 빠름 | 브라우저 꺼지면 없음, 브라우저마다 다른 상태, 서버 권한 검증 불가 → **철학 위배** |
| B. 별도 엔진 모듈 | `agent/` 패키지로 인식·결정·기억을 새로 작성 | 깔끔한 분리 | 기존 `_evaluate_residents`와 중복, 대규모 리라이트 |
| **C. 기존 Mixin 패턴 확장 (권장)** | `RoomRuntime`에 `PerceptionMixin`, `RequestsMixin`, `RelationshipMixin`을 추가하고 순수 규칙은 `simulation.py`/`routine.py` 옆의 순수 모듈로 | 기존 타이머·저장·스냅샷·구독 재사용, 순수 함수 단위 테스트 용이 | `RoomRuntime`이 더 커짐 → 순수 모듈로 로직을 빼서 Mixin은 얇게 유지 |

### 4.2 권장 구조

```
                 Home Assistant 상태 (sensor, climate, weather, sun, person, light, cover, media)
                                   │  async_track_state_change_event (기존 _watch_light 확장)
                                   ▼
 ┌─────────────── PerceptionMixin (room_perception.py) ────────────────┐
 │ EnvironmentView: 방별 {temp, humidity, lux, lit, curtain, music,    │
 │   window_open} + 집 {weather, sun, season, occupancy}               │
 │ 각 값 = Reading(value, source=real|estimated|virtual, age, valid)   │
 └──────────────────────────────┬──────────────────────────────────────┘
                                ▼
 ┌──── 순수 규칙 (feelings.py / requests_rules.py / memory_rules.py) ──┐
 │ comfort(preference, reading) → discomfort, need                    │
 │ mood 갱신, 자가 대처 선택, 요청 적합도 점수, 추억 후보 판정           │
 └───────┬───────────────────┬──────────────────────┬─────────────────┘
         ▼                   ▼                      ▼
 _evaluate_residents   RequestsMixin           RelationshipMixin / Memory
 (기존, 활동 선택에     (room_requests.py)       (room_relationship.py)
  comfort/mood 반영)    상태 머신·예산·검증       관계 차원·에피소드 기억·선호 학습
         │                   │                      │
         └─────────┬─────────┴──────────┬───────────┘
                   ▼                    ▼
          snapshot()  →  SIGNAL_ROOM  →  프런트(요청 카드, 말풍선, 추억)
                   │
                   └─ WebSocket: respond_request(accept|defer|decline|accept_and_apply)
                          └─ SafetyPolicy.validate() → 기존 사용자 context 서비스 호출 경로
```

**원칙:** 순수 모듈은 `hass`를 모르고(테스트 용이), HA 서비스 호출은 오직 `websocket.py`에서 사용자 명령을 받은 경우에만 `SafetyPolicy`를 거쳐 실행한다.

### 4.3 책임 영역 매핑

| 책임 영역 | 기존 | 제안 |
| --- | --- | --- |
| Environment Perception | `room_environment.py`, `_room_temperatures`, `_weather_condition`, `_lit_rooms` | `room_perception.py`로 정규화·출처 태그 통합(기존 함수는 위임) |
| Internal State | `ResidentMember` 욕구, 모리 `Resident` | `comfort` 욕구, `mood`, `preferences` 필드 추가 |
| Decision System | `_evaluate_residents`, `choose_activity`, `Room.advance` | 고정 임계값을 선호 기반 불편도로 교체, 요청은 별도 후보 |
| Request Management | 없음 | `room_requests.py` + `requests_rules.py` |
| Communication | `strings.js`, `resident-thought.js`, `home-conditions.js` | 백엔드가 `message{kind, key, params}` 생성, 프런트는 문장만 렌더 |
| Relationship | `player_bond` | `room_relationship.py` (`familiarity`·`trust`·`shared`, 관찰 리듬), `household.py` (집 단위 이해) |
| Experience Memory | `journal`, `memories`, `memory_marks` | 에피소드 스키마 확장, 선별·망각 |
| Adaptation | 습관 카운터 | 선호 학습(EMA), 요청 방식 학습 |
| Safety Policy | `require_admin`, 도메인 화이트리스트 | `safety.py` 요청 허용 목록·범위·조용한 시간 |
| Presentation | 디오라마, 생각 풍선, 안내 | 요청 카드, 추억 카드 (패널·대시보드 카드 안에서만, D7) |

**구현된 보조 모듈(P2–P7):**

| 모듈 | 책임 |
| --- | --- |
| `requests_apply.py` | “수락하고 실행”이 취할 수 있는 안전한 단일 동작을 기기 상태에서 순수하게 계획(호출은 하지 않고, 호출자가 재검증 후 사용자 컨텍스트로 실행) |
| `household.py` | 집 전체가 편안해하는 온도 학습(거절 사유와 사용자 setpoint 기반, 반감기 30일) |
| `room_memories.py` | 세계가 진행되며 공유된 경험을 관찰·기록하고 회상 |
| `room_notices.py` | 답하지 않아도 되는 주민 알림(내일 비, 열린 창 등)과 부재 중 요약 |
| `growth.py` | 현재 실제 환경 경험에 따른 느린 선호 학습(월 상한·기준점 범위) |
| `room_growth.py` | 틱마다 주민이 겪은 밝기·햇빛·음악 경험을 읽어 `growth`에 넘김(P11) |
| `stories.py` | 오늘 있었던 일 중 하나를 순수·결정적으로 골라 `{kind, key, params}` 이야기로 만듦(P10) |
| `room_onboarding.py` | 첫 실행 조명 온보딩 상태 머신(D2) |
| `memory_rules.py` | 추억의 살리언스·중복 제거·요약·망각 규칙 |

소등 반응 규칙(`lights_out_reaction`)과 상수는 `feelings.py`로, 공용 식별자(`ROOM_ID`·`RESIDENT_ID`)와 가구 분류(`SEAT_KINDS`·`READING_KINDS`)는 `const.py`로 옮겼고 `simulation.py`는 제거되었다(P8).

---

## 5. 생명체의 자율 행동 결정 설계

### 5.1 내부 상태 (3개 시간 축)

| 축 | 변수 | 변화 속도 | 저장 |
| --- | --- | --- | --- |
| 단기 | `mood.valence`(-1..1), `mood.arousal`(0..1), 현재 `discomfort{kind: 0..100, since}` | 분 | 저장(복원 시 감쇠) |
| 중기 | 욕구 `energy/hunger/fun` + **신규 `comfort`**, 습관, 대처 방법별 기대값 | 시간~일 | 저장 |
| 장기 | 성격 특성, 환경 선호(온도·밝기·소리·햇빛), 추억, 관계 | 주~월 | 저장 |

**성격 특성 벡터 [제안]**: `sociability`, `activity`, `sensitivity`(불편 민감도), `independence`(요청보다 자가 해결 선호), `curiosity`. 기존 `calm/playful/social`은 프리셋 값으로 매핑하여 호환한다. 신규 주민은 프리셋 + 작은 시드 편차(해시 기반, 결정적).

**환경 선호 [제안]**: 온도 `ideal ± tolerance`, 습도 `ideal ± tolerance`(P9 구현), 선호 밝기(활동별), 햇빛 선호, 음악 선호. 초기값은 성격·종(kind)에서 유도(예: 고양이는 따뜻한 쪽, 로봇은 온도 둔감). **P11부터 온도·습도 `ideal`, 밝기·햇빛·음악 선호는 모두 경험에 따라 천천히 자란다**(축마다 기준점·월 예산·하루 한 번; §12 P11). `growth.py`는 `tolerance`와 성격 특성을 바꾸지 않는다(`independence`만 §7.1·P4대로 대처 경험으로 조금 움직인다).

### 5.2 결정 루프 (기존 `_evaluate_residents`에 끼워 넣기)

```
1. 인식: EnvironmentView에서 현재 방 Reading 읽기 (invalid → 해당 축 '중립' 처리)
2. 불편도: d_kind = sensitivity × distance(reading, preference)  (출처가 estimated면 가중치↓, virtual이면 가상 세계 내 불편으로만 사용)
   discomfort.kind 는 시간 누적(지속 시간 반영), 해소 시 빠르게 감쇠
3. 행동 후보 점수:
   - 기존 욕구 활동 (sleep/cook/play/rest/read/...)
   - 자가 대처: 담요/따뜻한 음료/옷 갈아입기/더 쾌적한 방으로 이동/창가로 가기
   - 요청 (RequestsMixin 의 적합도 점수가 임계 이상일 때만 후보로 등장)
   score = 욕구 긴급도 + 성격 가중 + 습관 보너스 + 대처 기대값(학습) + 결정적 지터(id·시간 슬롯 해시)
4. 선택: 최고 점수 (동점은 기존처럼 id 순서/슬롯으로 결정적)
5. 결과 반영: mood 갱신, 습관·기대값 갱신, 추억 후보 판정
```

**동일 환경·다른 행동 보장:** 같은 18°C에서도 `ideal 22, sensitivity 0.8, independence 0.2` 주민은 요청 후보가 뜨고, `ideal 20, independence 0.9` 주민은 담요로 해결한다. 결정적 지터는 기존 `seed = sum(ord(ch))` 방식을 재사용해 테스트 재현성을 지킨다.

**모리 (D1·D2 반영):** 모리는 `id="mori"`인 `ResidentMember`가 되어 같은 욕구·성격·선호·요청·관계·기억 규칙을 따른다. 기존 성격은 독서 애호(`traits.curiosity` 높음, 책상·책장 선호, 독서 중 밝기 선호 높음) 프리셋으로 표현한다.

- **소등 반응 일반화:** 기존 `Room.lights_out`의 세 갈래(피곤 → 수면 / 의자 있음 → 독서 의자로 / 의자 없음 → 책 두고 휴식)는 “독서 중 방이 어두워짐” 이벤트에 대한 일반 반응 규칙으로 옮기고, 모든 주민에게 적용한다. 피로도는 `energy`로 대체(`SLEEPY=60` ↔ `energy < 40` 근사).
- **흔적(Trace):** 책 흔적은 “소등 반응이 남긴 소품”으로 일반화한다(`{resident_id, prop: "book", location, reason, at}`). 모리 외 주민도 흔적을 남길 수 있다.
- **온보딩:** `Tutorial`(CONNECT → GAME_ON → EXTERNAL_OFF → DONE)은 `room_onboarding.py`로 분리해 첫 실행 시 모리가 진행하는 안내 이벤트로 유지한다(HA `onboarding` 통합과 이름 충돌을 피함). D11에 따라 조명을 연결한 뒤 온보딩이 `DONE`이 될 때까지 모리는 침실 책상 독서 상태로 고정되고 욕구는 줄지 않는다(다른 주민은 정상 생활). 마지막 단계(실제 스위치로 소등)에서 소등 반응 규칙이 한 번 실행되어 책 흔적을 남기고, 그 순간부터 모리는 일반 주민 결정 루프에 합류한다. 완료 후에는 일반 요청 시스템이 이어받는다(예: 독서 중 어두움 → “불을 조금 켜줄 수 있어?”).
- **방문(`_resident_visit`):** 모리 전용 방문 연출은 일반 주민의 방 이동(`resident_room`)으로 대체한다.

---

## 6. 환경 변경 요청 시스템 상세 설계

### 6.1 요청이 생기는 이유 (규칙)

요청 적합도 `R`은 다음이 **모두** 만족될 때만 계산한다(게이트):

- 불편이 실재: 해당 축 `discomfort ≥ 임계` 이고 `지속 ≥ 최소 시간`(예: 온도 20분, 조명 3분)
- 자가 대처를 이미 시도했거나 불가(예: 담요 사용 후에도 지속)
- **요청 가능한 실제 기기**가 해당 방에 연결되어 있고 사용자 허용 목록에 있음
- 입력 Reading이 `real`이고 유효(추정·가상 데이터로는 현실 요청 금지)
- 사용자 응답 가능성(D5): 조용한 시간 아님. 사용자가 재실 엔티티(`person.*`)를 골랐다면 `home`일 때만, 고르지 않았다면 시간 제한만 적용. 요청은 패널에서만 보이므로(D7) 패널을 열지 않으면 Pending 상태로 조용히 만료된다
- 예산: 주민별·집 전체 일일 한도, 같은 종류 쿨다운, 동시 Pending 1건/주민·1종류/집

게이트 통과 후 `R = discomfort_weight × (1 − independence) × 기대수락률(kind) × 관계계수`. 임계를 넘으면 요청이 **행동 후보**로 등장한다(항상 선택되지는 않음).

### 6.2 상태 머신

```
                ┌──────────── purpose_gone (환경이 자연히 해결 / 불편 소멸 / 주민 수면) ─────────┐
                │                                                                            ▼
  [Pending] ──accept──▶ [Accepted] ──verified(실제 상태 변화)──▶ [Resolved]              [Cancelled]
     │  │                    │  └──timeout(verify_window)──▶ [Expired]
     │  ├──defer(until)──▶ [Deferred] ──until 도래 & 여전히 필요──▶ [Pending]
     │  │                      └──purpose_gone──▶ [Cancelled]
     │  ├──decline──▶ [Declined]  (종단)
     │  ├──verified(응답 없이 환경 변화)──▶ [Resolved] (resolution = "naturally")
     │  └──ttl 초과──▶ [Expired]  (종단)
     └──purpose_gone──▶ [Cancelled]
```

| 상태 | 의미 | 주민 측 반응 |
| --- | --- | --- |
| Pending | 응답 대기 | 자가 대처 지속(요청이 생활을 멈추지 않음) |
| Accepted | 사용자가 수락 — **아직 결과 아님** | 기대 표현(“고마워, 기다릴게”) |
| Deferred | 나중에 | 다른 활동으로 전환, `until`에 재평가 |
| Declined | 거절 | 대체 대처 선택, 해당 kind 기대수락률만 소폭 하향 |
| Resolved | 실제 환경 변화 확인 또는 목적 충족 | 기분 상승, 수락 경로였다면 감사·추억 후보 |
| Expired | TTL/검증 시간 초과 | 조용히 적응, 감정 압박 없음 |
| Cancelled | 필요 소멸 | 표시 제거 |

**검증 규칙(목적 술어):** 요청은 `purpose`를 가진다. 예: `{axis: "temperature", room: "bedroom", direction: "up", target_delta: 1.0}` → 방 온도가 요청 시점 대비 +1°C 이상 **또는** 연결 `climate`가 `hvac_action=heating`이고 setpoint ≥ 선호 하한. 조명: 해당 방 `_lit_rooms` 포함. 커튼: cover `open`. 음악: media_player `playing`. 수락 여부와 무관하게 같은 술어로 판정한다 — 기존 튜토리얼의 “명령 후 실제 상태 피드백 확인” 패턴(`_update_tutorial`)을 일반화한 것.

**타임아웃 기본값 [제안]:** Pending TTL 45분, Accepted 검증 창 20분(온도는 40분), Deferred 최대 3시간.

### 6.3 사용자 응답 방식

- **수락**: “내가 할게” — 서버는 아무 것도 제어하지 않고 검증만 기다린다.
- **수락하고 실행**(옵션): 기존 `toggle_object`/`set_fixture`와 같은 사용자 context 경로로, `SafetyPolicy`가 허용한 **단일 동작**만 실행(예: 조명 on, setpoint +1°C, 커튼 open). 성공 여부는 여전히 상태 변화로 판정.
- **나중에**: 30분/1시간/오늘 밤 선택.
- **거절**: 사유 선택(선택 사항: “지금은 안 돼”, “이 온도가 좋아”) — 후자는 **사용자 선호 학습** 입력.

### 6.4 표현 예 (성격·관계에 따른 변주)

| 상황 | 독립적·낯가림 | 사교적·친숙 |
| --- | --- | --- |
| 18°C, 독서 중 | (요청 없음) 담요를 덮는다 | “방을 조금 따뜻하게 해줄래? 손이 시려서 책장이 안 넘어가.” |
| 거절 후 | “괜찮아, 차 한 잔 하지 뭐.” | “알았어! 대신 이불 속에서 읽을게.” |
| 자연 해결 | (말 없이 의자로 이동) | “어, 따뜻해졌다. 해가 들어왔나 봐.” |

문장은 `strings.js`의 `request_<kind>_<variant>` 키로 관리하고, 백엔드는 `{kind, variant, params}`만 보낸다(다국어·LLM 비의존).

---

## 7. 사용자와 생명체의 관계 및 기억 모델

### 7.1 관계 차원 (주민 × 사용자 1쌍)

> **구현 현황:** `room_relationship.py`의 `clean_relationship`이 주민별로 저장하는 값은 `familiarity`·`trust`·`shared`(와 일 단위 상한·대화 창 보조 필드, P10의 오늘의 이야기 필드 `story`·`events`, `told`는 P11에서 제거)뿐이다. `understanding`은 주민이 아니라 집 단위(`household.py`)로, `independence`는 `feelings.py`의 성향(trait)으로 구현되었다.

| 차원 | 의미 | 갱신 (구현) | 행동으로 드러나는 방식 |
| --- | --- | --- | --- |
| `familiarity` | 함께한 시간 | 패널 관찰 1시간당 +1, 상호작용 1회당 +0.25. **하루 합계 상한 2**, 0–100 | 인사 빈도, 다가와서 말 걸기(10 이상이면 `familiar`, 미만이면 `new` 대사) |
| `trust` | 부탁해도 괜찮다는 감각 | 수락한 요청이 검증되어 Resolved가 되면 +1(상한 100). **절대 감소하지 않는다** — Declined·Expired는 변화 없음. 사유가 `i_like_it`인 기후 kind(heat·cool)의 거절은 `expected_accept` 대신 집 단위 `household_prefs`를 학습하고(`expected_accept`는 바뀌지 않음), 그 밖의 모든 거절·만료는 `expected_accept`만 학습한다(`room_requests._learn_from_end`) | 요청 점수에 `1.0 + trust/500` 배율(`requests_rules.relationship_factor`, 최대 ×1.2) |
| `understanding` | 사용자 취향·생활 이해 | **집 단위**(`household.py`): 사유가 있는 거절(“이 온도가 좋아”)과 사용자의 실제 setpoint에서 cold/hot 편안 온도를 학습. 반감기 30일, 최소 3회 관찰 후 반영 | 학습된 범위 안이면 요청 대신 자가 대처 |
| `shared` | 공유된 경험 목록 | 추억 생성 시 참조 id 추가(최대 100개) | 회상 대사, 추억 앨범 |
| `independence` | 주민의 자립 성향(성격+경험) | `feelings.py` trait. 스스로 해결한 경험은 올리고, 검증된 수락 요청은 내림. 시작점에서 크게 벗어나지 않게 제한 | 요청 빈도 자연 감소 |

- **`user_rhythm`:** 24칸(시간대별) 관찰 초. 지수이동평균(EMA)이 아니라 하루마다 ×0.9로 감쇠하는 누적값이며, 해당 시각에 **30분(1800초) 이상** 관찰된 경우에만 하루 한 번(60초 창) 일상 대화가 시작된다. 대화 창(`talk_until`·`talk_hour`)은 저장되어 재시작 후에도 유지된다(P8). **P10:** 대화가 시작될 때 그날 있었던 일이 있으면 그중 하나를 `daily_story {kind, key, params}`로 함께 내보내고(§12 P10), 없으면 기존 `familiar`/`new` 인사만 한다. 이야기는 친밀도를 올리지 않는다.
- 기존 `player_bond`·`mori_player`는 제거한다(D3: 값 이관 없음). UI의 단일 “친밀도 바”도 제거하고 관계는 행동과 대사로 드러낸다.
- 관리자 사용자가 여럿이어도 관계는 주민당 하나의 ‘집 사람’과의 관계다(D6). 응답 레코드에는 `user_id`만 기록해 두어 나중에 분리할 수 있게 한다.
- **거절은 관계를 해치지 않는다**: 거절은 `expected_accept[kind]`(요청 방식 학습)만 바꾼다. 관계 차원은 거절로 감소하지 않는다.

### 7.2 기억 계층

| 계층 | 기존 | 제안 |
| --- | --- | --- |
| 활동 로그 | `journal`(100) | 유지. 단순 사건·상태 변화 기록 |
| 에피소드 기억 | `memories`(100, 마일스톤) | 스키마 확장: `{id, resident_ids, kind, at, room_id, env{weather, temp, season, time_of_day}, activity, mood, request_id?, salience, dedupe_key, pinned}` |
| 의미 기억(학습) | `habits`, `affinity` | `preferences`, `expected_accept`, `user_rhythm`(24칸), `coping_value` |

**선별 규칙(살리언스):** `salience = 희소성(첫 X, 계절 최초, 기록적 값) + 감정 강도(|Δmood|) + 사용자 관여(요청 해결, 상호작용) + 관계 단계 전환`. 임계 이상만 기억.

**추억 후보 예:** 계절 첫눈(weather `snowy` 최초/시즌), 열대야(밤 최저 실내 ≥ 27°C 지속), 비 오는 날 창가에서 55초 이상 구경, 첫 수락-해결 요청, 처음 함께 들은 음악(media `playing` + 주민 `music` 활동 첫 발생), 같은 가구를 N일 사용.

**중복 제거·요약·망각:** `dedupe_key`(예: `first_snow:2026-winter`)로 1회만. 같은 종류 반복은 카운트만 증가시켜 “올겨울 창가에서 비를 다섯 번 봤다”로 요약. 주민당 상한(예: 60) 초과 시 `salience × 시간감쇠`가 가장 낮은 비고정 항목부터 삭제. “첫 ~” 기억은 자동 `pinned`.

**사진 연동:** 사진 본문은 계속 브라우저 로컬. 사진에 촬영 시점 `memory_id`만 붙여 앨범에서 추억 카드와 이어 보기(서버로 이미지 전송 없음).

---

## 8. 대표 사용자 경험 시나리오

1. **추운 저녁의 독서.** 19:40 서재 18.2°C(실제 센서). 모리는 책상에서 읽다 담요를 덮는다(자가 대처). 25분 뒤에도 불편 지속, 사용자 재실, 서재에 허용된 `climate` 존재 → “방을 조금 따뜻하게 해줄래?” 요청 카드. 사용자는 수락하고 직접 온도조절기를 올린다. 30분 뒤 19.5°C 확인 → Resolved, 모리는 담요를 개고 “따뜻해졌다, 고마워.” 처음 있는 일이라 추억 “네가 데워 준 서재”가 남는다.
2. **같은 날, 다른 주민.** 같은 거실 18°C에서 고양이 ‘보리’(독립성 높음)는 요청 없이 햇빛 드는 창가로 이동한다. 사용자는 두 주민의 다른 선택을 본다.
3. **거절과 적응.** 사용자가 “이 온도가 좋아”로 거절. 모리는 차를 끓이고 계속 읽는다. 일주일 동안 같은 거절이 반복되자 `understanding`이 사용자 선호 20°C를 학습, 이후 20°C에서는 요청하지 않고 처음부터 담요를 챙긴다. 대사: “요즘은 담요가 익숙해.”
4. **자연 해결.** 요청 대기 중 아침 해가 들어 온도가 올라감 → Resolved(naturally). 감사 대신 “해가 들어왔어.” 관계 변화 없음, 추억 후보 아님.
5. **첫눈.** 사용자가 출근 중일 때 첫눈. 주민들은 창가에 모이고 에피소드가 저장된다. 저녁에 패널을 열면 “오늘 첫눈 봤어?” 회상 말풍선과 추억 카드.
6. **오래 함께한 뒤.** 석 달 후, 사용자가 주로 22시에 패널을 연다는 것을 학습(`user_rhythm`). 그 시간에 맞춰 오늘 있었던 일 한 가지를 이야기한다. 요청 빈도는 첫 달의 절반 이하.

---

## 9. 데이터 모델 및 상태 머신

### 9.1 저장 형식 (P7에서 동결, `homelife.world` v1)

> 아래는 `room_storage.py` `_storage_data`와 `apartment.dump()`, 각 `clean_*` 함수에서 확인한 실제 구조다(구현 전 제안이 아니다).

```text
# homelife.world 루트 (room_storage._storage_data)
saved_at, apartment, weather_entity_id, lamp_room_id, lamp_position, lamp_hidden,
journal, memories, season_marker, unlocks,
onboarding: {state, light_id}, traces: list,
requests: list[dict]                # 활성 + 최근 종단 요청
request_budget: {date, used: {resident_id: n}, last_by_kind: {kind: ts}}
request_settings: {quiet_hours, daily_limit, presence_entity, climate_min, climate_max}   # D4·D5
notices: list[{id, kind, resident_id, params, created_at, ...}]
notice_state: {forecast_date, windows_open, adapted}
household_prefs: {"cold"|"hot": {mean, count, at, last, last_at}}   # household.py, 집 단위(습도는 학습하지 않음; 주민 개인 선호의 성장(growth)과는 별개)
last_seen: {user_id: ts}
user_rhythm: list[float]            # 24칸, 시간대별 관찰 초(일마다 ×0.9 감쇠)
rhythm_date: "YYYY-MM-DD"

# apartment (apartment.dump)
theme, spaces, doors, lights, furniture, openings, bindings, rotations, labels,
residents: list[ResidentMember],
requestable: {"furniture:<id>" | "opening:<id>" | "light:<id>": [REQUEST_KINDS 중 일부]}
  # REQUEST_KINDS = light_up, light_down, heat, cool, sunlight, music

# ResidentMember (asdict) 주요 필드
id, name, kind, room_id, color, energy, hunger, fun, needs_updated_at, planned_activity,
habit_progress, personality, habits, affinity, social_updated_at, joined_at, memory_marks,
relationship, player_last_at, player_reaction, player_reaction_until, reaction,
traits, preferences,
growth {anchor, month, used, last_date,        # 온도(P7, 최상위 그대로)
        humidity|light|sunlight|music: {...}},    # P11, 아래 참고
comfort, discomfort, mood {valence, arousal, at}, coping_value, expected_accept,
refuge, desire_since

# P9에서 추가된 필드 (모두 저장 형식 v1 안의 기본값 채움, 이전 저장은 그대로 로드)
preferences.humidity: {ideal: 10..90, tolerance: 2..50}    # 없으면 kind에서 유도
discomfort: 축이 cold|hot|dark 에 더해 humid|dry   # 항목 구조 동일, 없으면 비어 있음
coping_value: 새 대처 키 window_air, ac_dry, move_drier, humid_rest,
              water_drink, move_moister, dry_rest   # 없으면 0.5
# (조도는 저장하지 않는다: 실제 lux는 매 틱 읽어 dark 압력만 조절)

# P10에서 추가된 필드 (모두 기본값 채움, P9 저장은 그대로 로드)
discomfort.humid|dry: calm_until, ran        # 습도 대처 휴지 종료 시각 / 실제로 수행된 대처 표식

# P11에서 추가된 필드 (기본값 채움, P10 저장은 그대로 로드)
growth.humidity: {anchor, month, used, last_date}                  # 표본 축(온도와 같은 모양)
growth.light|sunlight|music: {anchor, month, used, last_date,      # 노출 축
                              day, seen, total, at}
  # anchor = 그 축 선호의 시작점(없으면 현재 선호), month/used = 이번 달 예산 사용량,
  # last_date = 마지막으로 반영한 날, day/seen/total = 진행 중인 날의 기회 초·경험 초,
  # at = 직전 틱 시각. 읽기 실패·불일치 값은 모두 기본값(anchor=현재 선호, 나머지 0/"")으로 채운다.
discomfort.*.abandoned: true      # 고른 대처를 못 하고 *_rest로 대신한 에피소드(학습·이야기 제외)
preferences.humidity.ideal, preferences.light|sunlight|music: 소수 4자리까지 저장
  # (기본값은 유도식의 자릿수: 습도 ideal 1자리, 밝기·햇빛·음악 2자리. 성장한 값만 4자리)

# relationship (room_relationship.clean_relationship)
familiarity, trust, daily_date, daily_gain, talk_date, talk_until, talk_hour,
interaction_date, shared,
story: {id, kind, key, params, date, slot} | null   # P10: 오늘 들려주는 이야기(없으면 null)
events: list[{key, at, salience, params}]           # P10: 겪은 대처 에피소드 (최대 12, 3일 보관)
# (첫 P10 빌드가 저장한 `told`는 P11에서 제거: 읽을 때 무시하고 다시 쓰지 않는다)
```

```text
# 요청 레코드 (room_requests 정리 함수가 복원)
{
  "id": "rq_...", "resident_id": "mori", "kind": "heat",
  "room_id": "study", "entity_id": "climate.study", "object_key": "furniture:...",
  "purpose": {...},
  "state": "pending", "created_at": ts, "updated_at": ts,
  "expires_at": ts, "defer_until": ts|0, "verify_until": ts|0, "away_since": ts|0,
  "response": {"by": user_id, "action": "accept", "reason": None, "at": ts} | None,
  "resolution": None | "verified" | "naturally" | "timeout" | "purpose_gone",
  "message": {"key": "request_heat", "variant": "direct", "params": {...}},
}
```

모리는 `apartment.residents["mori"]`의 일반 주민이다. 루트의 `room`(모리 `Resident`·`Trace`·`chair_spot`)과 `mori_player`는 없고, 루트에는 `onboarding: {state, light_id}`과 `traces: list`가 있다. 관계는 주민당 1개(`ResidentMember.relationship`, D6).

### 9.2 저장 형식 전환 (D3: 리셋, 마이그레이션 없음 — 역사적, P7에서 동결)

> **P7 이후:** 저장 형식은 `homelife.world` 버전 1로 동결되었다. 앞으로의 변경은 새 필드에 기본값을 채우는 마이그레이션만 사용하며, 아래의 “리셋 허용” 서술은 P7까지의 역사적 정책이다.

- 새 저장 키(예: `homelife.world`)와 버전 1로 시작한다. 구 `homelife.room` v3 파일은 **읽지 않는다**.
- 개발 단계·단일 사용자이므로 **백업은 만들지 않는다.** `homelife.world`에 읽을 수 있는 데이터가 있으면 복원하고, 없거나(구 파일만 있는 경우 포함) 읽을 수 없으면 기본 집 + 모리로 새 세계를 시작한다. 구 파일 감지·백업 코드는 없다. 읽을 수 없는 경우에만 일지에 `world_reset` 항목 1건을 남긴다.
- `room_storage.py`의 v1→v3 마이그레이션 코드, 부분 복원 분기, 백업 경로, 관련 테스트는 제거했다.
- D10: P7 완료 전까지는 형식이 바뀌어도 같은 방식(백업 없이 새 세계 또는 기본값 채우기)으로 처리한다. 새 `ResidentMember` 필드는 없으면 기본값으로 채운다. P7 완료 시 형식을 동결하고, 이후에는 새 필드에 기본값을 채우는 마이그레이션만 쓴다.
- 재시작 복원: `requests` 중 `pending/accepted/deferred`는 재시작 동안 지난 시간 기준으로 즉시 재평가(만료·검증·취소). 공백은 `Expired`로 정리(사용자 압박 없음).

---

## 10. 실제 기기 제어 권한 및 안전 정책

| 규칙 | 구현 위치 |
| --- | --- |
| 주민 결정 코드에서 HA 서비스 호출 금지 | 순수 모듈은 `hass` 비참조 + 테스트로 `hass.services.async_call` 미호출 검증 |
| 실제 변경은 사용자 명령 또는 사용자 사전 설정만 | `websocket.py` `respond_request`(`@require_admin`, 사용자 `Context`) |
| 요청 가능 기기 = 사용자 허용 목록(기본 비어 있음, 옵트인) | `safety.py` `allowed(entity_id, action)` |
| 민감 도메인 영구 제외 | `lock`, `alarm_control_panel`, `siren`, `valve`, `camera` 도메인 전체, 그리고 `device_class`가 `garage`·`gate`·`door`인 `cover` (`safety.py` `EXCLUDED_DOMAINS`·`EXCLUDED_COVER_CLASSES`) |
| 요청 가능 도메인 | `light`, `switch`(조명 용도의 `floor_lamp` 가구 또는 조명 연결에 한함), `climate`, `cover`(창문 개구부 또는 가구에 연결된 cover. `device_class`가 garage·gate·door인 cover는 제외), `media_player`, `fan`. kind별 허용 도메인(`KIND_DOMAINS`): `light_up`·`light_down`→light/switch, `heat`→climate, `cool`→climate/fan, `sunlight`→cover, `music`→media_player |
| 냉난방 범위 | 사용자 설정 min/max setpoint, 1회 변경폭 ≤ 1.5°C, `hvac_mode` 전환은 요청 대상 아님(기본) |
| 조명·미디어 | 조명 on/off/밝기 단계, 미디어는 재생/일시정지만(볼륨·소스 변경 제외) |
| 서버측 재검증 | 실행 직전 `entity_id`가 요청 레코드와 일치하는지, 허용 목록·범위 재확인(프런트 값 불신) |
| 알림 제한 | 일일 집 전체 N건(기본 3), 주민별 1건, 같은 kind 쿨다운 3시간, 동시 Pending 1건/kind |
| 조용한 시간·부재 | 기본 23:00–08:00 생성 금지, 사용자가 재실 엔티티를 골랐을 때만 `not_home`이면 생성 금지(D5) |
| 알림 채널 | 패널·대시보드 카드 안에서만 노출. HA 알림·notify 서비스 호출 없음(D7) |
| 실패 처리 | 서비스 호출 예외는 요청 상태를 바꾸지 않고 사용자에게 오류 표시, 검증은 계속 상태 변화로만 |
| 데이터 최소화 | 원시 센서 이력을 저장하지 않음. 저장하는 것은 요약값(선호, 24칸 리듬, 기억의 환경 요약) |
| 외부 전송 없음 | LLM·클라우드 기본 미사용. 향후 LLM 표현 기능은 옵트인 + 전송 필드 명시 |

**기존 기능과의 관계(D8):** 라이브 화면에서 사용자가 직접 `lock`을 탭해 토글하는 동작은 그대로 유지한다. 이는 사용자 본인의 직접 조작이고, 주민 요청 경로와는 분리된다. 요청 허용 목록 UI에서는 `lock`을 선택지로 보여주지 않으며, 서버도 요청 경로에서 `lock`을 거부한다.

---

## 11. 기존 코드 변경 범위

| 파일 | 변경 |
| --- | --- |
| `simulation.py` | 모리 생활 로직 제거(P0.5), 소등 반응 규칙·상수는 `feelings.py`, 공용 식별자·가구 분류는 `const.py`로 이동하고 **파일 삭제**(P8). `Tutorial`은 `room_onboarding.py`로 이동 (D1·D2) |
| `apartment.py` | `ResidentMember` 필드 추가, 기본 집에 모리를 주민으로 생성, `requestable` 오브제 허용 목록 |
| `room.py` | Mixin 등록, `_tick`/`_schedule_and_publish`에 요청 만료·검증 시점 웨이크업 추가 |
| `room_environment.py` | 신호 수집 확장(습도·조도·sun·person·커튼) 또는 `room_perception.py`로 위임 |
| `room_snapshot.py` | `_evaluate_residents`의 고정 19/27°C → 선호 기반 불편도, 자가 대처 활동, 스냅샷에 `requests`·`messages`·`relationship` 추가 |
| `room_lighting.py` | `_light_changed`에서 요청 검증 훅 호출(상태 변화 → 술어 재평가) |
| `room_residents.py` | 상호작용 → 관계 모델, `_collect_memories` → 살리언스 기반 |
| `room_storage.py` | 새 저장 키·버전 1로 재작성, 구 파일은 읽지도 백업하지도 않음, 기존 마이그레이션·백업 코드 제거 (D3). 요청 복원 재평가 |
| `room_lighting.py` (튜토리얼 부분) | `_update_tutorial`, `async_set_light`의 확인 로직을 `room_onboarding.py`로 이동 |
| `websocket.py` | `respond_request`, `request_settings` 조회/저장, `set_requestable`(오브제별 허용) |
| 프런트 편집 모드 | 오브제 정보 패널에 “주민이 요청할 수 있음” 토글, 집 설정에 조용한 시간·일일 한도·재실 엔티티 (D4) |
| 신규 | `room_onboarding.py`, `room_perception.py`, `feelings.py`, `requests_rules.py`, `requests_apply.py`, `room_requests.py`, `room_relationship.py`, `household.py`, `memory_rules.py`, `room_memories.py`, `room_notices.py`, `growth.py`, `room_growth.py`, `stories.py`, `safety.py` |
| 프런트 | `view/requests.js`(요청 카드), `resident-thought.js`(백엔드 mood/discomfort 사용), `view/home-conditions.js`(비·창문 안내를 백엔드 메시지로 이전), `view/journal.js`·`memory-album.js`(추억 카드), `strings.js` |
| 테스트 | 각 순수 모듈 단위 테스트, 런타임 통합 테스트, 프런트 요청 카드 테스트 |

---

## 12. 단계별 구현 로드맵

각 단계는 단독으로 머지·검증 가능하도록 나눈다.

### P0. 인식층과 권한 경계 고정 (기반)
- **범위:** `room_perception.py` — 방/집 `Reading(value, source, age, valid)` 정규화. 기존 `_room_temperatures`, `_weather_condition`, `_lit_rooms`를 위임. sun·습도·조도·person 읽기(행동 영향 없음). 주민 코드의 서비스 미호출 테스트.
- **변경:** `room_environment.py`, `room_snapshot.py`, 신규 모듈, 테스트
- **의존:** 없음 · **위험:** 기존 온도 우선순위 로직 회귀
- **완료 기준:** 기존 테스트 전부 통과, 센서 없음/unavailable/비수치 입력에서 `valid=False`로 생활 유지, 스냅샷에 출처 태그 노출

### P0.5. 모리 통합과 저장 형식 재정의 (D1·D2·D3)
- **범위:** 모리를 `ResidentMember("mori")`로 생성, `simulation.py` 생활 로직 제거, 소등 반응(수면/독서 의자/책 두고 휴식)을 모든 주민 공통 규칙으로 일반화, 책 흔적을 `traces`로 일반화, `Tutorial`을 `onboarding.py`로 분리, 새 저장 키·버전으로 재작성(구 파일은 읽지 않음, P1에서 백업도 제거), 프런트의 모리 전용 경로(`snapshot.resident`, `mori.*`)를 주민 목록으로 통합.
- **변경:** `simulation.py`, `apartment.py`, `room.py`, `room_lighting.py`, `room_residents.py`, `room_snapshot.py`, `room_storage.py`, 신규 `room_onboarding.py`, 프런트 `diorama.js`·`view/residents.js`·`resident-thought.js`·`scene/characters.js` 등, 관련 테스트
- **의존:** P0 · **위험:** 범위가 가장 넓은 단계. 온보딩 흐름(조명 연결 → 켜기 → 실제 스위치로 끄기 → 책 흔적 확인)과 README 빠른 시작 시나리오가 그대로 동작해야 함
- **완료 기준:** 온보딩 중 모리는 책상 독서로 고정되고 욕구가 줄지 않음(D11), 온보딩 완료 후 모리가 일반 주민으로 생활함, 구 저장 파일이 있어도 오류 없이 새 세계 시작(P1부터 백업 없음), 다른 주민도 소등 시 흔적을 남김, 프런트·백엔드 테스트 통과

### P1. 선호 기반 불편도와 자가 대처
- 더위 판정의 쾌적 상한은 주민별 선호를 반영하되 최소 25°C로 둔다. 현재 방의 신선한 실측 온도가 25°C 이하이면 다음 행동 판단에서 남은 더위와 대처를 종료한다. 오래된 값이나 추정값에는 기존 감쇠 규칙을 적용한다.
- **범위:** `traits`, `preferences`, `comfort`, `discomfort` 추가. 고정 19/27°C를 주민별 선호로 대체, 담요·따뜻한 음료·방 이동 활동(음료는 P12부터 전용 활동 `drink`). 생각 풍선이 백엔드 상태 사용.
- **변경:** `apartment.py`, `routine.py`/`feelings.py`, `room_snapshot.py`, `resident-thought.js`, `strings.js`
- **의존:** P0.5 · **위험:** 활동 분포가 바뀌어 기존 테스트 기대값 수정 필요
- **완료 기준:** 같은 환경에서 서로 다른 선호의 주민이 다른 활동을 선택하는 테스트 통과

### P2. 욕구 기반 환경 변경 요청 (핵심)
- **범위:** `requests_rules.py`(게이트·적합도), `room_requests.py`(상태 머신·TTL·검증 술어), `safety.py`(허용 목록·제외 도메인), 스냅샷 `requests`, 요청 카드 UI(수락/나중에/거절, 실행 없음). 초기 kind: `light_up`, `light_down`, `heat`, `cool`, `sunlight`(커튼), `music`.
- **의존:** P1 · **위험:** 과다 요청 → 기본 한도 보수적으로(일 3건)
- **완료 기준:** 수락만으로 Resolved 되지 않음, 응답 없이 환경 변화 시 Resolved(naturally), 목적 소멸 시 Cancelled, 재시작 후 재평가

### P3. “수락하고 실행”과 실패 처리
- **범위:** 허용 동작 1건 실행(사용자 context), 서버 재검증, 실패 시 오류 메시지. 비 예보·열린 창문 안내를 백엔드 메시지로 이전(브라우저별 dedup 제거).
- **변경:** `websocket.py`, `safety.py`, `room_lighting.py`, `view/requests.js`, `view/home-conditions.js`
- **의존:** P2 · **위험:** 기기별 서비스 차이(climate setpoint 단위·지원 기능) → 지원 기능 플래그 검사
- **완료 기준:** 허용 목록 밖/다른 엔티티/범위 초과 명령 거부 테스트, 서비스 예외 시 상태 불변

### P4. 요청 제한과 적응 학습
- **범위:** 예산·쿨다운·조용한 시간·재실, `coping_value`/`expected_accept` 학습, 거절 사유 반영, `independence` 성장.
- **의존:** P2 · **완료 기준:** 연속 거절 시 같은 상황의 요청 빈도 감소(관계 차원은 불변) 시뮬레이션 테스트

### P5. 상호작용 기억과 다차원 관계
- **범위:** `relationship` 모델(‘집 사람’ 1명 기준, D6), `player_bond` 제거, 일 단위 상한, `user_rhythm`(구독 시간 기반), 관계 단계에 따른 말투·인사 타이밍.
- **변경:** `room_relationship.py`, `room_residents.py`, `websocket.py`(subscribe 시간 집계), `view/residents.js`
- **완료 기준:** 탭 반복으로 관계가 급상승하지 않음, 학습된 시간대에만 일상 대화 발생

### P6. 공유된 추억
- **범위:** `memory_rules.py` 살리언스·dedupe·요약·망각, 환경 사건 감지(첫눈·열대야·비 오는 창가·첫 음악·첫 해결 요청), 회상 대사, 추억 카드/사진 연결.
- **완료 기준:** 같은 사건 중복 저장 없음, 상한 유지, 고정(first) 기억 보존

### P7. 장기 성장
> **P7 구현 및 저장 형식 동결:** 기존 `homelife.world`는 유지하며 P6 저장에 `growth`가 없으면 현재 온도 선호를 기준점으로 채운다. 이후 저장 형식의 확장은 기존 값을 보존하고 새 필드에 기본값을 채우는 마이그레이션으로 처리한다(D10). 읽을 수 없는 손상 파일의 처리와 구 `homelife.room` 비호환은 §9.2의 정책을 따른다.
>
> P7의 성장 축은 **온도 선호** 하나였고, P11에서 다른 선호로 확장했다(아래 P11). 주민이 온보딩에 고정되지 않은 동안 현재 방의 유효하고 신선한 실제 온도를 현지 날짜당 최대 한 번(P13부터: 낮 12–20시에 깨어 있을 때의 첫 표본) 경험하면 선호 온도를 5% EMA로 조정한다. 이동량은 달마다 합계 0.6°C, 최초 기준점에서 ±2°C로 제한하며, 오프라인 기간의 센서값은 재생하지 않는다. (P7 당시 밝기·햇빛·음악 선호는 초기값을 유지했다.) 습관은 다른 긴급 욕구보다 우선하지 않으며 오후 16–17시에 최대 절반의 날짜에만 요리 또는 놀이 선택에 영향을 준다.

- **범위:** 선호 드리프트(경험 기반 EMA, 월 단위 상한), 습관이 루틴 가중치에 반영, 장기 시뮬레이션 하니스(가상 30–90일)로 집별 분화 확인.
- **완료 기준:** 서로 다른 환경 트레이스를 입력한 동일 초기 주민이 측정 가능한 선호·행동 차이를 보임

### P8. 리뷰 후속 정리 (#69)
- **범위:** ① `requests_rules.RELATIONSHIP_FACTOR` 주석 정정과 trust→배율 공식을 `relationship_factor()`로 명명·테스트, ② `clean_relationship`이 `talk_until`·`talk_hour`를 검증해 보존(재시작해도 대화 창 유지), ③ `simulation.py` 제거(소등 반응 → `feelings.py`, 식별자·가구 분류 → `const.py`), ④ 본 문서를 P0–P7 구현에 맞게 동기화.
- **완료 기준:** 동작 변화 없이 테스트 통과, 저장 형식 변경 없음(필드 보존만 추가)

### P9. 습도·조도 불편 (#70)
- **범위:** 인식층이 이미 제공하는 습도·조도(lux) 값을 불편도 축으로 추가하고 자가 대처(`coping`)와 연결한다. **새 요청 kind는 만들지 않는다.**
- **구현한 것**
  - **습도 축 `humid`·`dry`** (`feelings.py`): 선호 `preferences.humidity {ideal, tolerance}`의 대역 밖이면 퍼센트포인트당 `HUMIDITY_PRESSURE=2.5 × sensitivity_factor × 출처 가중치`만큼 압력이 생긴다. 이후 누적(지속 시간 보너스)·감쇠·히스테리시스(`ACTIVE_ON=25`/`ACTIVE_OFF=10`)는 온도 축과 같은 `advance_axis`를 쓴다. 출처 가중치는 `reading_weight`: estimated·virtual ×0.5, 6시간 넘게 오래된 값 ×0.5, invalid·없음은 0(중립, 크래시 없음). 습함과 건조는 서로를 즉시 끈다.
  - **기본 선호(결정적, id 해시로 ideal ±3%p):** 사람 50±15(35–65%), 반려동물 50±20(30–70%), 로봇 50±45(5–95%, 사실상 둔감). 저장된 값이 없거나 깨졌으면 이 값으로 채운다.
  - **우선순위:** 온도 불편이 활성이면 습도 대처는 시작하지 않는다(한 번에 하나). 필요·반응·온보딩 고정이 우선하는 규칙은 온도와 같다. 스냅샷의 `comfort`는 `cold|hot|humid|dry|cozy`.
  - **자가 대처 (`COPING_WEIGHTS`·`coping_value` 학습 그대로):** 습함 → `window_air`(방에 창이 있을 때 창가, 활동 `window`), `ac_dry`(에어컨 가구 앞), `move_drier`(8%p 이상 더 보송한 신선한 실측 방으로 이동·피난처 유지, `HUMIDITY_MOVE_DELTA`), `humid_rest`(참기). 건조 → `water_drink`(주방 조리대, 활동 `cook` → P12부터 `drink`), `move_moister`, `dry_rest`. 이동 후 머무름(`sticky_refuge`)은 원래 방이 대역 안쪽 5%p(`HUMIDITY_REFUGE_MARGIN`)로 돌아올 때까지.
  - **요청 없음:** `requests_rules.AXIS_FOR_KIND`는 heat/cool/light_up만 축에 연결하므로 습도는 요청 후보가 되지 않는다(테스트로 고정). 습도 대처는 `expected_accept`·에스컬레이션·“익숙해졌어” 알림에 관여하지 않는다.
  - **조도:** 실제 lux 센서가 있는 방에서 소등 상태로 독서하려 할 때 `dark` 압력에 `darkness = 1 - 가중치 × min(1, lux/100)`을 곱한다(`LUX_ENOUGH=100`). 100lx 이상이면 불편 없음, 0lx면 이전과 같음, 센서 없음·invalid는 이전 동작(이진 소등 판정) 그대로, 오래된 값은 절반만 신뢰한다. 조명이 켜져 있으면 lux와 무관하게 불편 없음(대처 로직이 “소등”을 전제하므로).
  - **`glare` 축은 만들지 않았다:** 방 단위 lux 하나로는 햇빛 방향·커튼 위치를 알 수 없고, 대응할 가상 대처가 마땅치 않으며(커튼은 실제 기기 제어와 이어짐), 설계 원칙(요청·실제 제어 없음)을 단순하게 유지하기 위해서다.
  - **프런트엔드:** `resident-thought.js`가 `humid`·`dry` 생각을, `strings.js`(ko·en)가 새 감정·생각·활동 라벨·학습 문구를 제공한다.
  - **저장:** `homelife.world` v1 유지. 위 §9.1의 새 필드는 모두 누락 시 기본값(P8 저장 로드 테스트).
- **P10에서 반영한 P9 후속 수정**
  - **만성 습도의 루틴 점령 방지:** 습도는 요청할 수 없어 대처가 끝나지 않으므로 `climate_axis` 분기가 하루 종일 일과를 막았다. 이제 습도 대처는 `HUMIDITY_COPE_SECONDS=20분`만 유지되고, 이후 `HUMIDITY_CALM_SECONDS=3시간` 동안 일상 루틴으로 돌아간다(`feelings.pace_humidity`, 항목 `calm_until`; 불편 수치·기분은 그대로). 휴지가 끝나면 대처를 다시 고른다. 하루 25% 습도 시뮬레이션 테스트로 일과가 유지됨을 고정했다.
  - 습도 에피소드는 `independence`를 올리지 않는다(요청할 수 없어 자립 정도를 말해 주지 않음). 실제로 수행되지 않은 습도 대처(온도가 우선했거나 긴급 필요가 막음, 항목 `ran`)는 `coping_value`를 학습하지 않는다.
  - 피난처(refuge) 유지가 끝나면 항목의 `refuge`도 비워 매 틱 되돌아가는 현상을 없앴다. 피난처 복귀 판정 여백은 `min(여백, 허용폭/2)`(온도·습도)로 좁은 대역에서도 성립한다.
  - 습도는 0–100 밖이면 invalid. 비·눈이 올 때는 `window_air`를 고르지 않는다. `_bound_by_room()`은 평가 한 번당 한 번만 계산한다(`_bound_cache`).
- **완료 기준:** 같은 습도·조도에서 선호가 다른 주민이 다르게 행동하고, 센서가 invalid·없음이면 불편이 없고, stale·virtual이면 절반 가중치로만 반영되며, 어떤 경우에도 크래시가 없다. 이전 저장이 기본값으로 로드된다.

### P10. 오늘의 이야기 (#71, 시나리오 6)
- **범위:** 학습된 `user_rhythm` 시간대에 주민이 그날 겪은 에피소드 하나를 들려준다. 서버는 `{kind, key, params}`만 내보내고 문장은 프런트엔드 `strings.js`(ko·en)가 만든다.
- **구현한 것**
  - **후보(그 주민, 현지 날짜 오늘; `stories.py`):** ① 오늘 만들어졌거나 오늘 다시 집계된 공유 추억(`last_date`, 없으면 `at`) — `memory_<kind>`(첫눈·창가의 비·열대야·첫 음악·첫 요청·첫 교감), 습관·친구 이정표(`milestone_habit|friend`); ② 오늘 끝난 요청 — 검증된 해결 `request_verified`, 저절로 해결 `request_naturally`, 거절 `request_declined`(거절 직후엔 아직 불편할 수 있으므로, 같은 축의 `coped_`/`moved_` 에피소드가 거절 이후 오늘 끝났을 때만 후보. 만료·취소는 제외), `params.request_kind`; ③ 오늘 끝난 의미 있는 대처 — 20분 이상 이어진 에피소드가 끝날 때(`feelings.close_episode`) `coped_<axis>`, 다른 방으로 옮긴 경우 `moved_<axis>`(참기·소등 대기 같은 plain 대처와 에스컬레이션된 에피소드는 제외).
  - **선택:** 살리언스가 가장 큰 후보(추억은 기존 `salience`, 요청 검증 2.6·자연 해결 1.6·거절 1.3, 이동 1.8·대처 1.4·습도 1.0, 하한 1.0). 동점은 `sha256(날짜:주민:에피소드 id)` 해시로 결정해 항상 같은 결과다. 후보가 없으면 기존 인사만 한다.
  - **다시 말하지 않기:** 인사는 주민당 하루 한 번(`talk_date`)이고, 그날 처음 대화가 시작될 때 고른 이야기를 `relationship.story`에 저장한다. 창(60초) 안에서는 같은 이야기가 유지되고 재시작 후에도 이어진다. 후보는 모두 *오늘의* 일이고 이야기는 하루 하나이므로 같은 이야기를 두 번 말할 수 없다. 그래서 처음 P10 빌드가 남기던 `told`(들려준 에피소드 id 목록, 최대 30)는 **P11에서 제거했다**: id에 날짜가 들어 있고 하루 한 이야기라 아무것도 막지 못했다. 저장된 `told`는 읽을 때 무시하고 다시 쓰지 않는다(호환). “오늘 이미 말했는가”는 `story.date == 오늘`로 판단한다.
  - **같은 시간대에 모두가 말하지 않기:** 집 전체에서 한 시간(slot=`날짜:시`)에 이야기하는 주민은 한 명이다. 아직 오늘 말하지 않았고 *이 시간에 이미 인사하지 않은* 주민들의 최선 후보를 비교해 (살리언스, `sha256(slot:주민 id)` 해시) 가장 큰 주민이 말하고 나머지는 평소 인사만 한다. 평가 순서와 무관하게 결과가 같고, 상태는 `story.slot`으로 저장되어 재시작해도 유지된다. 온보딩에 고정된 모리는 이야기하지 않는다.
  - **공정성(P11 수정):** 말하기 문턱(`user_rhythm[시] ≥ 1800`)은 집 전체 공통이라 모두가 같은 시간에 창에 들어온다. 처음에는 인사가 하루 한 번 이야기 기회도 소진해서 “시간당 한 명”이 사실상 “하루 한 명”이 되었다(진 주민의 이야기는 버려짐). 이제 **인사는 이야기 기회를 소모하지 않는다**: 오늘 인사만 한(이야기 없음) 주민은 이후의 *다른* 학습 시간대마다 한 번씩(메모리상 `_story_tried`, 재시작하면 한 번 더 시도해도 같은 결과) 다시 이야기를 겨루고, 이기면 그 시간에 새 60초 창을 열어 이야기를 한다. 결과적으로 이야기가 있는 모든 주민이 학습된 시간대가 충분하면 그날 안에 차례로 말한다(시간당 한 명, 하루 주민당 하나, 결정적).
  - **친밀도:** 이야기를 들려주는 것은 상호작용으로 세지 않는다(친밀도·신뢰 변화 없음). 일일 상한(2.0)과 무관하다.
  - **표시:** 스냅샷의 `daily_story`(대화 창 안에서만)를 `resident-thought.js`가 `story_<key>`로 말풍선에 쓰고, 선택된 주민 카드의 대화(`.player-dialog`)에도 같은 문장을 쓴다. 우선순위는 필요·반응·불편 다음, 기존 추억 회상·인사보다 앞이다. `{what}`은 요청 종류·습관·친구 이름으로 채운다.
  - **저장:** `homelife.world` v1 유지. `relationship.story|events`와 `discomfort.*.calm_until|ran`은 누락 시 기본값(P9 저장 로드 테스트). LLM·서비스 호출 없음.
  - **P11에서 반영한 P10 후속 수정:** ① 위 공정성·`told` 제거. ② **포기한 대처는 기록하지 않는다:** 고른 대처를 할 수 없어(가구 삭제·자리 점유) `*_rest`로 대신했다면 항목에 `abandoned`를 표시하고(대처가 다시 실제로 수행되면 지움), `close_episode`가 그 에피소드의 `coped_/moved_` 사건(이야기)을 남기지 않으며 `ran`도 세우지 않는다(온도·습도 공통; 포기 시점의 학습은 기존대로 한 번). ③ **습도 휴지 중 `comfort`:** 휴지(calm) 동안 일과는 돌아가지만 불편은 남으므로 스냅샷 `comfort`도 `humid|dry`로 두어 말풍선과 일치시킨다(대처 `coping`만 비움). ④ `memory_tropical_night` 문구는 같은 저녁에도 말할 수 있으므로 “어젯밤”을 쓰지 않는 시간 중립 문장으로 바꿨다(ko·en). ⑤ `resident-thought.js`: `{what}`을 채울 수 없는 이야기(알 수 없는 `request_kind`, 빈 `what`)는 말하지 않고 인사로 돌아간다(`storyUsable`·`storyText`가 null). ⑥ **습도 대처가 학습·이야기가 되는 조건:** 습도 대처는 대처를 고른 뒤 20분(`HUMIDITY_COPE_SECONDS`) 안에 공기가 맑아졌을 때만 배우고 이야기가 된다. 20분이 지나면 `pace_humidity`가 `ran`·`learned`를 지우고 휴지에 들어가므로, 이후 에피소드가 끝나도 `coping`이 비어 있어 `close_episode`가 아무것도 하지 않는다(만성 습도가 `coped_humid`를 반복해 만드는 일 방지). ⑦ 테스트 보강: 이정표 후보(`last_date` 없음→`at`/journal), 습도 종료의 `coped_humid|moved_humid` 살리언스 1.0, `calm_until` 재시작 유지.
- **완료 기준:** 오늘 겪은 일이 있는 주민이 학습된 시간대에 그중 가장 두드러진 하나를 하루 한 번만 말하고, 같은 에피소드를 다시 말하지 않으며, 한 시간에 한 명만 말하고(인사만 한 주민은 같은 날 이후의 학습 시간대에 말할 기회가 남는다), 겪은 일이 없으면 기존 인사로 돌아간다.

### P11. 온도 밖의 선호 성장 (#72)
- **범위:** P7의 성장(`growth.py`)을 습도·밝기·햇빛·음악 선호로 넓힌다. 안전장치는 P7 그대로다: 축마다 **기준점(anchor)**, 축마다 **월 예산**, 축마다 **하루 한 번**, 오프라인 재생 없음, 신선하고 유효한 *실제* 값만(estimated·virtual은 쓰지 않음), 온보딩 고정 중에는 배우지 않음. 5% EMA(`ALPHA`), 성장은 작고 결정적이다.
- **축과 한도(축 범위에 비례; 온도 범위 5–40°C(35)에서 월 0.6=1.7%, 기준점 ±2=5.7%이므로 다른 축도 대략 2%·6%):**

| 축 | 선호 값 | 월 예산 | 기준점 한도 | 경험의 출처 |
| --- | --- | --- | --- | --- |
| 온도(P7) | `temperature.ideal` 5–40°C | 0.6 (`MONTHLY_LIMIT`) | ±2 (`ANCHOR_LIMIT`) | 현재 방의 실제 온도 표본, 낮(12–20시) 깨어 있을 때의 첫 표본(P13) |
| 습도 | `humidity.ideal` 10–90% | 1.5 (`HUMIDITY_MONTHLY_LIMIT`) | ±5 (`HUMIDITY_ANCHOR_LIMIT`) | 현재 방의 실제 습도 표본, 낮(12–20시) 깨어 있을 때의 첫 표본(온도와 같은 경로, `tolerance`는 자라지 않음) |
| 밝기 | `light` 0–1 | 0.02 (`UNIT_MONTHLY_LIMIT`) | ±0.06 (`UNIT_ANCHOR_LIMIT`) | 활동 중 방의 실제 조도, 하루 평균 |
| 햇빛 | `sunlight` 0–1 | 0.02 | ±0.06 | 맑고 해가 높은 날 깨어 있는 시간 중 커튼이 열린 방에서 보낸 비율 |
| 음악 | `music` 0–1 | 0.02 | ±0.06 | 깨어 있는 시간 중 방에서 음악이 재생된 비율 |

- **표본 축(온도·습도):** 현지 날짜당 최대 한 번, 현재 방의 신선(6시간 이내)·유효·`source == "real"` 값 하나로(P13: 자정 직후의 밤 기후가 아니라 **낮 12–20시 사이 깨어 있을 때의 첫 표본**, 아래 P13) `ideal`을 EMA로 움직인다. 온도의 산술을 일반화한 `_nudge`를 함께 쓰므로 P7 동작(0.6/월, ±2, 90일 테스트)은 그대로다.
- **노출 축(밝기·햇빛·음악):** 값 하나가 하루를 대표하지 못하므로 틱마다 “경험할 수 있었던 시간(opportunity)”과 “경험한 정도(level 0–1)”를 쌓고(`growth.observe`), **다음 현지 날짜의 첫 틱에서 하루를 한 번 정산**한다(그날의 기회가 `MIN_SEEN`=30분 이상일 때만). 정산값 = 평균 level을 `full`로 나눈 비율 → 선호 범위(0–1)의 목표점 → 기준점 ±한도로 자른 뒤 5% EMA·월 예산. 한 틱이 셈하는 시간은 직전 틱과의 간격이 `MAX_STEP`(900초, 루틴 STEP) 이하일 때만이다. 따라서 15분 이하의 재시작은 로드 시 `_advance_world`가 이어서 셈하고, 그보다 긴 공백(오프라인·하루 한 틱)은 0으로 쳐서 재생하지 않으며, 오래 비운 뒤에는 마지막으로 본 날 하나만 그 날짜·그 달 예산으로 한 번 정산하고 빠진 날은 정산하지 않는다. 진행 중인 날(`day`·`seen`·`total`·`at`)은 저장되어 재시작해도 이어진다(저장은 평소 저장 주기에 실려 간다).
  - **밝기:** 기회 = 활동이 `read·cook·play·sit·social·snack·music`이고 방에 *실제·신선·유효한 lux* 센서값이 있음. level = `min(1, lux/LIGHT_FULL_LUX)`(`growth.LIGHT_FULL_LUX`=400lx: 성장 전용 “밝은 방” 기준. 불편 판정의 `LUX_ENOUGH`=100lx(“보기에 충분”)를 그대로 쓰면 보통 방이 늘 가득 차서 밝기가 오르기만 하므로 분리했다), `full`=1. **lux가 없으면 배우지 않는다.** 조명 켜짐/꺼짐만으로는 어두운 램프와 밝은 방을 구분하지 못하고(이미 `light` 선호가 곱해지는 값이라 순환), 켜짐 상태는 가상일 수도 있어 의미가 없다고 판단했다. 수면·낮잠·휴식·TV(어두운 편이 정상)는 기회가 아니다.
  - **햇빛:** 기회 = 깨어 있고 `bright_day`(해 고도 ≥ 15°, 맑음·구름 조금; P2 요청 규칙과 같은 판정)이고 주민이 *지금 있는 방*에 상태를 알려 주는 커튼/블라인드(P13의 공용 `_room_cover_states`: 창 개구부 또는 가구에 바인딩된 `cover.*`)가 있음(없는 방의 시간은 햇빛에 대해 아무것도 말하지 않으므로 세지 않는다. 다른 방의 블라인드가 있다고 해서 커튼 없는 방의 주민이 햇빛 선호를 잃지 않는다). level = 주민이 있는 방에 열린 커튼이 있으면 1, 아니면 0. `full`=0.8(맑은 날 깨어 있는 시간의 80%를 햇빛 속에서 보내면 최대).
  - **음악:** 기회 = 깨어 있고 집에 TV가 아닌 가구에 바인딩된 사용 가능한 `media_player`가 있음. level = 주민이 있는 방에서 `_room_music_playing`(P13의 공용 정의)이 참이면 1. `full`=0.5(깨어 있는 시간의 절반이 음악이면 최대).
- **구조:** `growth.py`(순수 산술: `AXES` 한도, `clean_growth`, `learn_sample`, `observe`), `room_growth.py`(`GrowthMixin`: 틱의 경험 읽기·집의 가능성), `room_snapshot.py`가 계획 틱(`update_plan`)에서 비고정 주민에 대해 호출한다. **저장에서 읽을 때** 기준점과 한도 이상 벌어진 선호는 새 기준점이 된다(`clean_growth`; 되돌리지 않음). 틱마다의 `_nudge`에는 이 분기가 없다.
- **안전 경계:** 성장한 선호는 *욕구·불편 판정*에만 닿는다: `light` 선호는 `feelings.dark_pressure`에 곱해져 `dark` 축과 `light_up` 요청 신호가 되고, `humidity.ideal`은 `humidity_band`를 거쳐 습도 불편·대처가 되며, `sunlight`·`music`은 `sunlight_level`·`music_level`로 요청 욕구 수준이 되고, 온도 `ideal`은 편안함 밴드(P7)가 된다. 성장은 안전 정책·허용 목록·예산(일일 한도·쿨다운)을 바꾸지 않으며, 어느 축도 기준점 ±한도(온도 ±2, 습도 ±5, 나머지 ±0.06)를 넘지 못한다.
- **저장:** `homelife.world` v1 유지. `growth`의 온도 필드는 최상위 그대로, 새 축은 `growth.<축>`에 중첩하고 없거나 깨지면 기준점=현재 선호·나머지 0으로 채운다(P10 저장 로드 테스트). 선호는 소수 4자리까지 저장한다(기본값은 유도식의 자릿수: 습도 ideal 1자리, 밝기·햇빛·음악 2자리, 성장한 값만 4자리).
- **테스트:** 습도 한도·하루 한 번·잘못된 입력, 노출 정산(다음 날에만, 월 예산·기준점 한도 양방향), 틱 간격 재생 금지·`MIN_SEEN`·기회 없음, estimated/virtual/stale 조도 무시·커튼·플레이어가 없는 집, 온보딩 고정 제외, P10 저장 로드, 저장을 거쳐 외부에서 바뀐 선호의 재기준점, 다른 방의 블라인드가 햇빛 선호를 깎지 않음, 150lx 집과 600lx 집의 밝기 성장 방향 분기, 장기 오프라인 뒤 마지막 날만 정산, **두 집(어둡고 조용하고 커튼 닫힘 vs 밝고 음악이 나오고 커튼 열림) 75일 하니스**에서 같은 주민의 밝기·햇빛·음악 선호가 모두 0.05 이상 벌어지되 월 예산·기준점 한도 안에 머묾(중간 재시작 포함).
- **완료 기준:** 서로 다른 밝기·음악·햇빛 경험을 한 같은 초기 주민이 한도 안에서 측정 가능하게 다른 선호를 갖고, 기존 온도 성장 동작과 저장 형식은 그대로다.

**선택(후순위):** 로컬 LLM 문장 다듬기(옵트인, 결정에는 미사용). HA 알림 채널(D7)과 사용자별 관계(D6)는 이번 범위에서 제외하되 재검토 가능.

### P12. 대처 음료는 요리가 아니다 (#74)
- **문제:** `warm_drink`·`cool_drink`(P1)·`water_drink`(P9)가 활동 `cook`으로 주방 조리대에서 실행되어 배고픔을 +30/h(식사와 같음) 회복시키고 요리 습관 횟수를 올렸다(P7의 16–17시 습관 루틴·`habit:cook` 이정표 왜곡).
- **선택: 전용 활동 `drink`** (`feelings.DRINK_ACTIVITY`). 계획의 “대처 플래그”를 쓰지 않은 이유: 활동 이름은 이미 모든 소비자(욕구 갱신, 습관, 성장의 밝기 활동, 예약, 프런트엔드 라벨·포즈)의 유일한 공통 키라서, 새 필드를 곳곳에 전달하는 대신 한 곳(`_coping_target`)에서 이름만 바꾸면 모든 소비자가 올바르게 거른다. 대처 가구(주방 조리대)·이동·표시는 그대로.
- **효과 규칙:** 배고픔은 식사(`cook`·`snack`)만 회복하므로 `drink`는 다른 비식사 활동처럼 -5/h로 감소하고(회복 0), 재미도 -3/h. 습관: `routine.NON_HABIT_ACTIVITIES`(= `drink`)는 `habits`·`habit_progress`를 올리지 않는다. `habit:<activity>` 이정표는 `sleep|cook|play`만 보므로 영향 없음. 성장 `LIGHT_ACTIVITIES`에는 `cook`처럼 포함한다(깨어서 불 켜진 주방에서 마시는 것이므로 P11의 밝기 선호 표본이 바뀌지 않는다). `urgent_food`는 `cook|snack` 계획만 보므로 음료는 “식사 중”으로 오인되지 않는다.
- **예약:** `drink`는 이전 `cook`과 같은 배타 예약 사슬(`kitchen_counter`→`fridge`→`dining_table`)을 쓴다(둘째 주민은 냉장고 앞에서 마신다). 셋 다 차 있으면 `rest`/`cold_rest`로 포기한다. 이전에는 이때 `snack`이 되어 배고픔이 회복되던 부작용이 있었는데, 그것만 사라진다.
- **프런트엔드:** `strings.js`(ko·en)에 `act_drink`·`emotion_drink`·`thought_drink`, `resident-thought.js`가 `drink` 활동을 `drink` 생각으로, `character-motion.js`가 `drink`에 요리와 같은 팔 자세를 준다(알 수 없는 활동은 기본 자세로 폴백). 저널 필터·스냅샷은 활동 이름 목록으로 거르지 않아 변경 불필요(가구 예약은 활동 이름을 쓰므로 위처럼 `drink` 항목을 추가했다).
- **반려동물:** `cool_drink`·`water_drink`는 펫도 조리대에서 한다(`warm_drink`만 사람용). 물그릇 가구가 없으므로 조리대를 그대로 쓰고 같은 `drink` 활동·포즈를 쓴다(범위 유지).
- **다른 대처 점검(고치지 않음):** `blanket`·`move_*` → `sit`/`rest`, `window_air` → `window`, `ac_dry` → `rest`, `air_conditioner`·`*_rest` → `hot_rest|cold_rest|rest`는 식사·습관과 무관하다. `bed_rest` → `sleep`은 에너지를 회복하고 `sleep` 습관을 올리지만 이불 속에서 쉬는 것이라 명백한 오류가 아니라고 판단해 그대로 둔다.
- **저장:** `homelife.world` v1 유지, 형식 변경 없음. `planned_activity`는 원래 로드 시 초기화되므로 옛 `cook` 계획은 문제없고, 이미 부풀려진 요리 습관 횟수는 마이그레이션하지 않는다. 결정성 유지, 서비스 호출 없음.
- **완료 기준:** 하루 종일 건조(25%)·추움·더움에서 요리 습관과 배고픔이 평소 식사로만 움직이고, 주민은 평소처럼 요리·식사한다.

### P13. 깨어 있을 때의 성장 표본과 커튼·음악 정의 통일 (#75)
- **문제 1(§14.2 메모):** 온도(P7)·습도(P11) 성장은 “현지 날의 첫 신선한 실제 표본”을 썼는데, 실제로는 자정 직후의 틱이라 침실·밤의 기후가 하루의 값이 됐다.
- **선택: 낮 창(window) 안에서 깨어 있을 때의 첫 표본.** 현지 시각 `SAMPLE_FROM`(12) ≤ 시 < `SAMPLE_UNTIL`(20)이고 주민이 깨어 있을 때(활동이 `sleep`·`nap`이 아님 — 노출 축의 `ASLEEP`과 같은 판정) 그날 첫 유효 표본 하나를 쓴다(`growth.may_sample`, `GrowthMixin._grow_samples`). 하루 평균을 다음 날 정산하는 안(노출 축 방식)보다 단순하고 저장 상태가 늘지 않으며, “깨어 있을 때만”이라는 의도를 그대로 지키고, “고정 시각 이후 첫 표본”안과 달리 저녁 늦게 한 번만 깨는 하루도 밤 기후를 배우지 않는다. 낮 창 동안 계속 자고 있거나 신선하고 유효한 실제 값이 없으면 그날은 표본이 없다(값이 없던 틱은 하루를 소모하지 않아 창 안의 다음 틱이 다시 시도한다). 학습 호출은 활동이 정해진 뒤(`_grow_exposure`와 같은 자리)로 옮겼다. 표본은 방을 옮겨 다니는 주민의 *현재 방*에서 읽으므로 끈끈한 피난처(sticky refuge) 방도 표본이 될 수 있는데, 그 경우 선호가 편안한 쪽으로 당겨져 표류를 완화한다. 하루 한 번·`ALPHA`·월 예산·기준점 한도·실제·신선·유효만·온보딩 고정 제외·오프라인 재생 없음은 그대로다.
- **테스트 영향:** 90일 온도 하니스는 12:00 UTC(현지 새벽)에 틱을 돌렸으므로 현지 14:00으로 옮겼다(정당한 변경: 새벽에는 자고 있어 표본이 없다). 판정 기준(>2.5°C 벌어짐)과 프로브는 그대로 통과한다.
- **문제 2(§14.2 메모):** `room_growth`는 방의 `cover.*` 바인딩 전부(창 개구부 포함, 패티오 문·차고류 포함)를 세고 TV가 아닌 플레이어만 셌으며, `perceive`는 가구 커튼만 세고 TV를 포함한 모든 플레이어를 셌고, 요청 욕구 신호는 둘 다 보지 않았다.
- **공용 정의(`room_perception.PerceptionMixin`):** 모두가 아래 도우미를 쓴다.
  - **커튼** `_room_cover_states(room)`: **창(`window`) 개구부에 바인딩된 `cover.*` 또는 가구에 바인딩된 `cover.*`**, 단 `safety.EXCLUDED_COVER_CLASSES`(garage·gate·door) 클래스는 제외하고 패티오 문 개구부는 제외한다. 근거: 요청 `music`은 TV가 아닌 가구 플레이어에만, `sunlight`는 `safety.eligible_kinds`에서 가구 커버와 *창* 개구부 커버에만 허용되므로(문 개구부·차고류는 영구 제외) 정의가 같아야 “요청할 수 있는 커튼 = 커튼으로 인식·성장하는 커튼”이 된다. `_room_cover_open(room)`은 그 중 상태를 아는 것들의 any(없으면 `None`).
  - **음악** `_room_music_players(room)`/`_room_music_playing(room)`: **가구에 바인딩된 TV가 아닌 `media_player`**가 `playing`. TV는 프로그램이지 음악이 아니고(기존 `_home_has_music`·`first_music`·TV 반응 우선순위와 일치), 음악 선호가 노리는 것은 듣는 경험이다. 이 제외는 한 곳(`safety.NON_MUSIC_FURNITURE`)에 두고 `safety.eligible_kinds`(요청 허용 목록)와 `_room_music_players`(인식·성장·기억·요청 신호)가 함께 쓴다.
  - 소비자: `perceive`의 `RoomView.curtain`/`music`(예전: 가구 커튼만·TV 포함), 성장 `sunlight`의 `cover_open`과 `music`의 `playing`·`_home_has_music`(예전: 방의 모든 `cover.`), 기억 `first_music`(`_room_music_playing`을 인식 쪽으로 옮김), 요청 욕구 신호 `sunlight`·`music`의 `reading_ok`(예전: 항상 참 → 이제 `view.curtain.valid`·`view.music.valid`: 그 방에 커튼/음악 플레이어가 *상태를 말할 수 있을 때만* 욕구가 실재한다. 신선도는 요구하지 않는다 — 몇 시간 그대로인 닫힌 커튼이 오래됐다고 요청을 막으면 안 되므로).
- **알려진 동작 변화:** **안전 정책이 이제 TV 가구를 `music` 요청 대상에서 제외한다**(`eligible_kinds`가 `music`을 주지 않으므로 UI 토글에 나오지 않고, `async_set_requestable`이 거부하며, 이미 저장된 TV의 `music` 허용은 `_prune_requestable`(`_watch_light`)이 지우고, 진행 중이던 TV 대상 `music` 요청은 `_request_device_ok`(`safety.allowed`)가 취소한다). 같은 방에 허용되지 않은 스피커가 있어도 TV를 겨냥한 `music` 요청이 만들어지지 않는다. 패티오 문·차고류 커버는 더 이상 햇빛 성장에 쓰이지 않는다. 창 개구부 커버는 `window_open`과 `curtain` 양쪽에 보인다(기존 `window_open` 의미는 그대로).
- **저장:** `homelife.world` v1 유지, 새 상태 없음(P12 시대 저장은 그대로 로드). 결정성 유지, 서비스 호출 없음.
- **테스트(`test_shared_definitions.py`):** 낮 창 경계·수면/낮잠·창 밖 시각, 창 내내 자면 표본 없음(다음 날 깨면 한 번만), 실패한 낮 표본은 하루를 소모하지 않음, 밤마다 15°C 침실·낮 24°C 방에서 30일 뒤 선호가 낮 쪽으로 감, 창 개구부 커버·가구 커버·차고류·패티오 문 커버, TV vs 스피커, 인식·성장·요청 신호·기억이 같은 정의를 쓰는지, 커튼·스피커 없는 방은 욕구 신호가 없음.
- **완료 기준:** 밤이 춥고 낮이 따뜻한 집에서 온도·습도 선호가 낮의 기후를 따르고, 인식·성장·요청·기억이 같은 커튼·음악 정의를 쓴다.

---

## 13. 테스트 계획 및 성공 기준

| 시나리오 | 방법 | 성공 기준 |
| --- | --- | --- |
| 같은 환경, 다른 성격 → 다른 행동 | `feelings`/`_evaluate_residents` 단위, 고정 Reading | 활동 또는 요청 여부가 다름 |
| 필요한 경우에만 요청 | 게이트 테이블 테스트(지속 시간, 자가 대처, 기기 유무, 출처) | 한 조건이라도 미충족 시 요청 없음 |
| 수락 ≠ 해결 | 수락 후 상태 불변 | `accepted` 유지 → 검증 창 후 `expired` |
| 거절·무시 후 생활 지속 | 거절 후 `_tick` 진행 | 대체 대처 선택, 욕구 정상 진행, 관계 차원 불변 |
| 대기 중 환경 변화 | 상태 이벤트 주입 | `resolved(naturally)` 또는 `cancelled` |
| 센서 없음/무효 | `unavailable`, 비수치, 오래된 값 | 예외 없음, 기본 생활 유지, 요청 미생성 |
| 반복·알림 제한 | 시간 진행 시뮬레이션 | 일일 한도·쿨다운·조용한 시간 준수 |
| 권한 우회 불가 | WS에 다른 entity/범위 초과/금지 도메인 | 모두 거부, 서비스 미호출 |
| 주민 코드의 서비스 미호출 | `hass.services.async_call` 모킹 | 사용자 명령 외 호출 0회 |
| 기기 제어 실패 | 서비스 예외 주입 | 요청 상태 불변, 오류 반환 |
| HA 재시작 복원 | 저장 → 새 런타임 로드(기존 `test_storage` 패턴) | 요청·관계·기억 일관 복원, 지난 요청 재평가 |
| 구 저장 파일 처리(D3) | 구 v3 파일이 있는 상태로 시작 | 오류 없이 새 세계 시작, 구 파일은 읽지도 백업하지도 않음 |
| 모리 통합·온보딩(D1·D2) | 새 설치에서 조명 연결 → 켜기 → 외부 끄기 | 온보딩 완료, 소등 반응·흔적 발생, 다른 주민도 같은 규칙 |
| 패널 내 요청 설정(D4) | WS로 허용/해제, 금지 도메인 허용 시도 | 허용 목록만 요청 대상, `lock` 등은 거부 |
| 장기 분화 | 90일 가상 트레이스 2종 | 선호·행동 통계 차이 유의 |
| 브라우저 없이 지속 | 구독자 0에서 `_tick` | 요청 생성·만료·기억 진행 |
| 회귀 | 기존 pytest + `tests/frontend` + 브라우저 테스트 | 전부 통과 |

---

## 14. 예상 위험 요소 및 미해결 설계 사항

**위험**
- **알림 피로:** 요청이 많으면 즉시 “관리 게임”이 된다 → 보수적 기본값, 요청 없는 생활이 기본.
- **센서 노이즈:** 온도 진동으로 요청 생성·취소 반복 → 히스테리시스, 최소 지속 시간, 해소 감쇠.
- **기기 다양성:** climate 단위·기능·지원 서비스 차이 → 지원 기능 검사, 미지원이면 “수락하고 실행” 숨김.
- **`RoomRuntime` 비대화:** 로직은 순수 모듈로, Mixin은 배선만.
- **활동 분포 변화로 인한 기존 테스트 대량 수정:** P1에서 기존 행동을 기본 선호값으로 재현하도록 설계(초기 선호 = 기존 19/27 근처).
- **결정성:** 랜덤 대신 해시 기반 지터를 유지해야 테스트·재시작 일관성 확보.

- **모리 통합 범위(P0.5):** 백엔드·프런트 모두 모리 전용 경로가 많아 회귀 위험이 크다 → P0.5를 단독 PR로, 온보딩 시나리오를 브라우저 테스트로 고정.
- **패널에서만 보이는 요청(D7):** 사용자가 패널을 자주 열지 않으면 요청 대부분이 조용히 만료된다. 이는 의도된 동작(압박 없음)이지만, 요청이 “아무도 모르게 사라지는” 경험이 되지 않도록 다음에 패널을 열 때 “그동안 있었던 일”로 요약해 보여준다.

- ~~**반복 리셋(D10):**~~ **해소됨.** P7에서 저장 형식이 동결되어(`homelife.world` v1) 이후 단계는 데이터를 초기화하지 않고 기본값 채우기 마이그레이션만 쓴다.

**결정 완료:** D1–D11 (§0). 현재 남은 미결 사항 없음.

### 14.1 P0.5 착수 자료: 모리 전용 경로 조사 결과 [확인]

> **[기록]** P0.5 착수 전 조사 결과다. 해당 경로는 P0.5에서 일반 주민 경로로 통합되었고, 언급된 `test_simulation.py`는 P8에서 `test_lights_out.py`로 이름이 바뀌었다.

`mori*`, `snapshot.resident`, `trace`, `tutorial` 참조를 grep으로 집계한 결과(vendor 제외).

| 영역 | 파일 (참조 수) | 내용 |
| --- | --- | --- |
| 3D 장면 | `scene/room.js`(~50), `scene/camera-render.js`(~23), `scene/characters.js`(~15), `diorama-scene.js`(3) | `moriGroup`·`moriBaseY`·`moriPoseKey`·`moriSleeping`·`moriVisit`·`moriRoomId` 등 모리 전용 캐릭터 그룹·포즈·방문 애니메이션 |
| 소품·흔적 | `scene/furniture.js`(5), `scene/state-signature.js`(12) | 책 흔적(`trace`)·튜토리얼 상태에 따른 책 위치, 재렌더 판단 서명 |
| 화면 상태 | `diorama.js`(16), `view/refresh.js`(9), `view/input.js`(2), `panel.js`(2) | `snapshot.resident`·`trace`·`tutorial` 읽기, 책 클릭 처리 |
| 주민 UI | `view/residents.js`(17), `resident-thought.js`(12), `view/layout.js`(2), `view/object-info.js`(2), `view/actions.js`(1), `view/home-conditions.js`(3), `hud-icons.js`(2) | 모리 초상화·요약(`moriSummary`), 모리 전용 생각 풍선 분기 |
| 일지·문자열 | `view/journal.js`(6), `journal-filter.js`(6), `strings.js`(4) | 모리 이름·`mories` 필터 |
| 대시보드 카드 | `lovelace-card.js`(4) | `snapshot.resident` 사용 |
| 테스트 | `test_init.py`(30), `test_simulation.py`(20), `test_residents.py`(18), `test_storage.py`(16), `test_routine.py`(11), 프런트·브라우저 테스트 일부 | 모리 시뮬레이션·튜토리얼·저장 복원 검증 — 대부분 재작성 또는 삭제 대상 |

**P0.5 작업 방향:** 장면 쪽은 모리 전용 그룹을 일반 주민 캐릭터 렌더링(`kind: "mori"`, 이미 `RESIDENT_KINDS`에 존재)으로 흡수하고, 화면 상태는 `snapshot.resident` 대신 `apartment.residents`에서 `id="mori"`를 찾도록 바꾼다. 책 흔적은 `snapshot.traces` 목록으로 일반화한다. 백엔드·프런트 스냅샷 형식이 함께 바뀌므로 한 PR에서 같이 변경해야 한다.

### 14.2 남은 메모 (P8–P11 최종 리뷰, 수용한 항목)

- ~~`water_drink`·`warm_drink`·`cool_drink`는 활동으로 `cook`을 쓰므로 배고픔과 요리 습관에도 반영된다.~~ **해결(P12).**
- ~~온도·습도 성장 표본은 자정 직후 첫 틱(밤의 기후)을 하루의 값으로 쓴다.~~ **해결(P13).**
- ~~`growth`와 `perceive`의 커튼·음악 정의가 조금 다르다.~~ **해결(P13).**

남은 메모 없음.

---

## 15. 최종 권장 방향

**기존 Mixin 런타임 위에 “인식 → 선호 기반 불편 → 자가 대처 → (필요 시) 요청 → 실제 상태로 검증 → 기억” 루프를 얇게 덧대는 것.** 새 엔진을 만들지 않는다. 가장 먼저 P0 → P0.5(모리 통합·저장 형식 재정의) → P1 → P2로 *요청 하나가 진짜로 의미 있게 생기고, 사라지고, 기억되는* 최소 루프를 완성하고, 관계·추억은 그 루프의 결과물로 쌓는다.

설계가 답해야 할 질문에 대한 답:

- **왜 요청하는가?** 자기 선호와 다른 환경이 일정 시간 이상 지속되고, 스스로 해결해 봤지만 부족하며, 그 환경을 바꿀 수 있는 실제 기기와 응답 가능한 사용자가 있을 때. 요청은 욕구를 해결하는 여러 방법 중 하나다.
- **응답이 없으면?** 담요·음료·자리 이동 등 가상 세계의 방법으로 적응하고, 그 방법의 기대값이 올라가 다음엔 덜 부탁한다. 죽거나 벌받지 않는다.
- **같은 환경에서 어떻게 다른 삶을?** 주민별 특성 벡터와 환경 선호, 대처 방법 학습값, 결정적 지터가 같은 입력에서 다른 선택을 만든다.
- **경험이 미래 행동에 어떻게?** 해결된 요청은 `trust`와 추억을, 거절 사유는 `understanding`(사용자 선호)을, 자가 해결은 `independence`를 키우고, 이 값들이 다음 요청 여부·말투·타이밍·장소 선택을 바꾼다.
- **왜 다시 보고 싶은가?** 내가 겪은 비·첫눈·더운 밤을 그도 겪었고, 그 경험이 추억과 회상으로 돌아오며, 몇 주 뒤엔 나를 이해한 듯 행동이 바뀌어 있기 때문이다.
- **왜 Home Assistant여야 하는가?** 환경이 가짜가 아니기 때문이다. 실제 온도·날씨·조명이 감각이 되고, 요청은 실제 기기 상태로 검증되며, 사용자의 현실 결정(난방을 켤지 말지)이 곧 그 존재의 삶에 대한 결정이 된다 — *Shared decisions*.
