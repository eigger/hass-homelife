# HomeLife 게임 설계

HomeLife는 Home Assistant에 연결된 3D 생활 시뮬레이션이다. 플레이어는 가구와 기기 연결을 바꿔 환경을 만들고, 주민의 행동과 방에 남은 흔적을 통해 그 영향을 발견한다. 설치와 조작 방법은 [한국어 README](../README.ko.md)를 참고한다.

## 공간과 기기

- 한 통합 인스턴스가 집 하나를 관리한다. 집에는 방, 연결 통로, 창문, 조명, 가구, 주민이 있으며 오브제 배치는 방을 기준으로 저장한다. 새 집은 가구가 놓인 기본 평면도로 시작한다.
- 가상 방과 Home Assistant 구역의 연결은 사용자가 지정한다. 구역은 이름을 가져오거나 엔티티를 추천하는 데 쓰이고, 상태 반영과 실제 제어에는 각 오브제에 연결한 엔티티를 사용한다.
- 라이브 화면의 명시적인 조작은 지원되는 실제 기기를 제어한다. 주민의 행동 규칙은 연결된 기기의 상태를 입력으로 사용한다.
- 날씨 엔티티는 강수와 구름 등 바깥 조건을 제공한다. 계절은 Home Assistant의 현지 날짜와 반구를 따르며, 브라우저는 현재 시각과 Home Assistant 위치로 달·별의 위치를 계산한다. 태양은 `sun.sun`의 고도와 방위각을 우선 사용하고, 해당 값이 없으면 시각과 위치로 계산한다. 태양과 달의 위치는 장면 조명에도 반영된다.

## 주민과 기록

- 모리는 실제 조명을 연결하는 첫 안내와 독서 루틴을 담당한다. 책상에서 읽는 중 침실 불이 꺼지면, 피곤할 때는 책을 두고 잠들고 계속 읽을 기운이 있으면 독서 의자로 옮긴다. 의자가 없으면 책을 책상에 두고 쉰다. 플레이어는 책이 놓인 자리에서 소등 당시의 행동 이유를 확인한다.
- 추가 주민은 하루 중 시각과 에너지·포만감·즐거움에 따라 다음 활동을 정한다. 사용할 가구를 고르고, 브라우저에서 문과 가구 배치를 기준으로 이동을 표현한다. 함께 보낸 시간과 반복한 활동은 관계와 습관에 반영된다.
- Home Assistant가 실행 중이면 브라우저를 닫아도 시뮬레이션이 이어진다. Home Assistant 자체가 중지된 동안 모리의 시계는 멈추고, 추가 주민의 욕구는 최대 7일을 기기 상태 없이 계산해 복구한다. 시작 시에는 조명의 현재 상태를 읽으며, 소등 반응은 실행 중 침실이 밝은 상태에서 어두운 상태로 바뀌는 이벤트에 적용된다.
- 집 배치, 기기 연결, 주민, 일지, 추억, 해금한 벽지는 Home Assistant 저장소에 남는다. 디오라마 사진은 촬영한 브라우저의 로컬 저장소에 남는다.

## 구현 구조

| 역할 | 구현 |
| --- | --- |
| 통합 생명주기 | [`__init__.py`](../custom_components/homelife/__init__.py)가 설정 항목을 로드할 때 저장된 집을 복원하고, 관리자 전용 사이드바와 버전별·최신(`/homelife_frontend/latest`) 정적 경로를 등록한다. |
| Home Assistant 연결 | [`websocket.py`](../custom_components/homelife/websocket.py)가 관리자 권한을 검사하고 조회·구독·편집·조작 요청을 처리한다. [`room_lighting.py`](../custom_components/homelife/room_lighting.py)가 엔티티·날씨 상태를 구독하고 사용자 컨텍스트로 기기 서비스를 호출하며, [`room_editing.py`](../custom_components/homelife/room_editing.py)가 공간·가구·개구부·조명 편집 명령을 처리한다. |
| 세계와 시뮬레이션 | [`apartment.py`](../custom_components/homelife/apartment.py)가 공간과 주민 데이터를 정의한다. [`room.py`](../custom_components/homelife/room.py)가 타이머를 관리하고 [`room_residents.py`](../custom_components/homelife/room_residents.py), [`room_snapshot.py`](../custom_components/homelife/room_snapshot.py), [`simulation.py`](../custom_components/homelife/simulation.py), [`routine.py`](../custom_components/homelife/routine.py)의 규칙을 적용한다. |
| 저장과 복원 | [`room_storage.py`](../custom_components/homelife/room_storage.py)가 저장 형식 마이그레이션과 복원을 맡는다. 집만 복원할 수 있으면 집을 유지하고 모리 상태를 초기화한다. 초기화가 필요할 때는 원본을 별도 파일에 백업하며, 백업이 실패하면 경고를 기록한다. |
| 화면과 렌더링 | [`panel.js`](../custom_components/homelife/frontend/panel.js)가 HA 사이드바 패널을 호스팅하고 [`diorama.js`](../custom_components/homelife/frontend/diorama.js), [`view/`](../custom_components/homelife/frontend/view), [`loading-progress.js`](../custom_components/homelife/frontend/loading-progress.js)가 라이브·편집 UI와 로딩 진행 표시를 제공한다. [`diorama-scene.js`](../custom_components/homelife/frontend/diorama-scene.js), [`diorama-materials.js`](../custom_components/homelife/frontend/diorama-materials.js), [`scene/`](../custom_components/homelife/frontend/scene)가 Three.js 장면을 구성하며, 관리자 전용 [대시보드 카드](../custom_components/homelife/frontend/lovelace-card.js)도 같은 렌더러와 읽기 전용 구독을 사용한다. |
