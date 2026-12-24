<!-- hass-standards:header:start -->
# HomeLife for Home Assistant

Home Assistant 기기, 날씨, 현지 시간을 반영하는 3D 집 디오라마 겸 생활 시뮬레이션입니다.

[English](README.md) | **한국어**

<!-- hass-standards:badges:start -->
[![Release](https://img.shields.io/github/v/release/eigger/hass-homelife?style=flat)](https://github.com/eigger/hass-homelife/releases)
[![HACS Custom](https://img.shields.io/badge/HACS-Custom-41BDF5?style=flat)](#설치)
[![Home Assistant minimum](https://img.shields.io/badge/HA-%E2%89%A5%202026.9.3-41BDF5?style=flat)](hacs.json)
[![Tests](https://img.shields.io/github/actions/workflow/status/eigger/hass-homelife/tests.yml?branch=main&style=flat&label=Tests)](https://github.com/eigger/hass-homelife/actions/workflows/tests.yml)
[![Validate](https://img.shields.io/github/actions/workflow/status/eigger/hass-homelife/validate.yml?branch=main&style=flat&label=Validate)](https://github.com/eigger/hass-homelife/actions/workflows/validate.yml)
[![License](https://img.shields.io/github/license/eigger/hass-homelife?style=flat)](LICENSE)
[![Downloads](https://img.shields.io/github/downloads/eigger/hass-homelife/latest/total?style=flat&color=41BDF5&label=Downloads)](https://github.com/eigger/hass-homelife/releases)
<!-- hass-standards:badges:end -->
<!-- hass-standards:header:end -->

<p align="center">
  <img src="docs/images/hero.png" width="720" alt="모리와 고양이, 주방에서 요리하는 주민이 보이는 HomeLife 라이브 화면">
  <br>
  <img src="docs/images/demo.gif" width="720" alt="HomeLife 기본 아파트를 한 바퀴 돌려 보는 모습">
</p>

## 설치

<!-- hass-standards:installation:start -->
[![Open your Home Assistant instance and open a repository inside the Home Assistant Community Store.](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=eigger&repository=hass-homelife&category=integration)
<!-- hass-standards:installation:end -->

HomeLife는 **Home Assistant 2026.9.3 이상**에서 사용할 수 있습니다. 사이드바와 대시보드 카드는 관리자 계정으로 이용하세요.

- **마켓플레이스 또는 HACS.** 위 배지로 저장소를 엽니다. 주소로 직접 추가하려면 **설정 → 마켓플레이스 → 링크에서 추가** 또는 **HACS → ⋮ → 사용자 지정 저장소**에서 <https://github.com/eigger/hass-homelife>를 추가합니다. 유형을 묻는 경우 **통합**을 선택한 뒤 HomeLife를 설치합니다. [마켓플레이스 안내](https://contributors.home-assistant.io/marketplace/guides/catalog/#the-link-to-your-repository) · [HACS 안내](https://www.hacs.xyz/docs/faq/custom_repositories/)
- **수동 설치.** `custom_components/homelife` 폴더 전체를 Home Assistant 설정 폴더의 `custom_components` 아래에 복사합니다.

Home Assistant를 재시작하고 **설정 → 기기 및 서비스 → 통합 추가**에서 **HomeLife**를 선택합니다.

첫 설정에서 **튜토리얼**(가구가 배치된 집과 조명 안내) 또는 **최소 구성**(빈 거실과 모리)을 고릅니다. 이후 **편집 → 설정 → 집 초기화**에서 구성을 다시 선택할 수 있습니다. 초기화하면 현재 집의 배치, 주민과 기록, 기기 연결, HomeLife 설정이 삭제됩니다.

기존 설치를 업데이트할 때는 통합 항목을 그대로 사용하세요. `homelife.world`의 기존 데이터는 유지하고 새 필드는 기본값으로 채웁니다. 이전 `homelife.room` 형식은 이전하지 않습니다.

[설치 및 실기기 확인 절차](docs/TESTING-BETA.md)를 참고하세요.

## 빠른 시작

1. 사이드바에서 **HomeLife**를 열고 **라이브** 모드에서 가구가 배치된 3D 기본 집을 살펴보세요. 드래그로 회전하고 휠 또는 두 손가락으로 확대·축소할 수 있습니다. 3D 화면이나 방향 패드에 포커스를 두면 **WASD**로 이동하고 **Q/E** 또는 **←/→**로 회전하며 **↑/↓**로 기울기를 조절할 수 있습니다. 카메라 버튼으로 시점을 전환하고 **자동 벽 자르기**를 켜면 전체 보기에서는 카메라 쪽 외벽만 낮아지고, 방을 선택하면 그 방을 가리는 내벽도 낮아집니다.
2. 실제 조명을 연결하려면 **편집** 모드에서 거실 스탠드나 천장등을 선택하고 Home Assistant 조명 또는 스위치를 연결합니다. **라이브**로 돌아가 조명을 눌러 동작을 확인하세요. 실제 스위치에서 바꾼 상태도 디오라마에 반영됩니다.
3. 거실 조명을 다시 켜고 모리가 책상에서 책을 읽기 시작할 때까지 기다립니다. 패널을 닫은 뒤 연결된 조명을 끕니다. 돌아와 책상이나 독서 의자에 남은 책을 누르면 무슨 일이 있었는지 확인할 수 있습니다.

**생활 일지 → 작품 보관함**에서 주민이 책상에서 완성한 글과 그림을 볼 수 있습니다. 관리자는 작품을 보관하거나 빈 책상에 전시하고 새 작품 자동 전시를 끌 수 있습니다. 일반 보관작은 48점까지 유지하며 전시작과 현재 주민별 첫 작품은 따로 보호합니다.

피아노나 기타가 있으면 주민이 게임이 지어 준 곡을 며칠에 걸쳐 연습하고, 숙련이 오르면 더 긴 곡을 고릅니다. 완성한 곡은 악보 한 장으로 남고(12장까지 따로 보관) 집에서 한 번 들려줍니다. 실제 노래·가사·선율은 쓰지 않으며 스피커로 소리를 내지 않습니다.

주민의 선호 온도는 신선한 실제 방 온도를 경험하며 월별·장기 상한 안에서 천천히 달라집니다. 다른 환경 선호는 초기값을 유지합니다.

## 집 꾸미기와 기기 연결

- **편집** 모드에서는 방, 문, 창문, 조명, 가구를 3D 장면에 추가하거나 재배치할 수 있습니다. 방마다 벽지와 바닥재를 고르고 가구의 색상과 마감을 바꿀 수 있습니다. 일반 가구는 복제와 가장자리 맞춤을 지원하며 편집 세션에서 실행 취소와 다시 실행을 할 수 있습니다.
- **마당**은 **편집**의 방 추가에서 종류를 `마당`으로 골라 바깥쪽 벽에 붙입니다. 집에 하나만 둘 수 있고 밖에 둘 수 있는 가구만 놓습니다. 맑은 낮(5~30°C)에는 주민과 반려동물이 가끔 문으로 나갔다가 들어오고, 비·눈·밤·추위·더위에는 안에 있습니다. 날씨를 연결하지 않은 집은 낮에 사용합니다. 장독대·평상·해먹은 새로 놓을 때 마당에만 놓고(실내에 이미 있는 것은 그대로 씁니다), 화분·진달래 화분·텃밭 상자는 어디에나 놓습니다. 마당에서는 장독 뚜껑을 열고 비 올 때 덮으며, 화분과 텃밭을 돌보고, 계절과 하루 횟수 규칙대로 평상·해먹·진달래를 즐기고, 길고양이를 만납니다. 텃밭 상자가 마당에만 있으면 원예 취미를 마당에서 이어 가며 수확하고, 토양 수분 센서를 연결한 화분과 텃밭은 마당에 나온 주민이 살펴봅니다. 비와 눈은 마당 가구에도 보입니다.
- 행사에만 쓰는 소품(윷판, 명절 상, 돌상·생일상, 선물상자, 김장 매트)은 배치하지 않아도 그날 빈 바닥에 펼쳐지고 끝나면 치워집니다. 전에 배치한 것이 있으면 그것을 씁니다. **편집 → 설정**에서 끌 수 있고, 끈 상태에서 배치한 것도 없으면 그 행사는 열리지 않습니다. 계절 가구는 배치 목록에 쓰는 때가 표시됩니다.
- 가상 방에 Home Assistant 구역을 연결하면 구역 이름을 사용하고 엔티티를 추천받을 수 있습니다. 온도, 열린 창문, 기기 바람, 재생 중인 TV 등 실제 상태가 디오라마에 반영됩니다. **센서**에서 연결한 측정값을 표시하고, **라이브**에서 연결된 오브제를 길게 눌러 Home Assistant 상세 정보를 열 수 있습니다.
- **라이브**에서 제어 가능한 오브제를 누르면 연결된 실제 조명, 스위치, 팬, 가습기, 미디어 플레이어, 커버 또는 잠금장치가 작동할 수 있습니다.
- 로봇청소기를 연결하면 디오라마에서도 문을 지나 여러 방을 청소합니다. **편집**에서 선택하면 청소 시작, 일시정지, 충전대 복귀 버튼을 쓸 수 있습니다.
- 연결한 기기를 **편집**에서 선택하면 지원하는 항목만 조절할 수 있습니다: 조명 밝기·색온도, 냉난방 설정 온도, 커튼·블라인드 위치와 정지, 재생·일시정지와 음량, 풍속, 목표 습도. 직접 조작할 때만 실행되고, 대시보드 카드에는 조작이 없습니다. 문·차고문·대문 덮개는 위치를 조절하지 않습니다.

## 주민과 추억

- 모리는 독서 일과를 따릅니다. **주민** 탭에서 사람, 고양이, 강아지, 로봇 등 최대 8명의 주민을 더할 수 있습니다. 추가 주민은 가구를 피해 문을 지나며, 욕구와 주변 기기 상태에 반응하고 습관과 우정을 쌓습니다. 패널을 닫아도 Home Assistant에서 주민의 일과가 이어집니다.
- 주민들은 소파에 앉아 대화하고, 청소하거나 화분에 물을 주고, 피곤하면 낮잠을 잡니다. 가상의 집안일은 실제 기기를 작동시키지 않습니다. 주민을 선택하면 내 화면에서만 잠시 멈춰 반응합니다. 카드를 닫거나 다른 곳을 누르거나 15초 동안 상호작용이 없으면 일과를 이어갑니다.
- 주민이나 초상화를 선택해 활동과 욕구를 확인하고, 해당 방을 비추거나 주민의 생각을 표시할 수 있습니다. 인사하거나 함께 놀고 고양이와 강아지를 쓰다듬으며 친밀도를 쌓아 보세요.
- 이름이 같은 Home Assistant 구역에는 방이 자동으로 연결됩니다. **편집 → 방 구조**에서는 방별 구역과 센서 개수를 확인하고, 개수를 펼쳐 센서 이름과 현재 값을 볼 수 있습니다. 미연결 방은 목록에서 직접 구역을 선택해 저장할 수 있습니다. **라이브 → 주민 초상화 → 집 상태 물어보기**에서도 연결된 구역과 오브제의 센서 값을 확인할 수 있습니다. 라이브 화면에서는 내일 비 예보와 열린 창문을 주민이 먼저 알려줍니다.
- **편집 → 설정 → 실제 가족 연결**에서 주민을 Home Assistant의 사람(person)과 연결할 수 있어요. 기본은 연결하지 않아요. 연결한 주민은 그 사람이 10분 넘게 집을 비우면 외출하고 돌아오면 귀가해요. 위치와 시각은 표시하거나 저장하지 않지만, 화면을 보는 사람은 주민의 모습으로 부재를 짐작할 수 있어요.
- 주민은 춥거나 덥거나 어둡거나 심심할 때 따뜻함, 시원함, 조명, 햇빛, 음악을 부탁할 수 있어요. **편집 → 오브제 정보 → 주민이 이 기기를 부탁할 수 있음**을 켠 오브제에만 해당해요. 주민은 아무것도 직접 조작하지 않아요. 부탁은 패널에 **대신 해줘**, **내가 할게**, **나중에**, **괜찮아** 버튼과 함께 나타나요. **대신 해줘**는 누를 때만, 내 권한으로 안전한 변경 하나(조명 켜기, 정한 범위 안에서 설정온도 1도, 커튼 열기)를 해 주고, 부탁은 실제로 바뀐 것을 보고 끝나요. 비 예보와 열린 창문 안내는 백엔드가 만들어 모든 브라우저가 같이 보며, 자리를 비운 사이 끝난 일도 알려줘요. 조용한 시간, 하루 횟수, 냉난방 한계, 재실 엔티티는 **편집 → 설정**에서 정해요. 도어락, 경보, 사이렌, 밸브, 카메라, 차고문은 부탁 대상이 될 수 없어요.
- **생활 일지**에서 기록을 필터링하고 습관, 우정, 벽지가 보상인 도전 과제를 살펴볼 수 있습니다. 앨범의 디오라마 사진은 현재 브라우저에 최대 8장까지 저장됩니다.
- **월간 집 소식지**는 현지 시간의 말일에 나오며 대표 작품, 함께한 일, 계절과 기념일을 몇 장면씩 모아 줍니다. 실제 집계 범위를 함께 표시하고 최근 12개월을 보관합니다.

## 날씨, 하늘과 화면 설정

- **편집** 모드에서 Home Assistant 날씨 엔티티를 선택하거나 **자동 선택**을 사용하세요. 정원은 지역의 계절과 비, 눈 같은 날씨를 반영합니다.
- 하늘은 Home Assistant에 설정된 위치와 현재 시각에 맞춰 해, 달, 별의 위치를 표시합니다. 달의 위상이 바뀌고 밤에는 조건에 따라 별자리가 보입니다. 카메라 설정의 **하늘 방향**에서 집을 기준으로 하늘의 방위를 고를 수 있습니다.
- 카메라 설정에서 그래픽 품질(낮음·균형·높음), 초당 프레임 수(15·30·60), 환경음을 조절할 수 있습니다. **감상 모드**에서는 조작 버튼이 숨겨지고 오브제를 눌러도 동작하지 않습니다. 패널이 숨겨지거나 화면 밖에 있으면 렌더링이 멈춥니다.

## 대시보드 카드

HomeLife 통합이 로드되면 카드 모듈이 자동으로 등록됩니다. 브라우저를 새로고침한 뒤 원하는 대시보드를 편집하고, 카드 목록에서 **HomeLife**를 선택하거나 아래 YAML로 수동 카드를 추가하세요.

대시보드 리소스를 YAML로 관리한다면 `lovelace.resources`에 `/homelife_frontend/latest/lovelace-card.js`를 `type: module`로 추가하세요.

```yaml
type: custom:homelife-card
mini: true              # 선택 사항. 작은 카드
quality: balanced       # 선택 사항. 그래픽 품질 (low, balanced, high)
# room: <virtual-room-id>  # 선택 사항. 처음 비출 가상 방
```

관리자용 카드는 기본적으로 읽기 전용입니다. 실시간 디오라마와 주민 활동을 보면서 방을 선택하거나 화면을 회전하고 확대·축소할 수 있습니다.

### 카드에서 기기 조작 (선택 사항)

```yaml
type: custom:homelife-card
controls: true   # 기본값 false
```

- 실제 기기를 연결한 조명·스탠드·가구·창·문을 **탭**하면 켜고 끄거나 열고 닫습니다. **길게 누르면** Home Assistant 상세 화면이 열립니다. 끌기, 휠, 두 손가락 확대는 기기를 건드리지 않습니다. 연결하지 않은 가상 조명과 물건, 주민은 반응하지 않습니다.
- 센서·청소기·냉난방처럼 켜고 끄는 대상이 아닌 기기는 탭하면 상세 화면이 열립니다. 사용할 수 없는 기기에는 명령을 보내지 않습니다.
- **잠금 해제**와 **차고 문·대문·문 열기**는 확인 창에서 한 번 더 눌러야 합니다. 코드가 필요한 잠금장치는 상세 화면을 엽니다.
- 결과는 화면 아래에 잠깐 표시합니다. 몇 초 안에 상태가 바뀌지 않으면 요청을 보냈다고만 알립니다.
- 키보드와 화면 낭독기에서는 Tab으로 기기 버튼 목록을 탐색합니다. 메뉴 키(Shift+F10)는 상세 화면을 엽니다.
- 대시보드에서는 실수로 누를 수 있으니 벽에 둔 태블릿처럼 누구나 만지는 화면에서는 신중하게 켜 주세요.

### 카드의 방별 환경 표시 (선택 사항)

아래 옵션은 카드에만 적용되며 사이드바 패널은 바뀌지 않습니다.

```yaml
type: custom:homelife-card
view: top              # 위에서 보기 고정 (확대·축소와 방 선택은 가능)
climate: auto          # auto, temperature, humidity, co2, off (기본값 off)
show_residents: false  # 화면 아래 주민 목록 숨기기 (기본값 true)
comfort:               # 필요한 항목만 지정. 아래는 기본값
  temperature: [20, 27]  # HA 온도 단위로 작성 (°F 환경의 기본값은 68~80.6)
  humidity: [30, 60]
  co2: 1000
  pm25: 35
```

실내 방마다 러그에 측정값을 표시합니다. `auto`에서는 쾌적 범위를 벗어난 방의 바닥에 색이 돌고, 가장 많이 벗어난 문제에 맞춰 눈·열기·물방울·먼지·연무가 천천히 움직이며 문제인 값에 색이 붙습니다. 값이 범위 안으로 조금 더 들어와야 경고가 사라집니다. 나머지 모드는 한 가지 값만 보여주고 그 값이 있는 모든 방을 연속 색으로 칠합니다. 측정값이 없는 방과 마당에는 아무것도 표시하지 않습니다. 방의 온도조절기·온도계·에어컨·공기청정기·가습기·선풍기·서큘레이터에 연결한 센서는 이름과 상관없이 먼저 쓰고, 다른 오브제나 창·문에 연결한 센서는 읽지 않습니다. 연결한 센서가 없으면 그 방 구역 센서 중 그럴듯한 값의 중앙값을 쓰되, 냉장고·냉동고·CPU·수온·실외·오븐처럼 방 공기가 아닌 이름의 센서는 제외합니다. 24시간 넘게 갱신되지 않은 값은 무시하고, 가운데 두 값의 차이가 크면(예: 5°C 초과) 그 항목은 표시하지 않습니다.

## 관리자용 MCP 진단

1. **설정 → 기기 및 서비스 → HomeLife → 구성**에서 **관리자용 LLM 및 MCP 진단 허용**을 켭니다. 기본값은 꺼짐입니다.
2. HA의 [Model Context Protocol Server](https://www.home-assistant.io/integrations/mcp_server/) 통합을 추가하고 MCP 클라이언트에서 `https://<HA 호스트>/api/mcp/homelife`에 활성 관리자 계정으로 로그인합니다.
3. `get_diagnostics`를 인자 없이 호출합니다. 첫 정상 틱 전에는 `data.ready`가 `false`입니다. 조회로 시간이 진행되지는 않습니다.
4. 준비되면 `get_world`에서 ID를 찾아 `get_resident`, `get_relationships`, `get_events`, `get_memories`, `get_bindings`로 조회합니다. 같은 시점의 정보를 보려면 응답의 `revision`을 다음 호출에 전달합니다. `revision_changed`가 나오면 첫 페이지부터 다시 조회합니다. [도구와 인자](docs/MCP-DESIGN.md#4-도구-계약)
5. `explain_behavior`에 `resident_id`를 전달하면 최근 결정 근거를 확인할 수 있습니다. 이전 결정을 다시 보려면 응답에서 받은 `decision_id`도 전달합니다. 주민별 최근 8회만 보관합니다.
6. `get_occupancy`로 좌석과 공 예약을 확인하고 `validate_world`로 사라진 목표, 점유 충돌, 만료된 예약을 찾습니다. 두 도구 모두 `room_id`로 방을 지정할 수 있습니다.
7. `create_clone`으로 본인 전용 테스트 복제본을 만듭니다. 기존 복제본은 교체되고 새 복제본은 5분 후 만료됩니다. 반환된 `clone_id`와 함께 `set_needs`에 주민 ID와 `needs`(예시 `{"energy":10}`)를 전달하거나 `trigger_event`에 방 ID와 `kind`(`rainbow` 또는 `parcel`)를 전달합니다. `inspect_clone`으로 변경을 확인합니다. 복제본은 원본 틱에 고정되며 실제 집에 영향을 주지 않습니다.
9. `get_daily_summary`로 현재 활동과 최근 24시간 동안 보존된 일지·기억의 종류별 건수를 확인합니다. `resident_id`를 지정하면 한 주민만 조회합니다. 기록이 부족하면 집계가 불완전할 수 있습니다.
10. 선택 사항으로 진단과 함께 **관리자용 가상 상호작용 허용**을 켭니다. `preview_greeting`에는 주민 ID를, `preview_ball_throw`에는 방 ID와 정수 백분율 좌표 `x`, `y`를 전달합니다. 둘 다 최신 `revision`이 필요합니다. **HomeLife → 구성**을 다시 열고 대상을 확인한 뒤 선택하고 저장하면 한 번 실행됩니다. 비워 두면 실행하지 않습니다. 마지막 요청만 다음 틱, 월드 변경 또는 60초 경과 중 가장 이른 시점까지 유효합니다. 기기는 제어하지 않습니다.
8. 같은 복제본에서 `simulate`에 `clone_id`, `resident_id`, `seed`(예시 `7`), `weather`(예시 `rainy`)를 전달합니다. 날씨만 `sunny`로 바꿔 하루 96회 기본 일과의 `activity_counts`를 비교합니다. 실행 한도를 초과하거나 취소하면 해당 복제본이 폐기됩니다.

HA 2026.9.3에서는 읽기 전용 주석이 표시되지 않습니다. 2026.10.4에서는 주석을 제공합니다. 공용 `/api/mcp`에서는 선택한 API에 따라 도구 이름에 접두어가 붙거나 다른 도구가 함께 표시될 수 있습니다. 진단을 끄면 기존 연결의 호출도 거부됩니다.

## 개발

- [게임 설계와 구현 구조](docs/GAME-DESIGN.md) · [저장소 표준과 검증](STANDARDS.md)
- Node.js 22 환경에서 `npm ci`와 `npm test`로 프런트엔드 단위 테스트를 실행합니다. 브라우저 테스트는 `npx playwright install chromium` 실행 후 `npm run test:browser`로 실행합니다.
- 백엔드 테스트는 `pytest tests/components/homelife/ -v`로, Python 린트는 `ruff check custom_components tests`로 실행합니다.
- 3D 렌더링에는 [three.js (MIT)](custom_components/homelife/frontend/vendor/LICENSE-THREE.txt)를 사용하며, 모든 3D 가구·주민·소품 모델은 Three.js 기반 프로시저럴 방식으로 자체 제작되었습니다.

<!-- hass-standards:support:start -->
## 지원

- [Issues](https://github.com/eigger/hass-homelife/issues): 버그를 신고하거나 기능을 요청하세요.
<!-- hass-standards:support:end -->

<!-- hass-standards:related-projects:start -->
<!-- hass-standards:related-projects:end -->

<!-- hass-standards:license:start -->
## 라이선스

[MIT License](LICENSE) 라이선스로 배포됩니다.
<!-- hass-standards:license:end -->
