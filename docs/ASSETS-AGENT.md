# 디오라마 에셋 도입 구현 에이전트 지침서

[에셋 도입 설계와 진행 상태](ASSETS-DESIGN.md) · [전체 개발 순서](GAME-DESIGN.md#전체-개발-순서) · [그래픽 구현 지침서](GRAPHICS-AGENT.md) · [저장소 지침](../AGENTS.md)

## 시작 프롬프트

> docs/ASSETS-DESIGN.md와 docs/ASSETS-AGENT.md에 따라 AST-01을 구현해 주세요. 현재 브랜치와 변경 사항을 확인하고, 기존 프로시저럴 렌더링을 폴백으로 유지한 채 로컬 에셋 로더·캐시·진행률 연동을 구성하세요. 관련 테스트와 Chromium 검증을 마친 뒤 설계 문서와 전체 개발 순서를 갱신하고 미확인 사항을 알려 주세요.

1차 전체를 요청받았다면 AST-01부터 AST-03까지, 2차 전체를 요청받았다면 AST-04부터 AST-06까지 순서대로 진행한다. 특정 ID만 지정된 경우 해당 범위와 선행 계약만 확인해 유지한다. 일반적인 “다음 작업” 요청에는 전체 개발 순서를 따른다.

## 착수와 파일 탐색

1. `git status -sb`로 작업 브랜치와 사용자 변경을 확인한다. 구현 기록과 코드가 다르면 최신 기본 브랜치와 열린 PR을 대조한다.
2. 설계의 해당 ID와 품질 표를 읽고 아래 파일에서 관련 심볼부터 찾는다. 경로는 [프런트엔드](../custom_components/homelife/frontend/) 기준이다. 변경 전 같은 카메라·시간대·품질의 기준 화면과 수치를 남긴다.
3. 메인 에이전트가 구현, 테스트, 자체 점검을 맡는다. 저장 형식이나 핵심 로직 변경이 필요한 경우 범위를 다시 확인하고 저장소의 독립 리뷰 기준을 적용한다.

| ID | 먼저 볼 파일과 심볼 | 우선 검증할 회귀 |
|---|---|---|
| AST-01 | `diorama-scene.js`의 `getAssetProgress`, `loading-progress.js`, `diorama-materials.js`의 `dispose`, `../__init__.py`의 `StaticPathConfig` | 404 폴백, 진행률 수렴, 패널·카드 재연결 자원 누수 |
| AST-02 | `diorama-materials.js`의 `createMaterialKit`·`setDetailMapsEnabled`·`applyAnisotropy`, `scene/room.js`의 `wallMaterials`, `interior-finishes.js` | `WALL_COLORS`, `applyFurnitureFinish`, `low`↔`balanced`↔`high` 전환, 스침광 석고 질감 |
| AST-03 | `diorama-scene.js`의 `_buildStudioEnvironment`, `scene/wall-details.js`의 `dressWalls`, `scene/environment.js`의 `texSnowflake`·`snowNear`·`snowFar` | 흰 털·밝은 벽 과노출, 입자 테두리·배경 노이즈, 계절 전환 |
| AST-04 | `vendor/`, `scene/furniture.js`의 `_buildFurnitureItem`, `scene/resource-pool.js`, `scene/props.js`의 `_tagPick` | Three.js 중복 로딩, GLB 실패 폴백, 선택·이동·삭제·회전, `dispose()` |
| AST-05 | `scene/props.js`의 `_addGardenTree`·`_addGardenBush`·`_addPottedPlant`, `scene/hobby.js`, `scene/furniture-models.js`, `scene/kitchen.js` | `residentAnchor`·`residentSeats`·`contacts`, 가동부/발광부 분리, 드로우콜 감소 |
| AST-06 | `scene/furniture-models.js`, `scene/cup.js`, `scene/kitchen.js`의 `addDish`, `scene/parcel.js`, `scene/paper.js`, `scene/pet-ball.js` | 손 소켓 부착 위치, 애니메이션 노드, 총 용량 예산 |

## 에셋 제작·반입 규칙

- **디렉터리 구조** — `custom_components/homelife/frontend/assets/` 아래 `textures/`, `env/`, `sprites/`, `models/`로 구분한다. 외부 생성물·오픈 라이선스 에셋을 포함하면 `assets/ASSETS-LICENSE.md`에 출처·라이선스·수정 내역을 기록한다.
- **참조 경로** — 항상 `new URL("./assets/...", import.meta.url)`(또는 모듈 기준 상대 경로)로 참조해 `/homelife_frontend/{version}/`과 `/homelife_frontend/latest/` 양쪽에서 동일하게 동작하게 한다.
- **포맷·해상도·색공간**
  - Albedo·벽 액자·입자 스프라이트는 `THREE.SRGBColorSpace`, Normal·Roughness 맵은 `THREE.NoColorSpace`로 지정한다.
  - 표면 텍스처는 타일링 가능한 WebP(256²~512²), 입자/데칼 아틀라스는 알파 PNG/WebP(256²~512²), 환경맵은 Equirectangular PNG/HDR(256×128 수준)을 사용한다.
  - 석고 벽 `normalScale`은 클레이 디오라마 톤에 맞춰 `0.20~0.25` 범위를 기준으로 확인한다.
  - GLB 버텍스 컬러(`COLOR_0`)는 glTF 규격에 따라 반드시 **linear RGB**로 변환해 내보낸다.
- **정적 서빙과 MIME** — [`__init__.py`](../custom_components/homelife/__init__.py)의 `StaticPathConfig`는 `frontend/` 하위 전체를 서빙한다. [`scripts/capture-readme.mjs`](../scripts/capture-readme.mjs)나 브라우저 테스트 서버에서 `.webp`, `.png`, `.glb`, `.hdr` MIME 타입이 누락되지 않았는지 확인한다.
- **폴백과 수명 관리** — 비동기 로드가 끝나기 전에는 기존 프로시저럴 재질·모델로 먼저 그린다. 로드 완료 후 교체 시 기존 임시 자원을 누수 없이 해제하고, 공용 캐시 소유권과 개별 인스턴스 소유권을 구분한다.

## 공통 구현 규칙

- `diorama-scene.js`의 `setQuality`와 `render-policy.js`의 해상도·렌더 주기를 유지한다. `low` 품질에서 `normalMap`/`roughnessMap` 비활성화와 액자 생략 규칙을 지킨다.
- `lovelace-card.js`의 읽기 전용·크기 변경·재연결 계약을 유지한다.
- `applyFurnitureFinish`가 교체하는 1차 표면 머티리얼과 공유 머티리얼을 섞지 않는다. 개별 가구 색상 변경이 다른 가구로 번지지 않게 한다.
- 가구 GLB 교체 시 `floorShadow` 그림자 블롭, `residentAnchor`, `residentSeats`, `contacts`, `_tagPick` 히트 영역을 보존한다.
- HA 실기기를 조작하지 않고 테스트 픽스처([`tests/browser/fixture.html`](../tests/browser/fixture.html))로 상태를 주입한다. 외부 예제 모듈 추가 시 로컬 배포 import 경로와 라이선스를 확인한다.

<a id="checks"></a>

## 검증과 완료 판정

### 자동 검사

- 변경 범위에 맞춰 [프런트엔드 테스트](../tests/frontend/)를 보완한다. 우선 확인할 파일: `loading-progress.test.mjs`, `interior-finishes.test.mjs`, `render-policy.test.mjs`, `scene-optimization.test.mjs`, `procedural-models.test.mjs`.
- [Chromium 테스트](../tests/browser/diorama.test.mjs)에서 에셋 로딩 완료/실패 폴백, `quality` 전환, 방 재구성, 카드 재연결 시 콘솔 에러 0건과 기대 상태(선택 ID, 가시성, 마감재 색상)를 확인한다.
- 저장소 루트에서 `npm test`와 `npm run test:browser`를 실행한다. 실패하면 관련 로그와 재현 조건을 확인한다.

### 시각·성능·누수 비교

1. **동일 조건 전후 비교** — 기본 집 전체 보기(Hero), 실내 클로즈업(Closeup: 마루·벽 액자·식물·곡면 가구), 겨울 눈 오는 저녁(Winter: 눈결정·IBL·현관등 스침광) 3장면을 같은 카메라·시각·날씨·품질로 비교한다.
2. **용량과 로드 시간** — 추가된 파일별·누적 KB와 로컬 로드 시간(`ms`)을 기록하고 [설계의 용량 예산](ASSETS-DESIGN.md#목표와-경계) 내인지 확인한다.
3. **드로우콜과 삼각형** — `renderer.info.render.calls`, `triangles`, `memory.geometries`, `memory.textures`를 전후 비교한다. GLB 교체 대상별 메시 수 변화(`예: 화분 23 → 3`)를 함께 적는다.
4. **반복 전환 누수 점검** — `low` → `balanced` → `high` → `low` 전환, 방 재구성, 카드 재연결을 반복한 뒤 캐시가 채워진 이후 `geometries`와 `textures`가 계속 증가하지 않는지 확인한다.
5. SwiftShader 측정치와 실기기 성능을 구분해 기록하고, 미검증 환경(모바일 실기기, HA 실제 설치 등)을 명시한다.

### 인계

[설계의 상태 표](ASSETS-DESIGN.md#채택과-기록)에 작업 ID, 반입한 에셋과 용량, 채택한 설정값(`normalScale`, 해상도 등), 전후 측정 조건·결과, 검사 결과와 미검증 환경을 기록한다. 같은 PR에서 [전체 개발 순서](GAME-DESIGN.md#전체-개발-순서)의 상태와 다음 작업을 갱신하고, 자체 점검과 독립 리뷰 여부를 구분해 보고한다.
