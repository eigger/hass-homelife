# HomeLife 게임 설계

HomeLife는 Home Assistant에 연결된 3D 생활 시뮬레이션이다. 플레이어는 가구와 기기 연결을 바꿔 환경을 만들고, 주민의 행동과 방에 남은 흔적을 통해 그 영향을 발견한다. 설치와 조작 방법은 [한국어 README](../README.ko.md)를 참고한다.

주민이 사용할 신규 가구와 소품, 구현 순서와 검증 방법은 [주민 상호작용 오브제 로드맵](OBJECT-INTERACTION-ROADMAP.md)에 정리했다.

## 공간과 기기

- 한 통합 인스턴스가 집 하나를 관리한다. 집에는 방, 연결 통로, 창문, 조명, 가구, 주민이 있으며 오브제 배치는 방을 기준으로 저장한다. 새 집은 가구가 놓인 기본 평면도로 시작한다.
- 가상 방에 기존 구역 연결이 없고 이름이 일치하는 Home Assistant 구역이 하나면 자동으로 연결한다. 일치 항목이 없거나 여러 개면 사용자가 구역을 지정한다. 구역은 엔티티를 추천하고 주민에게 센서 값을 보여주는 데 쓰이며, 실제 기기 제어는 각 오브제에 연결한 엔티티를 사용한다.
- 라이브 화면의 명시적인 조작은 지원되는 실제 기기를 제어한다. 주민의 행동 규칙은 연결된 기기의 상태를 입력으로 사용한다.
- 날씨 엔티티는 강수와 구름 등 바깥 조건을 제공한다. 계절은 Home Assistant의 현지 날짜와 반구를 따르며, 브라우저는 현재 시각과 Home Assistant 위치로 달·별의 위치를 계산한다. 태양은 `sun.sun`의 고도와 방위각을 우선 사용하고, 해당 값이 없으면 시각과 위치로 계산한다. 태양과 달의 위치는 장면 조명에도 반영된다.

## 주민과 기록

- 모리는 첫 주민이며 다른 주민과 같은 규칙으로 산다. 조명 연결 전에는 다른 주민처럼 산다. 램프를 연결해 조명 확인 단계(켜기, 실제 스위치로 끄기)가 진행되는 동안에만 침실 책상에서 책을 읽고 욕구가 줄지 않는다. 마지막 단계에서 실제 스위치로 불을 끄면 소등 반응이 한 번 실행되고, 이후 모리도 일반 주민 루프에 합류한다. 소등 반응은 책상이나 책장에서 읽던 모든 주민에게 적용된다. 피곤하면 책을 두고 잠들고, 의자나 소파가 있으면 그리로 옮겨 계속 읽으며, 없으면 책을 두고 쉰다. 플레이어는 책이 놓인 자리에서 소등 당시의 행동 이유를 확인한다.
- 추가 주민은 하루 중 시각과 에너지·포만감·즐거움에 따라 다음 활동을 정한다. 사용할 가구를 고르고, 브라우저에서 문과 가구 배치를 기준으로 이동을 표현한다. 함께 보낸 시간과 반복한 활동은 관계와 습관에 반영된다.
- 주민마다 성향(`traits`: 사교성·활동성·민감도·독립성·호기심)과 환경 선호(`preferences`: 적정 온도와 허용 폭, 독서할 때의 밝기 등)가 있다. 성격 프리셋과 종류(고양이·강아지는 따뜻한 쪽, 로봇은 온도에 둔감, 모리는 호기심이 높음), 주민 ID 기반의 작은 편차에서 유도하므로 같은 입력이면 항상 같다. 평균적인 사람의 쾌적 범위는 기존과 비슷한 19~27°C다.
- 방의 온도가 선호 범위를 벗어나면 불편도(`discomfort`: 춥다·덥다·어두워 책을 못 읽는다)가 거리와 민감도, 지속 시간에 따라 쌓이고, 해소되면 빠르게 줄어든다. 유효한 측정값만 반영하며 추정·가상 출처나 오래된 값은 가중치를 낮추고 무효한 값은 불편으로 치지 않는다. 방에 연결한 온도 센서가 없으면 그 방의 Home Assistant 구역 센서를 쓴다. 불편이 일정 수준을 넘으면 주민은 성향에 맞는 방법을 스스로 고른다. 추울 때는 담요, 따뜻한 음료, 더 따뜻한 방으로 이동, 침대, 웅크리기이고 더울 때는 시원한 음료, 더 시원한 방으로 이동, 에어컨 앞, 쉬기다. 어두운 방에서 읽고 싶을 때는 밝은 방으로 옮기거나 독서를 멈춘다. 같은 환경에서도 주민마다 다른 방법을 고를 수 있다. 안내 중인 모리는 이 규칙을 적용받지 않는다. 불편도와 `comfort` 욕구, 기분(`mood`)은 저장되며, 앱이 꺼진 동안은 불편이 사라지고 편안함이 중립으로 돌아간다.
- Home Assistant가 실행 중이면 브라우저를 닫아도 시뮬레이션이 이어진다. Home Assistant 자체가 중지된 동안 조명 확인 중인 모리의 욕구는 멈추고, 다른 주민의 욕구는 최대 7일을 기기 상태 없이 계산해 복구한다. 시작 시에는 조명의 현재 상태를 읽으며, 소등 반응은 실행 중 침실이 밝은 상태에서 어두운 상태로 바뀌는 이벤트에 적용된다.
- 집 배치, 기기 연결, 주민, 일지, 추억, 해금한 벽지는 Home Assistant 저장소에 남는다. 디오라마 사진은 촬영한 브라우저의 로컬 저장소에 남는다.

