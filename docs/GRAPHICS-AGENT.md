# 디오라마 그래픽 구현 에이전트 지침서

[그래픽 설계와 진행 상태](GRAPHICS-DESIGN.md) · [전체 개발 순서](GAME-DESIGN.md#전체-개발-순서) · [저장소 지침](../AGENTS.md)

## 시작 프롬프트

> docs/GRAPHICS-DESIGN.md와 docs/GRAPHICS-AGENT.md에 따라 GFX-01을 구현해 주세요. 현재 브랜치와 변경 사항을 확인하고 같은 배치에서 변경 전후 성능과 외형을 비교하세요. 관련 테스트와 Chromium 검증을 마친 뒤 설계 문서와 전체 개발 순서를 갱신하고 미확인 사항을 알려 주세요.

1차 전체를 요청받았다면 GFX-01부터 GFX-04까지 순서대로 진행한다. 특정 ID만 지정된 경우 앞 단계에서 필요한 측정값과 실제 코드만 확인하고 범위를 유지한다. 일반적인 “다음 작업” 요청에는 전체 개발 순서를 따른다.

## 착수와 파일 탐색

1. `git status -sb`로 작업 브랜치와 사용자 변경을 확인한다. 구현 기록과 코드가 다르면 최신 기본 브랜치와 열린 PR을 대조한다.
2. 설계의 해당 ID와 품질 표를 읽고 아래 파일에서 관련 심볼부터 찾는다. 경로는 [프런트엔드](../custom_components/homelife/frontend/) 기준이다. 기존 효과를 확인하고 같은 장면의 변경 전 화면과 수치를 남긴다.
3. 메인 에이전트가 구현, 테스트, 자체 점검을 맡는다. 저장 형식이나 핵심 로직 변경이 필요한 경우 범위를 다시 확인하고 저장소의 독립 리뷰 기준을 적용한다.

| ID | 먼저 볼 파일과 심볼 | 우선 검증할 회귀 |
|---|---|---|
| GFX-01 | `scene/environment.js`의 puffOffsets, `scene/furniture-models.js`, `scene/wall-details.js`, `scene/resource-pool.js` | 구름 이동과 색, 반복 부품 그림자, 가구 개별 선택·삭제 |
| GFX-02 | `scene/interaction.js`의 setSelection과 setRoomPreview, `scene/camera-render.js`의 render | 클릭·터치, 드래그, 벽 가림, 배치 오류, 선택 해제 |
| GFX-03 | `scene/environment.js`의 fireflyGroup과 sunbeams, `scene/camera-render.js`, `scene/characters.js` | 사계절, 비·눈, 밤, 시간 경과 후 재개, 기존 수증기 |
| GFX-04 | `diorama-materials.js`, `scene/room.js`, `scene/robot-vacuum.js`, `scene/camera-render.js` | 꺼짐·미연결, 다중 조명, 흰 털, 윤곽선과 발광 동시 표시 |
| GFX-05 | `scene/robot-vacuum.js`의 trail, `scene/characters.js`, `scene/room.js` | 정지, 순간 이동, 문턱·러그, 방 재편집, 수명 만료 |
| GFX-06 | `scene/environment.js`, `scene/room.js`, `diorama-materials.js`, `diorama-scene.js` | 적설, 입구·발코니, 점프, 해 질 무렵과 밤, 카메라 회전 |

## 공통 구현 규칙

- `diorama-scene.js`의 setQuality와 `render-policy.js`에서 해상도와 렌더 주기를 확인한다. `lovelace-card.js`의 크기 변경·재연결·읽기 전용 계약을 유지한다. 별도 애니메이션 루프를 만들지 않는다.
- 추가 패스가 필요하면 `scene/camera-render.js`의 최종 렌더 지점에서 기존 직접 렌더와 분기한다. 같은 화면을 중복 출력하지 않는다. 효과 해제 시 패스를 건너뛰고 크기와 픽셀 비율이 바뀌면 해당 버퍼를 갱신한다.
- 공유 재질의 색이나 발광 값을 개별 선택 때문에 바꾸지 않는다. 재사용 가능한 형상·재질과 장면 전용 버퍼를 구분하고 소유자가 해제한다. 인스턴스 변환을 갱신하면 경계와 화면 밖 제거 결과를 확인한다.
- HA 상태는 테스트 픽스처에서 바꾼다. 그래픽 확인을 위해 실기기를 조작하지 않는다. 외부 예제 모듈을 도입할 때 로컬 배포에서 import 경로와 Three.js 중복 로딩 여부도 확인한다.

<a id="checks"></a>

## 검증과 완료 판정

### 자동 검사

- [프런트엔드 테스트](../tests/frontend/)에서 변경된 동작에 맞춰 테스트를 보완한다. 예를 들어 GFX-01은 `node --test tests/frontend/scene-optimization.test.mjs`로 시작한다. 품질 분기는 `render-policy.test.mjs`, 행동 연동은 `activity-effects.test.mjs`의 기존 사례를 확인한다.
- [Chromium 테스트](../tests/browser/diorama.test.mjs)와 [픽스처](../tests/browser/fixture.html)를 재사용해 해당 작업의 회귀 시나리오를 추가한다. 선택 ID, 가시성, 활성 입자 수, 패스 호출처럼 안정적으로 관찰되는 값을 검사한다.
- 저장소 루트에서 `npm test`와 `npm run test:browser`를 실행한다. 실패하면 관련 로그와 재현 조건을 확인한다. 외형은 같은 카메라의 전후 화면을 직접 비교한다.

### 성능 비교

1. 기본 집 전체 보기와 해당 효과가 가장 많이 보이는 장면을 정한다. 배치, 주민 동작 시점, 날씨, 시각, 카메라, 화면 크기, 실제 렌더 해상도와 품질을 맞춘다. 데스크톱·모바일 크기에서 패널을 비교하고 작은 카드도 확인한다.
2. 같은 브라우저와 렌더러에서 초기 로딩과 셰이더 준비를 제외한다. 측정 예시로 30프레임 예열 후 120프레임씩 3회 측정한다. 균형 모드에서 해상도가 달라졌다면 같은 해상도의 표본을 따로 비교한다.
3. 프레임당 `renderer.info.render.calls`, 삼각형 수, 프레임 간격 중앙값과 95백분위수, 형상·텍스처 수를 기록한다. 여러 패스가 있으면 측정 중 자동 초기화를 끄고 프레임 경계에서 한 번만 초기화해 합산한다. 측정 후 설정을 복구한다.
4. 낮음 → 균형 → 높음 → 낮음 전환, 크기 변경, 방 재구성과 카드 재연결을 반복한다. 초기 캐시가 채워진 뒤 같은 상태로 돌아왔을 때 자원 수가 계속 증가하면 원인을 수정한다.
5. 호출 감소와 실제 프레임 간격을 구분한다. 동기 픽셀 읽기를 포함한 시간은 별도 표기한다. SwiftShader와 모바일 크기 에뮬레이션 결과로 실기기 성능을 단정하지 않는다. 비용이 반복적으로 증가하면 효과가 꺼진 경우부터 확인하고 품질별 적용 범위를 조정한다.

### 인계

설계의 상태 표에 작업 ID, 채택한 방식과 실제 설정값, 전후 측정 조건·결과, 검사 결과와 미검증 환경을 기록한다. 미완료 항목은 남은 조건을 명시한다. 같은 PR에서 전체 개발 순서의 상태와 다음 작업을 확인하고 그래픽 묶음 내부의 다음 ID와 구분한다. 최종 보고에는 자체 점검과 독립 리뷰 여부를 구분해 적는다.
