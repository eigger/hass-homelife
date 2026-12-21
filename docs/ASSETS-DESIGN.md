# HomeLife 디오라마 에셋 도입 설계

[전체 개발 순서](GAME-DESIGN.md#전체-개발-순서) · [구현 에이전트 지침서](ASSETS-AGENT.md) · [그래픽 개선 설계](GRAPHICS-DESIGN.md)

**상태** — AST-01~06 설계 완료, 구현과 성능 검증은 모두 미착수. 에셋 작업을 지정하면 AST-01부터 시작한다. 전체 프로젝트의 우선순위는 게임 설계에서 관리한다.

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
| AST-01 | 미착수 | 로더·캐시·폴백·진행률 연동 필요 |
| AST-02 | 미착수 | PBR 12세트 제작 및 마감재 호환 검증 예정 |
| AST-03 | 미착수 | IBL·벽 액자·입자/데칼 아틀라스 검증 예정 |
| AST-04 | 미착수 | 로컬 GLB 로더 선정 및 노드 계약 검증 예정 |
| AST-05 | 미착수 | 핵심 12종 GLB 제작 및 드로우콜 측정 예정 |
| AST-06 | 미착수 | 확장·손 소품 선별 적용 여부 검토 예정 |