## 주민의 부탁

주민은 불편이 계속되고 스스로 해결하지 못할 때 환경 변화를 부탁한다. 부탁은 알림이 아니라 패널(읽기 전용으로 대시보드 카드)에만 나타나고, 주민은 어떤 기기도 직접 조작하지 않는다.

- **대상:** 사용자가 오브제마다 켠 `apartment.requestable`만 해당한다. `light`, 조명 용도의 `switch`, `climate`, `cover`(창문), `media_player`, `fan`만 켤 수 있고, `lock`, `alarm_control_panel`, `siren`, `valve`, `camera`와 차고·대문·문 덮개는 영구 제외한다. 안전 규칙은 [`safety.py`](../custom_components/homelife/safety.py)에 있다.
- **종류:** `heat`, `cool`, `light_up`, `light_down`, `sunlight`, `music`. 판단은 [`requests_rules.py`](../custom_components/homelife/requests_rules.py)(순수 함수), 상태 기계는 [`room_requests.py`](../custom_components/homelife/room_requests.py)가 맡는다.
- **조건:** 불편도 25 이상이 최소 지속 시간(온도 20분, 어두움 3분, 나머지 15분)을 넘고, 스스로 대처하는 방법이 이미 소진되었으며(욕구형은 해당 없음), 잠들지 않았고, 센서 값이 실측이며 최신이고, 연결된 기기가 사용할 수 있고 목적이 아직 이루어지지 않았을 때만 생긴다. 조용한 시간(기본 23:00–08:00), 하루 한도(기본 3회, 주민당 1회), 같은 종류 3시간 쿨다운, 같은 종류·같은 주민의 동시 요청 금지, 선택한 재실 엔티티가 비었을 때도 막는다.
- **점수:** 불편도/100 × (1 − 독립성) × 수락 기대(기본 0.6) × 관계 계수. 0.1 이상이면 후보이고, 결정적 해시로 선택한다. 말투는 사교성과 독립성으로 `direct`/`hesitant`를 고른다.
- **생명 주기:** `pending`(45분) → `accepted`(검증 20분, 기후는 40분) / `deferred`(30분·1시간·오늘 밤) / `declined`. 목적 술어(온도 +1°C, 조명 켜짐, 커튼 열림, 재생 중 등)가 참이 되면 `resolved`, 시간이 지나면 `expired`, 주민이 없어지거나 불편이 사라지면 `cancelled`. 거절하면 불이익 없이 다른 대처를 다시 고른다.
- **응답:** 웹소켓 `respond_request`(관리자 전용)로 응답하고 응답자 ID를 저장한다. 설정은 `request_settings`, `set_request_settings`, `set_requestable`로 바꾼다.
- **대신 해줘(`accept_apply`):** 사용자가 고르면 서버가 요청에 기록된 엔티티에 **안전한 단일 동작 하나**만 사용자 컨텍스트로 실행한다([`requests_apply.py`](../custom_components/homelife/requests_apply.py)). `light_up`은 `light/switch.turn_on`, `light_down`은 `light.turn_on`(밝기를 현재의 약 40%, 최소 10%로) 또는 밝기 미지원 시 `turn_off`, `heat`/`cool`은 `climate.set_temperature`(현재 설정온도 ±1°C, 단일 설정온도만, `hvac_mode`는 바꾸지 않음), `cool`(선풍기)은 `fan.turn_on`, `sunlight`는 `cover.open_cover`, `music`은 일시정지·대기 중이며 재생할 것이 있을 때만 `media_player.media_play`. 실행 직전에 요청 상태, 오브제의 같은 엔티티 연결, 옵트인, 제외 도메인, 가용성, 지원 기능, 냉난방 범위(`climate_min`/`climate_max`, 기본 18–26°C, 설정에서 변경)를 다시 검사하고 하나라도 어긋나면 `apply_*` 오류로 거절한다. 호출이 실패하면 요청은 그대로 두고 카드에 오류를 보여준다. 요청은 `accepted`가 되어도 목적 술어가 참일 때만 `resolved`가 된다. 카드는 서버가 `can_apply`로 알린 경우에만 이 버튼을 보여준다.
- **내가 없는 동안:** 사용자별 마지막 확인 시각(`last_seen`)을 저장하고, 패널을 열 때(`away_summary`) 그 뒤 만료·저절로 해결·취소된 요청을 최대 5개 부드러운 문장으로 보여준다. 닫을 수 있다.
- **욕구 타이머:** 조명 낮춤·햇빛·음악 욕구의 시작 시각은 주민(`desire_since`)에 저장되어 재시작 뒤에도 이어진다.
- **적응 학습(P4):** 모든 학습은 느리고 한계가 있으며 결정적이다. 관계 값은 건드리지 않는다.
  - 대처 값(`coping_value`, 기본 0.5): 에피소드가 끝나면 EMA(α 0.2)로 갱신한다. 선택 뒤 30분 안에 요청 없이 풀리면 1.0, 더 늦게 풀리면 0.5, 요청까지 갔으면 0.3, 할 수 없어 포기했으면 0.0. 점수에 이미 들어 있어 이 집에서 통한 방법을 더 고른다.
  - 수락 기대(`expected_accept`, 기본 0.6, 하한 0.1): 수락·실행 후 검증 1.0, 수락했지만 만료 0.5, "지금은 아님" 0.35, 이유 없는 거절 0.25(α 0.25), 응답 없는 만료 0.4(α 0.05). 냉난방에 대한 "이대로가 좋아"는 기대를 낮추지 않고 집의 취향으로 배운다(냉난방 외 종류는 0.0 쪽).
  - 집의 취향([`household.py`](../custom_components/homelife/household.py)): 냉난방 "이대로가 좋아" 거절 당시 온도와, 사용자 컨텍스트가 있는 `climate` 상태 변화의 설정온도를 관찰만 해서(서비스 호출 없음) 축별 평균·횟수를 쌓는다. 반감기 30일로 옅어지고, 유효 관찰 3회 이상이며 현재 온도가 평균에서 1°C 안쪽(추운 쪽은 이상, 더운 쪽은 이하)이면 새 게이트 `household_prefers`로 요청 없이 스스로 대처한다.
  - 독립성: 요청 없이 20분 넘게 스스로 해결한 에피소드마다 +0.005(상한 기본값+0.2), 사용자를 통해 검증된 요청마다 −0.002(하한 기본값−0.1).
  - 눈에 보이는 적응: 이 때문에 스스로 대처하는 주민은 하루 한 번까지 "요즘은 담요가 익숙해." 같은 알림(`adapted`)을 남긴다. 주민 카드에는 숫자 없이 "배운 것"과 "~ 부탁은 줄었어요"를 한두 줄로 보여준다.

