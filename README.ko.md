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
3. 관리자 계정으로 사이드바의 **HomeLife**를 엽니다. 조명을 연결하고 스탠드로 실제 조명을 켜고, 실제 스위치로 꺼서 연결을 확인합니다.
4. 다시 조명을 켜면 약 45초 뒤 주민이 책상으로 갑니다. 주민이 읽을 때 방을 나가 실제 스위치로 조명을 끈 뒤 돌아와 책을 눌러 보세요.

이 저장소에서 수동 설치할 수 있습니다. HACS ZIP 설치에는 게시된 릴리스가 필요합니다.

## 아파트 평면도

**집 평면도**를 열면 기본 한국 아파트 테마의 침실, 현관 복도, 주방을 볼 수 있습니다. 공간을 고르고 **+ 방 만들기**를 누른 뒤 방 종류와 붙일 벽을 선택하세요. 새 방과 공유 출입구가 미리 표시됩니다. 만들기가 끝나면 새 방이 선택됩니다. 상단의 **방 열기** 또는 지도 아래의 **선택한 방 들어가기**로 방을 열 수 있습니다. 방을 바꾸려면 상단의 **방 선택**에서 고르거나 지도의 방을 누르세요. 방을 선택하면 이름을 저장하거나 천장등과 함께 삭제할 수 있습니다. 처음 침실과 다른 방들을 연결하는 방은 삭제할 수 없습니다.

실제 조명을 바로 연결하려면 방을 고르고 **기존 Home Assistant 조명 연결**을 누르세요. 이름, 엔티티 ID 또는 구역으로 검색해 조명을 선택하면 방 중앙에 연결된 천장등이 만들어집니다. 같은 조명은 다른 방에서도 사용할 수 있으며, 한 방에서는 기존 천장등을 선택해 관리합니다. 천장등의 **조명 연결 설정**에서 다른 조명으로 바꾸거나 **게임 조명**을 선택해 연결을 해제할 수 있습니다. 가상 천장등을 직접 배치하려면 **천장등 추가**를 누르세요. 방 안의 위치를 누르거나 좌표를 입력해 천장등과 빛을 미리 보고 **적용**으로 저장하거나 **취소**로 버릴 수 있습니다. 천장등을 선택하면 이동을 미리 보거나 켜기와 끄기, Home Assistant 조명 연결을 할 수 있습니다. 켜진 천장등은 평면도와 방 화면에 각각의 빛을 표시하며, 연결된 조명의 밝기와 RGB 색상이 Home Assistant에서 제공되면 이를 반영합니다. 같은 실제 조명을 여러 공간에 연결할 수도 있습니다. 조명 상태는 평면도에 나타나고, 침실 조명은 모리의 생활에도 영향을 줍니다.

기존 HomeLife를 업데이트하면 침실, 스탠드, 의자와 책의 흔적을 유지하면서 기본 복도와 주방을 추가합니다. 테마 그림과 색은 [themes.js](custom_components/homelife/frontend/themes.js)에 등록하며 평면도, 조명 위치, Home Assistant 엔티티와 분리됩니다.

## 게임 설계

HomeLife는 실제 집의 날씨와 상태를 반영하는 생활 시뮬레이션이다. 플레이어는 가상 공간을 꾸미고 오브제를 Home Assistant 기기에 연결한다. 주민은 그 환경에서 자기 방식대로 생활하고, 반복한 행동을 통해 습관을 들인다.

게임 이름은 **HomeLife**, 저장소와 작업 폴더 이름은 **`hass-homelife`**다.

[게임 설계](GAME-DESIGN.md)에 첫 버전의 화면 전환, 주민 행동 규칙, 구현 방향을 정리한다. [첫 버전 화면 시안](V1-DRAFT.md)에서 플레이 흐름 예시를 볼 수 있다.

개발과 저장소 운영은 [`hass-repo-standards`](https://github.com/eigger/hass-repo-standards)를 따르고, Home Assistant 사이드바 구현은 [`ble_esl`](https://github.com/eigger/hass-ble-esl)의 ESL Manager를 참고한다.

## 첫 버전 범위

Home Assistant 사이드바의 **HomeLife** 메뉴에서 꾸며진 방 하나와 주민 한 명으로 시작한다. 플레이어는 실제 조명 하나를 연결하고 독서 의자 하나를 옮긴다. 화면을 닫아둔 동안에도 주민은 조명 변화에 반응하고, 다시 열면 책이 놓인 자리에서 그 흔적을 발견한다.

주민은 방에서 살아가는 캐릭터를 뜻한다. 사람이나 작은 몬스터 등 다양한 모습이 가능하다.

1. **조명 연결** — 튜토리얼에서 내 Home Assistant의 조명 목록을 열어 하나를 고르고, 방의 스탠드에 연결한다. 게임에서 스탠드를 켜고 끄면 실제 조명이 반응하고, 현실에서 조명을 켜고 끄면 게임 속 스탠드에도 반영된다.
2. **의자 배치** — **위에서 보기**에서 독서 의자를 옮기고 **가까이 보기**에서 주민을 관찰한다. 주민은 플레이어가 놓은 자리로 직접 이동해 의자를 사용한다.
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
