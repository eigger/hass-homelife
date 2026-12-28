# HomeLife 디오라마 에셋 도입 설계

[전체 개발 순서](GAME-DESIGN.md#전체-개발-순서) · [구현 에이전트 지침서](ASSETS-AGENT.md) · [그래픽 개선 설계](GRAPHICS-DESIGN.md)

**상태** — **1차(AST-01~03), 2차(AST-04~06), 시각 확장(AST-07) 완료**. 전체 바이너리 에셋 **85개 / 972.5 KB(0.950 MB)**로 1.5 MB 예산 이내다. ACT-69에서 `board_game.glb`의 고정된 판을 코드로 만든 접히는 판으로 옮겨 40.0 KB에서 21.7 KB로 줄었다. 아래 표의 AST-06 수치는 완료 당시 기록이다. 전체 프로젝트의 우선순위는 게임 설계에서 관리한다.

## 목표와 경계

100% 프로시저럴(Canvas 2D · 기본 도형 조합)로 그리던 표면·환경 반사·입자·곡면 오브제를 경량 로컬 에셋으로 선별 교체해, 클레이 토이 디오라마의 질감과 실루엣을 개선하고 드로우콜을 줄인다.

- 모든 에셋은 `custom_components/homelife/frontend/assets/` 아래 로컬 번들로 제공하고 `new URL("./assets/...", import.meta.url)`로 참조한다. 실행 중 외부 CDN이나 네트워크 요청을 추가하지 않는다.
- Home Assistant 정적 경로([`__init__.py`](../custom_components/homelife/__init__.py)의 `StaticPathConfig`)를 통해 사이드바 패널과 읽기 전용 대시보드 카드가 같은 에셋을 공유한다.
- 기존 프로시저럴 렌더링을 **폴백(Fallback)**으로 유지한다. 에셋 로드 전, 로드 실패, `low` 품질에서도 장면이 즉시 보이고 깨지지 않아야 한다.
- 클레이 토이 주민의 가독성, 사용자 방 마감색(`WALL_COLORS`)과 가구 마감(`applyFurnitureFinish`), 기기 상태 표시, 좌석·손 접촉 좌표, 행동 규칙과 저장 형식은 그대로 유지한다.
- **HACS 배포 용량 예산** — 1차(2D 텍스처·아틀라스·IBL) **500 KB 이하**, 2차(핵심 GLB 12종) **450 KB 이하**, 전체 확장 포함 **1.5 MB 이하**를 목표로 한다.

## 품질별 적용

| 항목 | 낮음 low | 균형 balanced | 높음 high |
|---|---|---|---|
| PBR 표면 텍스처 | Albedo 또는 기존 Canvas 단순화 (`normalMap`·`roughnessMap` 비활성) | Albedo + Normal + Rough (256²~512², 이방성 필터 4) | 전체 PBR 맵 (256²~512², 이방성 필터 8) |
| IBL·벽 액자·입자 | 기존 간이 환경 유지, 벽 액자 생략, 입자 최소화 | 스튜디오 IBL, 벽 액자, 입자·데칼 아틀라스 | 스튜디오 IBL, 벽 액자, 입자·데칼 아틀라스 |
| 저폴리곤 GLB 오브제 | 공통 사용 (드로우콜 절감 공유, 그림자·세부 장식 정책 유지) | 공통 사용 | 공통 사용 |

대시보드 카드는 기본 균형 설정과 읽기 전용 계약을 유지하며, 사용자가 선택한 품질 값을 덮어쓰지 않는다.

<a id="phase-1"></a>

## 1차 도입 · AST-01~03 (2D 텍스처·IBL·아틀라스)

추가 3D 로더 없이 Three.js r170 내장 `TextureLoader`와 `PMREMGenerator`만으로 적용한다.

### AST-01 에셋 로더·캐시·폴백과 진행률 연동

- `frontend/assets/{textures,env,sprites,models}/` 디렉터리 구조와 라이선스 출처 문서를 마련한다.
- `TextureLoader` 기반 공용 캐시를 두어 패널·카드 재연결 및 방 재구성 시 중복 요청을 막고, 로드 전·실패 시 기존 Canvas 텍스처 폴백을 반환한다.
- [`diorama-scene.js`](../custom_components/homelife/frontend/diorama-scene.js)의 `getAssetProgress()`를 [`loading-progress.js`](../custom_components/homelife/frontend/loading-progress.js)(`stage: "assets"`)와 실제로 연결한다.
- 모든 로드된 텍스처와 PMREM 렌더 타깃은 렌더러 `dispose()` 시 함께 해제한다.
- **완료 기준** — 에셋 1개 이상이 누락·404여도 예외 없이 폴백으로 렌더되며, 로딩 진행률이 `{ loaded, total, pending }`에서 `pending: 0`으로 수렴한다. 반복 재연결 후 `renderer.info.memory.textures`가 누적되지 않는다.

### AST-02 PBR 표면·마감재 텍스처 (12세트)

권장 포맷은 무이음(Seamless) WebP 256²~512²이다. 기존 `color` 틴트와 곱셈 호환되도록 사용자 지정 가능 재질은 무채색/중립 톤 Albedo로 제작한다.

| 분류 | 대상 머티리얼 / 키 | 필요한 맵 | 비고 |
|---|---|---|---|
| 마루 바닥 | `matOakFloor`, `matLivingFloor`, `matHallFloor` | Albedo + Normal + Rough | 1세트 공유, `color` 틴트로 공간별 톤 구분 |
| 주방 타일 | `matKitchenFloor` | Albedo + Normal + Rough | 수제 세라믹 색 편차 + 경사 줄눈 |
| 욕실 타일 | `matBathFloor` | Albedo + Normal + Rough | 모자이크/서브웨이 타일, 살짝 높은 광택 |
| 발코니 타일 | `matBalconyFloor` | Albedo + Normal + Rough | 무광 석재/테라조 타일 |
| 석고 벽 | `matPlaster` (+ 방별 클론) | Albedo(무채색) + Normal | `normalScale` **0.20~0.25** 권장, `WALL_COLORS` 호환 |
| 러그 2종 | `texCreamRug`, `texRunnerRug` | Albedo + Normal | 직조·테두리 질감 |
| 커튼·패브릭 | `texFabric` (`matCurtain`, 소파·의자·침대) | Albedo(무채색) + Normal | `applyFurnitureFinish` 색상 틴트 호환 |
| 가구 목재 | `texWood` (`matWoodLight`, `matWoodMid`) | Albedo(무채색) + Normal + Rough | 책상·침대·식탁·창틀·문틀 일괄 개선 |
| 정원 잔디 | `matTurf` | Albedo + Normal | 계절별 틴트 호환되도록 밝은 중립 톤 유지 |
| 디딤돌·슬래브 | `matSteppingStone`, `matSlab`, `matCurb` | Albedo(무채색) + Normal | 미세 석재/콘크리트 질감 |
| 디오라마 받침대 | `matPlinth`, `matPlinthTrim` | Albedo + Normal | 월넛/오크 원목 테두리 질감 |
| 적설 (겨울) | `matSnow` | Normal + 미세 Rough | 단색 흰 면의 굴곡·질감 보강 |

- **완료 기준** — `balanced`/`high`에서 타일 이음매·색공간(`SRGBColorSpace` vs `NoColorSpace`) 오류가 없고, `WALL_COLORS`와 `applyFurnitureFinish` 변경이 정상 반영된다. 겨울 밤 현관등 옆 석고 벽이 스침광에서 거친 시멘트처럼 보이지 않아야 한다. `low` 전환 시 상세 맵이 꺼지고 다시 켜도 누수가 없다.

### AST-03 2D 환경맵(IBL)·벽 액자·입자/데칼 아틀라스

- **스튜디오 IBL** (`env/studio_ibl.png`, 256×128 Equirectangular) — `_buildStudioEnvironment()`의 단색 돔 대신 `PMREMGenerator.fromEquirectangular()`로 생성한다. 창가 키라이트·쿨 필·따뜻한 바닥 바운스를 반영해 스테인리스·유리·세라믹·구슬 눈동자(`beadMat`) 하이라이트를 개선한다. 필요 시 주간/야간 2장을 비교한다.
- **벽 액자 일러스트** (`sprites/wall_art_*.webp` 또는 아틀라스) — [`wall-details.js`](../custom_components/homelife/frontend/scene/wall-details.js)의 `kit.prints` 3~6종을 교체한다.
- **계절·날씨 입자 아틀라스** (GFX-03 연계) — 6각 눈결정(`texSnowflake`), 봄 벚꽃잎, 가을 낙엽 2종, 겨울 창문 성에 마스크, 먼지/반딧불 소프트 글로우를 1장(256²~512²)으로 묶는다.
- **생활 흔적·음영 데칼 아틀라스** (GFX-05·06 연계) — 젖은 사람 발자국, 고양이 발바닥, 부드러운 접촉 음영(`texContact`, `texBlob`), 창문 햇살 마스크를 묶는다.
- **완료 기준** — 눈·꽃잎·낙엽 입자에 사각형 테두리나 배경 노이즈가 없고, IBL 교체 후 흰 고양이와 밝은 벽이 과노출되지 않는다.

<a id="phase-2"></a>

## 2차 도입 · AST-04~06 (저폴리곤 3D GLB 선별 적용)

### AST-04 로컬 GLB 로더와 3D 오브제 계약

- `vendor/`에 Three.js r170 `GLTFLoader`(배포 버전·라이선스 확인) 또는 동등한 경량 glTF 2.0 바이너리 로더를 로컬 번들링한다. Three.js 중복 로딩이 없어야 한다.
- **모델 규격** — 접지 `y = 0`, 단위 미터(`m`), 정면 `+Z`, 오브제당 **1~3개 메시(드로우콜)**. 폴리곤 예산: 소형 소품 500 tris, 중형 가구 1,500 tris, 정원 나무·대형 곡면 가구 2,500 tris 이내.
- **색공간** — glTF 버텍스 컬러(`COLOR_0`)는 반드시 **linear RGB**로 변환해 내보낸다(sRGB 값을 그대로 넣으면 색이 옅게 뜬다).
- **노드·상호작용 규약** — 마감재 틴트 대상(1차 표면), 가동부(뚜껑·깃발·날개·LP판), 발광부(램프 갓 등)를 노드 이름으로 분리하고, 기존 `residentAnchor`·`residentSeats`·`contacts`·클릭 히트(`_tagPick`)·그림자 블롭(`floorShadow`)을 유지한다.
- **완료 기준** — 로딩 실패 시 기존 프로시저럴 모델로 폴백되며, 선택·회전·이동·삭제·마감재 변경·애니메이션이 기존과 동일하게 동작한다.

### AST-05 핵심 히어로·자연·곡면 GLB (12종)

시각 대비와 드로우콜 절감 효과가 가장 큰 우선 교체 대상이다.

| 분류 | 대상 | 교체 기대 효과 |
|---|---|---|
| 자연·야외 | 정원 나무(`_addGardenTree`), 정원 수풀(`_addGardenBush`) | 구체 뭉침 해소, 계절별 잎 색 틴트 분리 |
| 식물 | 실내 화분(`plant`), 화분 상자(`planter_box`) | 화분당 **23 → 2~3 draw calls** 절감, 곡면 잎사귀 |
| 취미·악기 | 어쿠스틱 기타(`guitar`), 피아노(`piano`) | 호리병 바디·곡선 측판, 피아노 건반 20+박스 병합 |
| 반려동물 | 캣타워(`cat_tree`) | 기둥·해먹·숨숨집·스크래처 디테일 |
| 곡면 좌석 | 안락의자(`armchair`) | 둥근 쉘·팔걸이 곡면 (1차 표면 마감 틴트 유지) |
| 주방·욕실 | 과일 바구니(`fruit_basket`), 욕조(`bathtub`), 변기(`toilet`), 커피머신(`coffee_machine`) | 도자기·주방 곡면 실루엣 (변기 뚜껑 등 가동부 분리) |

- **완료 기준** — 각 모델이 배치 크기·접지·주민 상호작용 위치(`residentAnchor`/`residentSeats`/`contacts`)에 맞고, 기본 집과 확장 배치에서 드로우콜 감소를 측정해 기록한다.

### AST-06 확장 소품·손 소품 GLB 선별 적용

1차·AST-05 검증 후 용량 예산 안에서 필요한 항목만 순차 채택한다.

- **반려동물 (5종)** — `pet_bed`, `dog_cushion`, `pet_bowl`(사료 수위 메시 동적 유지), `scratching_post`, `cat_wand`
- **취미·레저 (5종)** — `turntable`(플래터·톤암 분리), `easel`(캔버스 교체 노드 유지), `aquarium`(물고기 애니메이션 분리), `board_game`, `game_console`
- **곡면 가전·생활 (18종)** — `washbasin`, `rice_cooker`, `toaster`(토스트 팝업 분리), `water_purifier`, `robot_vacuum`, `charging_station`, `floor_lamp`(발광부 분리), `fan`, `circulator`(날개 회전 분리), `humidifier`, `heater`, `mailbox`(깃발 분리), `umbrella_stand`, `alarm_clock`, `trash_bin`, `laundry_basket`, `vacuum_stand`, `dumbbells`
- **주민 손·동적 소품 (5종)** — 머그컵(`scene/cup.js`), 요리·접시·팬(`scene/kitchen.js` `addDish`), 택배 상자(`scene/parcel.js`), 책·종이(`scene/paper.js`), 반려동물 공(`scene/pet-ball.js`)
- `sofa`는 폭 가변성(`targetW`) 요구를 확인해 고정 규격 변형 또는 프로시저럴 유지를 결정한다.

## 프로시저럴 유지 대상

- **치수 가변·박스형 대형 가구 (24종)** — `bed`, `desk`, `table`, `dining_table`, `tea_table`, `side_table`, `bookcase`, `dresser`, `console`, `wardrobe`, `shoe_cabinet`, `kitchen_counter`, `fridge`, `washer`, `dryer`, `dishwasher`, `tv`, `air_conditioner`, `wall_air_conditioner`, `air_purifier`, `oven`, `microwave`, `induction`, `shower_booth`, `drying_rack`, `treadmill`, `exercise_mat`, `cardboard_box`, `battery_box`
- **동적 화면·센서·창문 개폐류 (9종)** — `computer`, `thermostat`, `smart_panel`, `thermometer`, `doorbell`, `wall_calendar`, `full_length_mirror`, `curtain`, `blinds`
- **동적 방 구조**(벽/바닥/개구부/몰딩), **달 위상·하늘 그라데이션**, **시드 기반 작품**([`work-art.js`](../custom_components/homelife/frontend/work-art.js)), **클레이 주민 SDF 메시**([`clay-residents.js`](../custom_components/homelife/frontend/scene/clay-residents.js)), **인라인 SVG 아이콘**

## 사전 샘플 검증 참고치

원본 코드를 수정하지 않은 별도 실험에서 1·2·3순위 혼합 샘플 **17개 에셋**(오크·주방 타일·석고·잔디 PBR, 눈결정 스프라이트, 스튜디오 IBL, 벽 액자 3종, `potted_plant.glb`, `guitar.glb`)을 실제 Playwright Chromium WebGL 장면(`quality = "high"`, `1122×606`)에 주입해 비교한 참고값이다.

- **총 용량 / 로드 시간** — **321.9 KB** / 로컬 서버 기준 **30 ms**
- **그리기 호출 / 삼각형** — Hero 534 → **507 (-27)**, 88,468 → **86,636 (-1,832)** / Closeup 345 → **318 (-27)** / Winter 552 → **525 (-27)** (화분 1개 `23 → 3`, 기타 1개 `4 → 3` 기준)
- **주의 사항 확인** — 석고 벽 `normalScale`은 `0.65`에서 현관등 옆이 거친 콘크리트처럼 보여 `0.22`로 하향 조정했고, GLB `COLOR_0`는 linear RGB 변환이 필수임을 확인했다. 각 작업의 정식 기준값은 착수 시 다시 측정한다.

## 채택과 기록

[검증 절차](ASSETS-AGENT.md#checks)에 따라 비교하고 결과를 기록한다.

| 작업 | 구현 상태 | 검증 결과와 남은 문제 |
|---|---|---|
| AST-01 | 완료 | `assets/{textures,env,sprites,models}/`·`ASSETS-LICENSE.md`, 공용 캐시 기반 `asset-loader.js`(404·미로드 시 폴백 즉시 반환, `pending → 0` 진행률 연동, 렌더러별 `THREE.Source` 격리 및 `dispose()` 해제), `diorama-scene.js`·`diorama.js`·`lovelace-card.js` 연동, 정적 테스트 서버 `.hdr`/`.gltf`/`.bin` MIME 보강 완료. 추가 바이너리 에셋 없음(0 KB). 프런트엔드 **368/368**·Chromium **43/43**(SwiftShader) 통과: 지연 PNG 진행률 알약 노출/해제, 404 폴백, 재구성·재연결 3회 시 추가 요청 0건 및 `renderer.info.memory.textures` 비증가, 콘솔/페이지 에러 0건. 미확인: 실기기·모바일 성능 및 실제 Home Assistant 설치 환경 |
| AST-02 | 완료 | 무이음 PBR 12세트(WebP **30장**, 총 **85.3 KB** / 1차 예산 500 KB 이내): 오크 바닥(512² Albedo/Normal, 256² Rough), 주방·욕실·발코니 타일(256²×3), 석고 벽(256² 중립 Albedo + 소프트 Normal, `normalScale: 0.22`), 러그 2종+공용 직조 Normal(256²), 커튼·패브릭(256² 중립 Albedo/Normal), 가구 목재(256²×3), 잔디(256² 중립 Albedo/Normal), 디딤돌·슬래브·연석(256² 중립 Albedo/Normal), 받침대 원목(256²×2), 적설(256² Normal/Rough). `ASSETS-LICENSE.md` 기록 완료. `diorama-materials.js`(`PBR_SURFACE_SETS`, `syncDynamicMaterial`, `loadSurfaceAssets`)·`diorama-scene.js`(`_syncPbrMaterials`)·`scene/furniture.js`·`scene/props.js`·`scene/environment.js` 연동 완료(프로시저럴 폴백 유지, 눈·비 날씨 `matTurf.map`/`roughness` 보존, `matHallFloor` 공유 Albedo 틴트). 전후 비교(Chromium SwiftShader `1122×606`, `quality = "high"`): 드로우콜·삼각형 변동 없음 — Hero `493 / 67,178 → 493 / 67,178`, Closeup `414 / 51,550 → 414 / 51,550`, Winter `428 / 52,856 → 428 / 52,856`; GPU 텍스처 Hero/Closeup `35 → 43`, Winter `38 → 48`; 로컬 로드 30장 **363 ms**(SwiftShader 디코딩 포함, HTTP 200 30/30). 시각 점검: 타일 이음매·색공간 오류 없음, `WALL_COLORS`·`applyFurnitureFinish` 정상 반영, 겨울 밤 현관등 옆 석고 벽 스침광이 거친 콘크리트 느낌 없이 매끄러운 클레이 매트 톤으로 개선됨(오크 마루 줄눈은 기준 대비 약간 선명한 편). 프런트엔드 **372/372**·Chromium **44/44**(SwiftShader) 통과: `low`↔`balanced`↔`high` 전환 시 상세 맵·`normalMap`/`roughnessMap`·이방성 필터(1/4/8)·`vertexColors` 토글, `geometries`/`textures` 비누수, 재연결 시 추가 요청 0건, 콘솔/페이지 에러 0건. 미확인: 실기기·모바일 성능 및 실제 Home Assistant 설치 환경 |
| AST-03 | 완료 | 로컬 에셋 **7종**(총 **87.9 KB** / 1차 누적 **173.2 KB**, 예산 500 KB 이내): `env/studio_ibl.png`(256×128 Equirectangular, 8.7 KB, `sphere_avg ≈ 0.617`), `sprites/wall_art_1~4.webp`(256²×4, 19.2 KB), `sprites/particles_atlas.png`(512×256 RGBA 4×2, 30.7 KB: 6각 눈결정·벚꽃잎·단풍잎·은행잎·소프트 글로우·창문 성에 마스크), `sprites/decals_atlas.png`(512×256 RGBA 4×2, 29.3 KB: 젖은 사람/고양이 발자국·접촉 음영·블롭·햇살 풀·현관 음영·빛기둥·방 글로우). `ASSETS-LICENSE.md` 기록 완료. `diorama-materials.js`(`STUDIO_IBL_ASSET`, `WALL_ART_ASSETS`, `PARTICLE_ATLAS_ASSET`, `DECAL_ATLAS_ASSET`, `makeAtlasSubTexture`, `loadSpriteAndDecalAssets`, `syncDynamicMaterial` 확장)·`diorama-scene.js`(`_loadStudioIbl`, `_applyStudioIbl`, `weatherFxGroup`/`residentRoot`/`frostPanes` 동기화)·`scene/wall-details.js`(4종 모듈로 배정)·`scene/environment.js`(`petalsAlt`)·`scene/season-effects.js`(가을 2종 낙엽 분할, 성에 아틀라스 교체/폴백)·`scene/room.js`·`scene/camera-render.js` 연동 완료(프로시저럴 폴백 유지). 전후 비교(Chromium SwiftShader `1049×459` 캔버스, `quality = "high"`, 흰 고양이 포함 픽스처): 드로우콜·삼각형 변동 없음 — Hero `178 / 35,868 → 178 / 35,868`, Closeup `114 / 24,288 → 114 / 24,288`, Winter `188 / 30,364 → 188 / 30,364`; GPU 텍스처 Hero/Closeup `31 → 32`, Winter `37 → 36`; 로컬 로드 37장 **351.0 ms**(HTTP 200 37/37). 휘도(과노출 점검, `clippedPct: 0%` 전 장면 유지): Hero 밝은 벽 `179.8 → 161.7`, 흰 고양이 `182.3 → 174.8`; Closeup 흰 고양이 `198.8 → 185.5`; Winter 현관 `88.3 → 74.4`, 흰 고양이 `79.1 → 65.3`. 시각 점검: 6각 눈결정·벚꽃잎·낙엽에 사각형 테두리·배경 노이즈 없음, 액자 4종 선명, 구슬 눈동자 캐치라이트 양호, 과노출 없음. 프런트엔드 **376/376**·Chromium **45/45**(SwiftShader) 통과: IBL/액자/아틀라스 로드 및 404 폴백, `spring`/`summer`/`autumn`(2종 낙엽)/`winter`(눈결정·성에) 전환, `low`↔`balanced`↔`high` 전환 및 재연결 시 추가 요청 0건·누수 0건, 콘솔/페이지 에러 0건. 미확인: 실기기·모바일 성능 및 실제 Home Assistant 설치 환경 |
| AST-04 | 완료 | 로컬 경량 glTF 2.0 바이너리 로더 `vendor/glb-loader.js`(19.7 KB, MIT, `./three.module.min.js` 단독 참조·중복 로딩 0건) 및 3D 오브제 계약 `scene/model-contract.js`(9.7 KB: 접지 `y = 0`, 메시 1~3개, 삼각형 예산 `small 500`/`medium 1,500`/`large 2,500`, linear `COLOR_0`, 노드 접두사 `primary`/`move_*`/`emissive_*`/`foliage_*`, `FURNITURE_GLB_MODELS` 레지스트리) 구현 완료. `asset-loader.js`에 공용 `sharedModelCache`·`loadModel`·진행률 연동·렌더러별 템플릿 격리 및 `dispose()` 해제 추가. `interior-finishes.js`가 `modelRole === "primary"` 우선 틴트하도록 확장, `scene/furniture.js`·`scene/room.js`·`diorama-scene.js`(`setGlbModelOverrides`)·`scene/camera-render.js`(중복 해제 방지) 연동 완료. `ASSETS-LICENSE.md` 기록 완료. 추가 바이너리 `.glb` 에셋 없음(0 KB, 기존 1차 37개/173.2 KB 유지). 프런트엔드 **383/383**(`glb-loader.test.mjs` 포함)·Chromium **46/46**(SwiftShader, `AST-04 GLB loader...` 신규 포함) 통과: GLB 교체, 404 폴백(`glbFallback: true`, `pending: 0`), `COLOR_0` linear 유지, 마감재 변경 시 `primary` 단독 클론 격리, `emissive`/`movable` 인스턴스 격리, 선택·이동(고스트 드래프트)·회전(90°)·삭제, `floorShadow`/`residentAnchor`/`_tagPick` 보존, `low`↔`balanced`↔`high` 반복 전환 시 추가 요청 0건·`geometries`/`textures` 비누수, 콘솔/페이지 에러 0건. 미확인: 실기기·모바일 성능, 실제 Home Assistant 설치 환경, 실제 제작된 AST-05 GLB 모델(현재는 합성 테스트 GLB로 검증) |
| AST-05 | 완료 | 핵심 저폴리곤 GLB **12종** 제작·적용 완료(총 **344.4 KB** / 2차 예산 450 KB 이내, `minY = 0.0000`, `COLOR_0` linear Uint8 정규화, 전체 **134 → 29 메시(-78.4%)**, **25,404 → 8,612 tris(-66.1%)**): `garden_tree.glb`(large, 10→2, 1,472→998 tris, 69.2 KB, `foliage_canopy`), `garden_bush.glb`(medium, 8→2, 1,728→880, 56.2 KB, `foliage_bush`), `plant.glb`(small, 23→2, 2,840→406, 15.1 KB, `primary_pot`/`foliage_leaves`), `planter_box.glb`(small, 11→2, 1,816→392, 19.9 KB, `primary_box`/`move_plants`), `guitar.glb`(medium, 10→2, 1,252→614, 27.6 KB, `primary_stand`/`move_instrument`), `piano.glb`(medium, 26→2, 6,136→720, 40.4 KB, `primary_body`/`keyboard`), `cat_tree.glb`(medium, 13→3, 2,400→1,206, 29.2 KB, `primary_house`/`scratcher_post`/`move_toy`), `armchair.glb`(medium, 7→2, 2,744→896, 23.3 KB, `primary_shell`/`legs`), `fruit_basket.glb`(small, 9→2, 1,368→466, 11.7 KB, `primary_basket`/`fruits`), `bathtub.glb`(large, 5→3, 1,384→792, 18.2 KB, `primary_tub`/`water`/`faucet`), `toilet.glb`(medium, 6→3, 1,520→796, 20.4 KB, `primary_body`/`move_lid`/`move_water`), `coffee_machine.glb`(medium, 6→3, 744→446, 13.3 KB, `primary_body`/`metal_trim`/`emissive_lamp`). `ASSETS-LICENSE.md` 기록 완료. `scene/model-contract.js`(`AST05_GLB_SPECS`, `PROP_GLB_MODELS`, `fitMode: "native"`, `tabletop` 래퍼 보존 마운트, `mountPlanterBox`/`mountGuitar`/`mountToilet`/`mountCoffeeMachine` 훅), `scene/furniture.js`, `scene/props.js`(`_attachGardenGlb`, 인스턴스별 `foliage` 재질 클론 및 꽃 보존, 발코니 화분 GLB 적용), `scene/hobby.js`(음표 `preserveOnGlbSwap`), `scene/furniture-models.js`(`cup`/`steam`/`flush` `preserveOnGlbSwap`), `diorama-scene.js`(`setGlbModelOverrides`의 `null` 비활성 지원) 연동 완료. 전후 비교(Chromium SwiftShader, `quality = "high"`, `1280×800`, 12종 병렬 로드 합 `696.5 ms`/최대 `300.5 ms`): Hero `186 → 158 (-28)` calls / `37,770 → 29,122 (-8,648)` tris / geos `68 → 60` / texs `31 → 31`; Closeup `186 → 158 (-28)` / `37,770 → 35,126 (-2,644)` / geos `68 → 60` / texs `31 → 31`; Winter `166 → 138 (-28)` / `33,450 → 30,806 (-2,644)` / geos `68 → 60` / texs `31 → 31`; Expanded12(12종 전체+안락의자 2) `363 → 238 (-125, -34.4%)` / `67,528 → 47,326 (-20,202, -29.9%)` / geos `175 → 113` / texs `33 → 33`. **독립 리뷰 완료 및 반영**: 캐시 히트 시 GLB 이중 마운트 방지(`furniture.js`·`cup.js`), `coffee_machine` 고스트 프리뷰 `emissive_lamp` 재질 보존(`model-contract.js`), `asset-loader.js` `onLoad`/`onError` → `notifyProgress()` 순서 보장 및 빈 `.gitkeep` 4개 정리(회귀 테스트 포함). 프런트엔드 **391/391**(`ast05-models.test.mjs` 포함)·Chromium **48/48**(SwiftShader, `AST-05` 신규 포함, AST-02/03 기대 개수 `37 → 39` 및 `tabletop` FX 탐색 갱신) 통과. 미확인: 실기기·모바일 성능 및 실제 Home Assistant 설치 환경 |
| AST-06 | 완료 | 우선순위가 높은 확장·손 소품 GLB **13종** 선별 제작·적용 완료(총 **242.0 KB**, **109 → 29 메시(-73.4%)**, **11,600 → 6,859 tris(-40.9%)**, `minY = 0.0000`, `COLOR_0` linear Uint8 정규화; 누적 GLB 25종 **586.4 KB**, 전체 바이너리 에셋 **759.5 KB / 0.74 MB** — 예산 **1.5 MB** 이내): `pet_bowl.glb`(small, 5→2, 672→472 tris, 12.3 KB, `primary_bowl`/`move_food`), `pet_bed.glb`(small, 3→2, 1,088→448, 11.9 KB, `primary_bolster`/`cushion_pad`), `scratching_post.glb`(small, 8→2, 1,452→440, 13.7 KB, `primary_base`/`rope_post`), `turntable.glb`(small, 5→2, 744→468, 19.7 KB, `primary_cabinet`/`move_disc`), `board_game.glb`(medium, 40→2, 3,036→788, 40.0 KB, `primary_table`/`chairs_board`), `washbasin.glb`(medium, 9→3, 1,256→712, 24.5 KB, `primary_cabinet`/`ceramic_basin`/`chrome_faucet`), `toaster.glb`(small, 4→2, 944→480, 18.2 KB, `primary_body`/`move_toast`), `floor_lamp.glb`(medium, 5→3, 260→444, 17.4 KB, `primary_pole`/`metal_base`/`emissive_shade`), `fan.glb`(medium, 8→3, 560→1,036, 34.2 KB, `primary_stand`/`guard_ring`/`move_blades`), `mailbox.glb`(small, 6→3, 296→212, 11.6 KB, `primary_box`/`post_trim`/`move_flag`), `umbrella_stand.glb`(small, 11→2, 240→467, 14.8 KB, `primary_pot`/`umbrellas`), `pet_ball.glb`(small, 2→1, 732→396, 10.0 KB, `move_ball`), `mug_cup.glb`(small, 3→2, 320→496, 13.8 KB, `primary_cup`/`move_lid`). **프로시저럴 유지 결정**: `sofa`(가변 폭 `targetW`에 따른 `armW`/`backD`/`cushionW`/`residentSeats` 동적 계산 및 공유 `pool.getCushion`+PBR `texFabric` 활용), 그 외 우선순위가 낮거나 동적 교체·애니메이션 비중이 큰 후보(`dog_cushion`, `cat_wand`, `easel`, `aquarium`, `game_console`, `rice_cooker`, `water_purifier`, `robot_vacuum`, `charging_station`, `circulator`, `humidifier`, `heater`, `alarm_clock`, `trash_bin`, `laundry_basket`, `vacuum_stand`, `dumbbells`, `addDish`, `parcel`, `paper`)는 예산과 유지보수성 측면에서 프로시저럴로 유지. `scene/model-contract.js`(`AST06_GLB_SPECS`, `mountPetBowl`/`mountTurntable`/`mountToaster`/`mountFloorLamp`/`mountMailbox`/`mountPetBall`, `mountGlbToPropGroup`), `scene/props.js`(`_addPracticalLamp` `shade` 반환), `scene/furniture-models.js`(`preserveOnGlbSwap`·`lastBowlLevel`·`lastFlagUp`·`buildCup` `ctx`), `scene/cup.js`(`mug_cup.glb` 동기/비동기 마운트 및 인스턴스별 `liquid` 복제), `scene/characters.js`(`addChoreProp` `ctx` 전달) 연동 완료. `ASSETS-LICENSE.md` 기록 완료. 전후 비교(Chromium SwiftShader, `quality = "high"`, `1280×800`, 13종 전체+음료 주민): `calls 335 → 256 (-79, -23.6%)`, `triangles 67,230 → 50,567 (-16,663, -24.8%)`, `geometries 162 → 118 (-44, -27.2%)`, `textures 33 → 33`. **독립 리뷰 완료 및 반영**: 캐시 히트 시 GLB 이중 마운트 방지(`furniture.js`·`cup.js`), `coffee_machine` 고스트 프리뷰 `emissive_lamp` 재질 보존(`model-contract.js`), `asset-loader.js` `onLoad`/`onError` → `notifyProgress()` 순서 보장 및 빈 `.gitkeep` 4개 정리(회귀 테스트 포함). 프런트엔드 **391/391**(`ast06-models.test.mjs` 포함)·Chromium **48/48**(SwiftShader, `AST-06` 신규 포함) 통과. 미확인: 실기기·모바일 성능 및 실제 Home Assistant 설치 환경 |
| AST-07 | 완료 | 2D 시각 확장 에셋 **23개**(총 **226.3 KB**; 누적 **85개 / 972.5 KB / 0.950 MB**, 예산 1.5 MB 이내): 해금 벽지 패턴 PBR 3세트(`wp_blush`·`wp_lavender`·`wp_gold`, 6장/51.0 KB, `low`에서는 단색 석고 복원), 야간 전용 스튜디오 IBL(`env/studio_ibl_night.png`, 17.8 KB, `sphere_avg ≈ 0.311`, 밤 전환 시 자동 교체·404 시 주간 폴백), 벽 액자 일러스트 8종 추가(`wall_art_5~8` 정물/풍경 15.0 KB + `wall_art_9~12` 명화 오마주 27.3 KB, 총 12종 분산 배치), 추억 도감 45종 클레이 배지 아틀라스(`sprites/memory_badges_atlas.webp`, 9×5 864×480, 50.5 KB, 404/미로드 시 이모지 폴백 유지), 보조 표면 PBR 3세트(`soil`·`pyeongsang_wood`·`ondol_hanji`, 6장/24.6 KB, `soil`은 HA-07 건조/바짝 마름 틴트 보존), 확장 파티클 아틀라스(`sprites/particles_extra_atlas.png`, 4×2 512×256, 39.9 KB, 커피 수증기·벽난로 불티 연동 및 폴백 유지). `diorama-materials.js`·`diorama-scene.js`·`scene/environment.js`·`scene/camera-render.js`·`scene/room.js`·`scene/wall-details.js`·`memory-cards.js`·`view/book.js`·`diorama.css`·`scene/pyeongsang.js`·`scene/warm-seats.js`·`scene/hobby.js`·`scene/plant-soil.js`·`scene/furniture-models.js`·`ASSETS-LICENSE.md` 갱신. 곡면 GLB 후보(5번)는 이번 PR에서 제외. 자체 검증: 프런트엔드 **1,273/1,273**, `ruff check` 통과, Chromium(SwiftShader) `AST-01~07` 및 추억 도감 **8/8** 통과(404 폴백·`low`↔`balanced` 토글·야간/주간 IBL 전환·45종 배지 로드 확인). 미확인: 실기기·모바일 성능 및 실제 Home Assistant 설치 환경(별도 독립 리뷰 없음). |
