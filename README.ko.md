<!-- hass-standards:header:start -->
# HomeLife for Home Assistant

실제 Home Assistant 조명에 반응하는 방 생활 시뮬레이션입니다.

[English](README.md) | **한국어**

<!-- hass-standards:badges:start -->
[![HACS Custom](https://img.shields.io/badge/HACS-Custom-41BDF5?style=flat)](#installation)
[![Home Assistant minimum](https://img.shields.io/badge/HA-%E2%89%A5%202026.9.3-41BDF5?style=flat)](hacs.json)
[![Tests](https://img.shields.io/github/actions/workflow/status/eigger/hass-homelife/tests.yml?branch=main&style=flat&label=Tests)](https://github.com/eigger/hass-homelife/actions/workflows/tests.yml)
[![Validate](https://img.shields.io/github/actions/workflow/status/eigger/hass-homelife/validate.yml?branch=main&style=flat&label=Validate)](https://github.com/eigger/hass-homelife/actions/workflows/validate.yml)
[![License](https://img.shields.io/github/license/eigger/hass-homelife?style=flat)](LICENSE)
[![Downloads](https://img.shields.io/github/downloads/eigger/hass-homelife/latest/total?style=flat&color=41BDF5&label=Downloads)](https://github.com/eigger/hass-homelife/releases)
<!-- hass-standards:badges:end -->
<!-- hass-standards:header:end -->

## 설치

<!-- hass-standards:installation:start -->
[![Open your Home Assistant instance and open a repository inside the Home Assistant Community Store.](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=eigger&repository=hass-homelife&category=integration)
<!-- hass-standards:installation:end -->

1. 이 폴더의 `custom_components/homelife`를 Home Assistant 설정 폴더 아래의 `custom_components/homelife`로 복사합니다. Home Assistant 2026.9.3 이상을 사용합니다.
2. Home Assistant를 다시 시작하고 **설정 → 기기 및 서비스 → 통합 추가 → HomeLife**를 엽니다.
3. 관리자 계정으로 사이드바의 **HomeLife**를 열면 전체 화면 **라이브** 모드의 3D 디오라마가 바로 나타납니다. 오른쪽 상단의 **편집** 모드로 전환해 침실을 선택하고 책상 스탠드에 조명을 연결한 뒤, **라이브** 모드에서 3D 스탠드·천장등을 1클릭으로 켜고 실제 스위치로 꺼서 양방향 연동을 확인합니다.
4. 다시 조명을 켜면 약 45초 뒤 모리가 책상으로 갑니다. 모리가 읽을 때 화면을 나가 실제 스위치로 조명을 끈 뒤 돌아와 반짝이는 3D 책(또는 **책 살펴보기**)을 눌러 보세요.

이 저장소에서 수동 설치할 수 있습니다. HACS ZIP 설치에는 게시된 릴리스가 필요합니다.

## 3D 디오라마 집 관리와 배치

방을 확대해 볼 때 **자동 벽 자르기**는 회전하는 카메라와 방 사이의 벽을 낮춥니다. 카메라 버튼으로 끌 수 있으며 편집 모드에서는 배치와 선택을 위해 벽이 원래 높이로 표시됩니다.

부드러운 접지 그림자와 따뜻한 반사광, 질감이 있는 소재가 디오라마에 깊이를 더합니다. 장면 조명은 날씨와 연결된 Home Assistant 조명에 계속 반응합니다.

선택한 주민의 현재 욕구, 쾌적함과 활동에 따른 생각 말풍선을 볼 수 있습니다. **주민 생각**으로 켜거나 끌 수 있으며 감상 모드에서는 숨겨집니다.

추가 주민은 선택한 가구 근처에서 앉기, 잠자기, 독서, 요리, 놀이 등의 활동 자세를 취합니다. 애니메이션은 기기의 동작 줄이기 설정을 따릅니다.

추가 주민은 현지 시간과 에너지, 포만감, 즐거움에 따라 일과를 보내고 활동할 가구를 선택합니다. Home Assistant 기기는 제어하지 않습니다. 라이브 주민 카드에서 욕구를 확인할 수 있으며 재시작 후에도 유지되고 오프라인 시간은 최대 7일까지 반영됩니다. 모리의 기존 독서 일과는 그대로 유지됩니다.

휴대전화와 월패드에서는 **편집 도구**로 하단 편집 패널을 펼치거나 접을 수 있습니다. 드래그로 회전하고 핀치 또는 확대·축소 버튼으로 화면 크기를 조절합니다. 라이브 모드의 **감상 모드**는 장면의 컨트롤을 숨기고 오브제 탭을 무시하며, **감상 모드 종료**로 되돌릴 수 있습니다.

HomeLife는 상단의 **라이브 / 편집** 모드로 나뉜 하나의 인터랙티브 3D 미니어처 디오라마에서 집 전체를 조작하고 관리합니다. **라이브** 모드는 편집 패널과 선택 테두리 없이 날씨·모리 상태 배지·카메라 버튼만 남긴 전체 폭 화면으로, 3D 천장등이나 책상 스탠드를 1클릭해 Home Assistant 조명을 바로 켜고 끄며 HA에서 바뀐 조명·밝기·색상 상태도 실시간으로 반영됩니다. 드래그 360° 회전, 휠·핀치 확대/축소, **위에서 보기 / 정면 보기**, 방 더블클릭 줌인을 지원하며, 벽체에 뚫린 3D 창문 구멍 너머로 실제 마당과 하늘이 그대로 보입니다. **편집** 모드로 전환하면 사이드바와 배치 도구가 열려 3D 미리보기와 함께 방·오브제·창문·문·날씨 소스를 자유롭게 추가·이동·삭제할 수 있습니다.

끝방을 다른 벽으로 옮기려면 **방 옮기기**를 누르세요. 붙일 방과 벽, 위치를 조절하면 3D 공간에 반투명 방과 출입문 미리보기가 실시간으로 표시됩니다. **적용**을 누르면 방과 출입문, 가구, 조명이 함께 저장됩니다. 침실 준비를 마치면 모리는 쉬는 동안 문을 지나 옆방에 잠깐 들렀다가 돌아옵니다.

3D 장면 속 천장등, 스탠드, 가구, 창문, 문 등 모든 오브제는 편집 모드에서 공통 메뉴(**이동 / 90° 회전 / 이름 변경 / 삭제**)로 통일해 편집할 수 있습니다. 편집 중에는 조명을 눌러도 켜고 꺼지지 않으며 탭 깜빡임 없이 바로 선택·이동할 수 있고, 창문과 문도 3D 벽체 슬롯 위로 바로 옮길 수 있습니다.

각 오브제 인스펙터의 **Home Assistant 기기/센서 연결** 카드에서는 도메인(`light`, `switch`, `sensor`, `binary_sensor`, `climate`, `fan`, `media_player`, `cover`, `lock`, `humidifier`, `vacuum`)별로 실제 엔티티를 연결할 수 있습니다. 연결된 창문·문 열림, 에어컨·공기청정기 바람, TV 화면 빛 등의 3D 효과가 실시간으로 나타나고, 라이브 모드 상단의 **센서** 버튼으로 실시간 센서 오버레이를 켜 둘 수 있습니다.

주민들은 방 온도와 바깥 날씨에 반응해 집 안 가구를 스스로 오가며 사용하고, 행동 기록은 라이브 모드의 **생활 일지** 서랍에 남습니다. 편집 모드의 **주민** 탭에서는 사람(캐주얼·홈웨어), 고양이, 강아지, 미니 로봇, 모리 등 최대 8명의 추가 주민을 자유롭게 추가·수정·삭제할 수 있습니다.

기존 HomeLife 사용자는 업데이트 후에도 침실, 스탠드, 독서 의자, 가구, 책 흔적을 그대로 유지한 채 3D 디오라마로 이어집니다.
라이브 모드에서 주민을 선택하면 현재 방, 활동과 사용 가능한 방 온도를 볼 수 있습니다. **주민의 방 보기**로 카메라를 해당 방으로 이동할 수 있으며, 화면 속 주민을 클릭해도 선택됩니다.

편집 모드에서 선택한 가구를 복제하여 배치하거나 현재 세션의 가구 이동을 실행 취소하고 다시 실행할 수 있습니다. 다른 곳에서 가구가 변경되었다면 이동이 거부됩니다.

## 창밖 날씨

디오라마는 Home Assistant의 [날씨 엔티티](https://www.home-assistant.io/integrations/weather/)에서 현재 상태를 읽어 햇살과 구름, 잔잔한 비와 웅덩이 물결, 흩날리며 쌓이는 눈, 흐린 하늘, 맑은 밤의 별과 반딧불이, 야간·우천 시 켜지는 현관 벽등을 표현합니다. **Home Assistant 날씨**에서 사용할 엔티티를 선택하면 집에 저장됩니다. **자동 선택**은 사용 가능한 첫 날씨 엔티티를 사용합니다. 날씨 정보가 없으면 기본 조명으로 표시합니다.

## 게임 설계

HomeLife는 실제 집의 날씨와 상태를 반영하는 생활 시뮬레이션이다. 플레이어는 가상 공간을 꾸미고 오브제를 Home Assistant 기기에 연결한다. 주민은 그 환경에서 자기 방식대로 생활하고, 반복한 행동을 통해 습관을 들인다.

게임 이름은 **HomeLife**, 저장소와 작업 폴더 이름은 **`hass-homelife`**다.

[게임 설계](GAME-DESIGN.md)에 첫 버전의 화면 전환, 주민 행동 규칙, 구현 방향을 정리한다. [첫 버전 화면 시안](V1-DRAFT.md)에서 플레이 흐름 예시를 볼 수 있다.

개발과 저장소 운영은 [`hass-repo-standards`](https://github.com/eigger/hass-repo-standards)를 따르고, Home Assistant 사이드바 구현은 [`ble_esl`](https://github.com/eigger/hass-ble-esl)의 ESL Manager를 참고한다.

## 첫 버전 범위

Home Assistant 사이드바의 **HomeLife** 메뉴에서 꾸며진 방 하나와 주민 한 명으로 시작한다. 플레이어는 실제 조명 하나를 연결하고 독서 의자 하나를 옮긴다. 화면을 닫아둔 동안에도 주민은 조명 변화에 반응하고, 다시 열면 책이 놓인 자리에서 그 흔적을 발견한다.

주민은 방에서 살아가는 캐릭터를 뜻한다. 사람이나 작은 몬스터 등 다양한 모습이 가능하다.

1. **조명 연결** — 튜토리얼에서 내 Home Assistant의 조명 목록을 열어 하나를 고르고, 방의 스탠드에 연결한다. 게임에서 스탠드를 켜고 끄면 실제 조명이 반응하고, 현실에서 조명을 켜고 끄면 게임 속 스탠드에도 반영된다.
2. **의자 배치** — **집 평면도**에서 독서 의자를 옮기고 **가까이 보기**에서 주민을 관찰한다. 주민은 플레이어가 놓은 자리로 직접 이동해 의자를 사용한다.
3. **화면을 닫은 동안의 생활** — 게임을 닫아둔 동안에도 주민의 생활이 이어진다. 얼마나 오래 깨어 있었는지와 중간에 낮잠을 잤거나 쉬었는지가 졸림에 영향을 준다. 그래서 같은 시각에 소등돼도 그날 보낸 하루에 따라 반응이 달라질 수 있다.
4. **소등에 대한 두 가지 반응** — 실제 조명이 꺼졌을 때 책을 읽던 주민이 졸리면 펼친 책을 책상에 두고 잠들러 간다. 아직 깨어 있고 더 읽고 싶으면 책을 들고 독서 의자로 옮긴다.
5. **흔적과 이유 발견** — 다시 방을 열면 책상 위나 독서 의자 옆에 놓인 책이 먼저 보인다. 책을 누르면 주민이 왜 그렇게 행동했는지 한 문장으로 볼 수 있다.

**완성 기준**은 튜토리얼에서 조명을 연결하는 순간부터, 화면을 닫아둔 사이 실제 조명이 꺼지고, 다시 열어 책의 위치와 행동 이유를 확인하는 순간까지 한 판을 끝까지 경험하는 것이다. 주민의 졸림 상태를 달리했을 때 두 반응을 모두 확인할 수 있어야 한다.

## 전체 게임 구상

### 공간 꾸미기

- 처음에는 가구가 놓인 방에서 튜토리얼을 시작한다. 실제 조명을 가상 스탠드에 연결한 뒤, 게임에서 켜고 현실에서 꺼 보며 양쪽에 상태가 반영되는 것을 확인한다.
- 튜토리얼 방을 이어서 꾸밀 수 있고, 빈 공간에서 새 세계를 만들 수도 있다.
- 플레이어가 방의 배치와 오브제의 모습을 정한다. 실제 집과 비슷하게 꾸미거나, 같은 기기를 써서 산속 오두막처럼 전혀 다른 공간을 만들 수 있다.
- 가상 오브제마다 연결할 Home Assistant 기기나 센서를 선택한다. 실제 침실 조명을 가상 스탠드에 연결할 수도 있고, 오두막의 등불에 연결할 수도 있다.

### 현실과 가상 공간의 연결

| 현실의 상태 또는 기기 | HomeLife에서 나타나는 변화 |
| --- | --- |
| 바깥 날씨 | 가상 공간의 바깥 날씨에 반영된다. 밖에 비가 오면 가상 창밖에도 비가 내린다. |
| 실내 온도 센서 | 연결된 방의 온도에 반영된다. 추우면 주민이 몸을 웅크리거나 이불을 찾고, 더우면 땀을 흘릴 수 있다. |
| 조명과 스위치 | 게임에서 연결된 오브제를 켜거나 끄면 실제 기기가 반응한다. 현실에서 상태가 바뀌어도 게임에 반영된다. |

바깥 날씨와 실내 온도는 각각 반영된다. 밖에 비가 와도 방이 따뜻하면 주민은 편하게 낮잠을 잘 수 있다. 실제 난방을 켠 뒤에는 실내 온도가 오르면서 주민이 점차 편안해진다.

### 주민의 생활

- 첫 방에는 주민 한 명이 산다. 원할 때 주민을 더 추가할 수 있다.
- 플레이어는 가구를 배치하고, 조명을 켜거나 실제 방의 온도를 바꿔 환경을 만든다. 언제 책을 읽고 쉬고 잠들지는 주민이 스스로 정한다.
- 같은 환경 변화에도 하던 일과 몸 상태에 따라 다르게 반응한다. 불이 꺼졌을 때 책을 더 읽고 싶으면 밝은 창가로 옮기고, 피곤하면 침대로 간다.
- 날씨와 방 상태에 따라 하루의 행동이 달라지고, 자주 하는 행동은 습관으로 쌓인다. 비 오는 날마다 창가에서 책을 읽은 주민은 빗소리가 들릴 때 그 자리부터 찾을 수 있다.
- 게임 화면을 닫아둔 동안에도 주민은 그동안의 실제 날씨와 집 상태에 맞춰 생활한다.

### 다시 방을 열었을 때

주민이 지금 하는 일과 방에 남은 흔적이 먼저 보인다. 창가에 펼쳐진 책이 있고 주민이 이불 속에서 자고 있다면, 그 모습을 보고 오늘 어떤 하루를 보냈는지 짐작할 수 있다.

궁금할 때는 짧은 생활 일지를 열어 무슨 일이 있었는지 살펴본다. 예를 들어 비가 오는 동안 창가에서 책을 읽었고, 방이 추워진 뒤 이불을 덮고 낮잠을 잤다는 기록이 남는다. 주민이 처음으로 ‘비 오는 날 창가에서 책 읽기’ 같은 습관을 들이는 순간은 앨범에 한 장면으로 남길 수 있다.

[개발 표준과 검증](STANDARDS.md)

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
