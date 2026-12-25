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
  <img src="docs/images/readme/hero.webp" width="860" alt="소파에 앉은 두 주민, 안락의자에서 책을 읽는 모리, 바닥의 고양이와 주방에서 요리하는 주민">
</p>

평면도가 집의 **상태**를 보여준다면, HomeLife는 그 집의 **생활**을 보여줍니다. 주민들은 요리하고, 책을 읽고, 놀고, 친구가 됩니다. 실제 집에서 일어난 일은 주민의 하루에도 영향을 주고, 화면을 닫아도 그 하루는 Home Assistant에서 계속됩니다.

## 우리 집 일에 반응합니다

<p align="center">
  <img src="docs/images/readme/lights-out.webp" width="720" alt="의자에서 책을 읽던 모리가 불이 꺼지자 침대로 가서 잠드는 모습">
  <br>
  책을 읽던 중 실제 조명이 꺼지자, 피곤했던 모리가 침대로 갑니다.
</p>

| 실제 집에서는 | HomeLife에서는 |
|---|---|
| 어디서든 조명을 켜고 끄면 | 방이 밝아지거나 어두워지고, 책을 읽던 주민이 반응합니다 |
| 세탁이 끝나면 | 주민이 빨래를 꺼냅니다 |
| 가족이 돌아오면 (설정에서 켠 경우) | 주민과 반려동물이 현관으로 나옵니다 |
| 비나 눈이 오면 | 집 밖에도 내리고, 주민은 마당에 나가지 않습니다 |
| 방이 춥거나 덥거나 답답하면 | 몸을 녹이거나 더위를 식히고, 더 나은 방으로 옮깁니다 |
| 로봇청소기가 돌면 | 이 방 저 방을 함께 돌아다닙니다 |

주민은 실제 기기를 조작하지 않습니다. 조명, 커튼, 잠금장치 등은 **내가** 누르거나 주민의 부탁을 승인했을 때만 움직입니다. [연결과 조작 자세히 보기](docs/USER-GUIDE.ko.md#집-꾸미기와-기기-연결)

## 주민의 하루

<table>
  <tr>
    <td width="50%"><img src="docs/images/readme/cooking.webp" width="100%" alt="발판에 올라서서 프라이팬으로 요리하는 앞치마 차림의 주민"><br><b>요리</b> · 주방에서 한 끼를 준비해요</td>
    <td width="50%"><img src="docs/images/readme/music.webp" width="100%" alt="러그 위에서 기타를 치는 주민"><br><b>연습</b> · 한 곡을 며칠에 걸쳐 익혀요</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/readme/cat.webp" width="100%" alt="깃털 낚싯대를 덮치고 앞발로 치는 고양이"><br><b>놀이</b> · 고양이와 낚싯대로 놀아요</td>
    <td width="50%"><img src="docs/images/readme/laundry.webp" width="100%" alt="세탁기에서 빨래를 꺼내는 주민"><br><b>빨래</b> · 실제 세탁이 끝나면 꺼내요</td>
  </tr>
</table>

습관과 우정이 생기고, 완성한 글과 그림은 집에 전시할 수 있습니다. 지난 일은 생활 일지와 월간 소식지에 남습니다. 모리, 사람, 고양이, 강아지, 로봇을 합쳐 8명까지 함께 삽니다. [주민 자세히 보기](docs/USER-GUIDE.ko.md#주민과-추억)

## 사계절

계절은 우리 집 위치를 따르고, 해와 달과 별은 실제 하늘을 따라 움직입니다.

<table>
  <tr>
    <td width="50%"><img src="docs/images/readme/spring.webp" width="100%" alt="마당에서 진달래에 물을 주는 두 주민"><br><b>봄</b> · 마당에 핀 진달래</td>
    <td width="50%"><img src="docs/images/readme/summer.webp" width="100%" alt="평상에서 수박을 먹는 두 주민"><br><b>여름</b> · 평상에서 먹는 수박</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/readme/autumn.webp" width="100%" alt="한복을 입고 윷놀이를 하는 두 주민"><br><b>가을</b> · 한복 입고 추석 윷놀이</td>
    <td width="50%"><img src="docs/images/readme/winter-kimjang.webp" width="100%" alt="매트에 앉아 김장하는 두 주민"><br><b>겨울</b> · 둘이서 하는 김장</td>
  </tr>
</table>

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

1. 사이드바에서 **HomeLife**를 열고 **라이브**에서 집을 둘러봅니다. 끌면 회전하고, 휠이나 두 손가락으로 확대·축소합니다.
2. **편집**에서 스탠드나 천장등을 골라 실제 조명이나 스위치를 연결합니다.
3. **라이브**로 돌아가 눌러 보세요. 실제 조명이 켜지고 꺼집니다. 벽 스위치로 바꾼 상태도 화면에 나타납니다.

이제 방을 바꾸고, 기기를 더 연결하고, 주민을 늘려 보세요. 모든 기능은 [사용 안내](docs/USER-GUIDE.ko.md)에 있습니다.

## 대시보드 카드

<p align="center">
  <img src="docs/images/readme/card-ko.webp" width="640" alt="위에서 본 대시보드 카드. 거실, 주방, 침실, 욕실의 러그에 방마다 온도와 습도가 표시되고, 더운 주방은 붉게, 추운 침실은 파랗게, 습한 욕실은 청록색으로 물들어 있다">
  <br>
  위에서 보기(<code>view: top</code>)와 방별 온습도(<code>climate: auto</code>)를 켠 카드
</p>

카드 목록에서 **HomeLife**를 고르거나 직접 추가합니다.

```yaml
type: custom:homelife-card
controls: true   # 연결한 기기를 눌러 조작 (기본값 false, 보기 전용)
view: top        # 위에서 보기 고정
climate: auto    # 방별 온습도 표시 (기본값 off)
```

사이드바 패널처럼 카드도 관리자 계정에서만 동작합니다. [방별 온습도](docs/USER-GUIDE.ko.md#카드의-방별-환경-표시-선택-사항)는 방의 센서를 읽어 쾌적 범위를 벗어난 방을 색으로 알려줍니다. [카드 옵션 전체 보기](docs/USER-GUIDE.ko.md#대시보드-카드)

## 더 보기

- [사용 안내](docs/USER-GUIDE.ko.md): 조작 방법, 마당, 주민의 부탁, 날씨와 그래픽 설정
- [관리자용 MCP 진단](docs/USER-GUIDE.ko.md#관리자용-mcp-진단): 주민이 왜 그렇게 행동했는지 LLM으로 확인
- [전체 문서 목록](docs/README.md)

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