## 주민과 센서 데이터

주민 카드의 **집 상태 물어보기**는 방에 연결된 Home Assistant 구역과 오브제의 측정값을 보여준다. 라이브 화면에서는 주민이 내일 비 예보와 열린 창문을 먼저 알려주는데, 이 안내(`notices`)는 브라우저가 아니라 백엔드가 만든다.

### 데이터 선택

- 구역을 연결한 방은 그 구역의 활성 `sensor`, `binary_sensor`, `climate` 데이터를 참조한다. 엔티티의 구역을 우선하고, 없으면 기기의 구역을 사용한다. 구역이 없는 센서는 가구나 창문에 직접 연결할 수 있다.
- 방의 온습도 요약은 유효한 값 중 오브제에 직접 연결한 센서를 우선하고, 같은 우선순위에서는 정해진 순서로 선택한다. 아래 목록에서 개별 출처와 전체 값을 확인할 수 있다.
- 측정값은 방, 엔티티, 센서 유형, 값, 단위와 상태 시각을 함께 전달한다. `device_class`를 사용해 창문·문 등의 열림과 닫힘을 표시한다. 다른 센서도 이름·값·단위와 함께 주민 카드에 표시한다. 알 수 없거나 사용할 수 없는 값은 포맷에 반영한다. [센서 유형](https://www.home-assistant.io/integrations/sensor/) · [이진 센서 유형](https://www.home-assistant.io/integrations/binary_sensor/)
- 예보는 기존 날씨 소스에서 `weather.get_forecasts`로 받아 잠시 캐시한다. Home Assistant의 현지 날짜로 내일 항목을 찾아 사용한다. 일간 예보가 없으면 지원되는 시간별 예보에서 내일에 해당하는 항목만 사용한다. 소스 변경 시 기존 캐시를 무효화한다. [Home Assistant 예보 조회](https://www.home-assistant.io/actions/weather.get_forecasts/)

### 주민에게 보이는 내용

| 센서 또는 상태 | 주민 대화 예시 |
| --- | --- |
| 온도·습도 | “거실은 18.5°C이고 습도는 43%예요. 조금 춥지 않아요?” |
| CO₂·미세먼지·조도 | “서재 CO₂ 센서 · 1,200 ppm” |
| 문·창문과 현재 날씨 | “밖에 비가 오고 주방 창문이 열려 있어요. 창문을 확인해 볼까요?” |
| 내일 예보 | “내일 비 예보가 있어요. 나갈 때 우산 챙겨요.” |
| 전력·배터리·기타 센서 | “주방 플러그 · 120 W” |

주민 카드는 주민이 있는 방을 먼저 보여주고, 다른 방과 집 전체의 값도 선택할 수 있게 한다. 센서 이름이나 안내를 누르면 해당 엔티티의 상세 화면을 연다. 안내는 백엔드가 저장해 모든 브라우저에 같은 목록을 보내고 `dismiss_notice`(관리자)로 닫는다. 예보 안내는 대상 날짜별로 한 번, 열린 창문 안내는 창문이 열린 한 번의 사이에 한 번만 만들고(30초 안에 다시 열면 같은 사이로 본다) 창문이 닫히면 사라진다. 안내는 알림일 뿐 응답이 필요 없다. 실제 기기 제어는 기존 라이브 화면에서 사용자가 실행한다.

### 주민의 성격

차분한 주민은 책상과 책장을, 활발한 주민은 놀이 공간을, 사교적인 주민은 소파나 식탁을 선호한다. 창문 안내는 그 방의 깨어 있는 주민(id 순)이 우선하며 없으면 깨어 있는 사교적인 주민이 다른 방의 상황도 알려준다. 내일 비 예보는 깨어 있는 활발한 주민(id 순 첫 번째)이 말하고, 없으면 이름 없는 주민의 말로 보인다.

## 구현 구조

| 역할 | 구현 |
| --- | --- |
| 통합 생명주기 | [`__init__.py`](../custom_components/homelife/__init__.py)가 설정 항목을 로드할 때 저장된 집을 복원하고, 관리자 전용 사이드바와 버전별·최신(`/homelife_frontend/latest`) 정적 경로를 등록한다. |
| Home Assistant 연결 | [`websocket.py`](../custom_components/homelife/websocket.py)가 관리자 권한을 검사하고 조회·구독·편집·조작 요청을 처리한다. [`room_lighting.py`](../custom_components/homelife/room_lighting.py)가 엔티티·날씨 상태를 구독하고 사용자 컨텍스트로 기기 서비스를 호출하며, [`room_editing.py`](../custom_components/homelife/room_editing.py)가 공간·가구·개구부·조명 편집 명령을 처리한다. |
| 세계와 시뮬레이션 | [`apartment.py`](../custom_components/homelife/apartment.py)가 공간과 주민 데이터를 정의한다. [`room.py`](../custom_components/homelife/room.py)가 타이머를 관리하고 [`room_residents.py`](../custom_components/homelife/room_residents.py), [`room_snapshot.py`](../custom_components/homelife/room_snapshot.py), [`feelings.py`](../custom_components/homelife/feelings.py), [`routine.py`](../custom_components/homelife/routine.py)의 규칙을 적용한다. |
| 저장과 복원 | [`room_storage.py`](../custom_components/homelife/room_storage.py)가 `homelife.world` 저장소를 읽고 쓴다. 마이그레이션과 백업은 없다(개발 단계, 단일 사용자). 저장 데이터가 없거나 이전 `homelife.room` 데이터만 있으면 이전 파일을 읽지 않고 새 집과 모리로 시작한다. 저장소 읽기 오류는 재시도하며, 지원하지 않는 버전이나 복원할 수 없는 월드가 감지되면 원본을 덮어쓰지 않고 설정을 중단한다. JSON 자체가 손상된 경우 Home Assistant가 파일을 별도로 보존하고 새로 시작할 수 있다. 새 필드가 없는 주민은 기본값으로 채운다. 안내 진행 상태(`onboarding`)와 책 흔적(`traces`)도 함께 저장한다. 튜토리얼 상태 기계는 [`room_onboarding.py`](../custom_components/homelife/room_onboarding.py)가 맡는다. |
| 화면과 렌더링 | [`panel.js`](../custom_components/homelife/frontend/panel.js)가 HA 사이드바 패널을 호스팅하고 [`diorama.js`](../custom_components/homelife/frontend/diorama.js), [`view/`](../custom_components/homelife/frontend/view), [`loading-progress.js`](../custom_components/homelife/frontend/loading-progress.js)가 라이브·편집 UI와 로딩 진행 표시를 제공한다. [`diorama-scene.js`](../custom_components/homelife/frontend/diorama-scene.js), [`diorama-materials.js`](../custom_components/homelife/frontend/diorama-materials.js), [`scene/`](../custom_components/homelife/frontend/scene)가 Three.js 장면을 구성하며, 가구([`furniture-models.js`](../custom_components/homelife/frontend/scene/furniture-models.js))와 주민([`character-models.js`](../custom_components/homelife/frontend/scene/character-models.js)) 모델은 모두 Three.js 기반 프로시저럴 방식으로 자체 제작된다. 관리자 전용 [대시보드 카드](../custom_components/homelife/frontend/lovelace-card.js)도 같은 렌더러와 읽기 전용 구독을 사용한다. |
