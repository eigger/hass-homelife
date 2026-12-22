# 주민 행동별 모션 구현 에이전트 지시서

[구현 설계와 진행 상황](RESIDENT-ACTION-DESIGN.md) · [기존 동작 설계](RESIDENT-MOTION-DESIGN.md) · [전체 개발 순서](GAME-DESIGN.md#전체-개발-순서) · [저장소 지침](../AGENTS.md)

## 1. 복사해서 전달할 요청

> docs/RESIDENT-ACTION-DESIGN.md와 docs/RESIDENT-ACTION-AGENT.md에 따라 ACT-01~03과 ACT-09를 구현해 주세요. 기본 도형 컵과 GLB의 잡는 지점을 먼저 확인하고, 물·커피·정수기 동작을 구분해 주세요. 자동 검사와 Chromium 전후 비교를 마친 뒤 진행 상황과 남은 제약을 갱신해 주세요.

> 음료 작업이 끝났다면 같은 두 문서에 따라 ACT-04~08을 구현해 주세요. 일반 간식과 조리한 음식, 손에 들고 먹는 경우와 식탁에서 먹는 경우를 구분하고 운반·착석·중단까지 검증해 주세요.

> 5차 이후에는 같은 두 문서에 따라 6차 ACT-37~46을 구현해 주세요. 상대 주민·발화·반려동물 입력이 화면에 전달되는지 먼저 확인하고, 두 주민의 박자와 시선이 맞는지 검증해 주세요.

> 10차 이후에는 같은 두 문서에 따라 11차 ACT-67~69를 구현해 주세요. 보드게임의 접히는 판과 정리 상자, 말을 잡는 기준점을 먼저 만들고, 구현한 항목은 누락 방지 검사의 `GAPS`에서 지워 주세요. 이후 차수도 같은 방식으로 진행해 주세요.

특정 ID를 지정하면 해당 범위와 필요한 선행 조건부터 확인한다. 지정 없이 다음 작업을 요청하면 저장소의 전체 개발 순서를 따른다. 기본은 메인 에이전트 단독 작업이다.

## 2. 작업 시작

1. `git status -sb`와 현재 커밋을 확인한다. 진행 표와 코드가 다르면 기본 브랜치와 열린 PR을 대조한다. 기존 변경을 보존한다.
2. [스냅숏](../custom_components/homelife/room_snapshot.py)에서 입력 조합을 찾고 [주민 조립](../custom_components/homelife/frontend/scene/characters.js)에서 실제로 생성되는 소품과 유효 가구를 확인한다. 같은 이름의 제안 동작이 서버에 있다고 가정하지 않는다.
3. [브라우저 픽스처](../tests/browser/fixture.html)에 현재 스냅숏 형태로 장면을 재현한다. 변경 전 카메라·모델·시각·주민 위상을 기록해 변경 후 같은 조건으로 비교한다. 실제 HA 기기를 조작하지 않는다.
4. `custom_components/homelife/frontend/` 아래에서 아래 표의 담당 코드를 먼저 확인한다. 기존 기능이 완료 장면을 충족하면 중복 구현을 피하고 검증 근거를 남긴다.

| 책임 | 우선 확인할 파일과 심볼 |
|---|---|
| 입력 전달 | `scene/characters.js`의 `addChoreProp`, `built.mealKind`, `built.filling` 및 `scene/camera-render.js`의 일반·모션 감소 경로 |
| 기준점과 소유권 | `scene/cute-head.js`, `scene/character-rig.js`의 `attachProp`, `scene/cup.js`의 `buildCup`, `scene/kitchen.js`의 `addDish` |
| 자세와 전환 | `character-motion.js`의 `applyCharacterMotion`, `scene/pose-table.js`의 `poseKeyOf`·`beatAt`·`USE_BEATS`, `scene/arm-ik.js`, `scene/pose-blend.js` |
| 가구 반응 | `scene/leisure-effects.js`와 기존 머신·수전·조리 기기 효과 |

## 3. 구현 순서

### 음료

- **ACT-01** — 기본 도형과 실제 GLB에서 컵 상단·손잡이 또는 옆면·위쪽 방향을 확인한다. 손잡이가 화면 반대편에 있다는 이유만으로 모델을 일괄 회전하지 않는다. 손에 든 컵과 머신에 놓인 컵이 `buildCup`을 공유하므로 잡는 보정은 운반용에만 적용한다. 이동 중 기존 자세가 손 소켓을 해제하는 경로도 검사한다.
- **ACT-02** — 박자의 접근·접촉·복귀를 분리한다. 컵을 높이는 동안은 세워 두고 입에 닿을 때만 가장자리를 중심으로 기울인다. 고개가 컵을 따라 도는 부호와 손 목표를 옆에서 확인한다. 기존 `upright`를 공통으로 해제하면 사료 봉지와 물뿌리개도 영향을 받는다.
- **ACT-03** — 물의 손 위치 계산을 공유하고 커피의 불기와 멈춤만 다르게 둔다. `brew`, 자리로 이동, `sip`, 인사 후 복귀까지 한 장면에서 확인한다.
- **ACT-09** — 유효한 `filling`을 최초 배치·도착·매 프레임·모션 감소 경로에 일관되게 전달한다. 출수구와 컵의 위치가 맞는 구간에만 물줄기를 보인다. 가구가 사라지면 이전 목표를 지운다.

### 식사

- **ACT-04** — `meal_kind`가 없는 일반 간식도 포함한다. `served`만 검사하면 일반 간식이 빠진다. 기존 `dish` 위치 갱신과 새 자세가 한 프레임에 같은 소품을 두 번 움직이지 않도록 소유자를 정한다. 조리 중 팬·김·주걱·행주를 보존한다.
- **ACT-05·06** — 빵은 접시와 분리하고 과일은 잎까지 묶는다. 모형 자식 배열 순서에 의존하지 말고 생성 시 참조를 보관한다. 손에 올린 한입과 접시 위 음식의 중복을 확인한다.
- **ACT-08 → ACT-07** — 운반 자세부터 만든 뒤 도착·착석 전환에 연결한다. 식탁은 실제 좌석과 손이 닿는 배치에서만 사용한다. 같은 식탁의 두 주민이 한 그릇을 공유하거나 서로의 식기를 지우지 않도록 한다. 자리와 가구가 바뀌는 경우도 포함한다.

### 후속 행동

- **ACT-10~18**의 접촉·박자는 [작업 동작](../custom_components/homelife/frontend/scene/work-motion.js)과 가구의 `userData.contacts`를 참고한다. **ACT-19~23**은 [일과와 휴식](../custom_components/homelife/frontend/scene/rest-motion.js)의 책장·리모컨·입력 장치·이불과 기존 좌석·침대 전환을 함께 확인한다.
- **ACT-24~36**은 [가사와 취미 동작](../custom_components/homelife/frontend/scene/chore-motion.js)과 [손 소품](../custom_components/homelife/frontend/scene/chore-props.js)을 참고한다. 가구 효과는 `choreTime`으로 같은 시각을 쓴다. 가동부가 없으면 지원 가능한 손동작과 모델 보완 범위를 구분한다.
- **ACT-37~46**은 [상호작용과 감정 동작](../custom_components/homelife/frontend/scene/social-motion.js)을 참고한다. [생활 연출 지시서](LIFE-DIRECTION-AGENT.md)의 발화·표정과 기존 반응 입력을 따른다. 반려동물은 전용 리그로 검증한다. 표현을 위해 행동 선택이나 감정 수치를 변경하지 않는다.
- 공통으로 매 프레임 형상·재질·임시 벡터 생성을 피한다. 소품을 손에 옮겼다면 행동 종료 시 원래 소유권과 변환을 복구한다. 공유 모델이나 재질을 주민별로 직접 수정하지 않는다.

<a id="checks"></a>

## 4. 검증과 완료 판정

### 자동 검사

저장소 루트에서 변경한 범위의 테스트부터 실행한다. 아래는 음료·식사 묶음의 시작점이다.

```powershell
node --test tests/frontend/pose-table.test.mjs tests/frontend/character-motion.test.mjs tests/frontend/pose-blend.test.mjs
node --test tests/frontend/coffee-machine.test.mjs tests/frontend/leisure-objects.test.mjs tests/frontend/activity-effects.test.mjs tests/frontend/pose-migration.test.mjs
npm test
npm run test:browser
```

- [자세 테스트](../tests/frontend/pose-table.test.mjs)의 기존 컵 상승·정지 수직 검사에 접촉 검사를 추가한다. 새 자세를 등록할 때 목록과 이관 테스트를 확인하고 의도한 변경만 기대값에 반영한다.
- 몸 기준 좌표에서 컵 높이를 `H`로 두고 최소 두 주기의 준비·접촉·복귀와 경계 양쪽을 고정 시각으로 검사한다. 초깃값으로 운반·휴식 중 수직 오차 5° 이내, 접촉 정점에서 얼굴 쪽으로 25~40°, 입과 지정한 가장자리 간격 0.15H 이내를 목표로 한다. 손과 지정한 잡는 지점의 간격도 0.15H 이내로 확인한다. 수치는 모델 실측과 화면을 보고 조정하고 이유를 기록한다.
- 손을 올린 높이만으로 판정하지 않는다. 컵 윗방향을 주민 좌표에 투영해 얼굴 쪽인지 확인한다. 식사는 음식 표면 → 입 → 복귀 순서, 숟가락 끝과 입의 최소 거리, 받친 그릇의 안정성, 소품 개수를 검사한다. 고개를 돌린 상태와 다른 주민 회전·배율에서도 재현한다.
- 모션 감소는 다른 시각에도 같은 안정 자세인지, 이전 동작의 회전이 남지 않는지 확인한다. 인사·선택·행동 교체·가구 제거·비동기 GLB 교체 뒤 소품 중복, 순간 이동, 잔여 효과를 검사한다.

### Chromium과 자체 리뷰

[기존 브라우저 테스트](../tests/browser/diorama.test.mjs)에 해당 장면을 추가한다. 임의 대기 시간에 의존하지 않고 박자별 고정 시각과 실제 모델 로드 여부를 확인한다.

| 장면 | 직접 확인할 내용 |
|---|---|
| 전체 보기와 근접 측면 | 말풍선 없이 행동이 읽히고 입·손·얼굴에 관통이나 큰 틈이 없다 |
| 서기·앉기·이동·도착 | 운반 중 쏟지 않고 앉을 때 소품이 튀지 않는다 |
| 커피 머신과 정수기 | 컵 중복이 없고 물줄기와 컵이 맞는다 |
| 식탁 두 자리·가구 없는 식사 | 자리별 음식과 손이 맞고 다른 주민의 음식이 사라지지 않는다 |
| 기본 도형·GLB·단순 리그·모션 감소 | 지원 경로마다 자세가 안정적이고 콘솔 오류가 없다 |

## 5. 인계

- 최종 diff를 직접 검토하고 [진행 표](RESIDENT-ACTION-DESIGN.md#6-진행-상황)와 [전체 개발 순서](GAME-DESIGN.md#전체-개발-순서)에 완료 범위와 다음 작업을 반영한다. 다른 우선 작업이 있으면 보존한다.
- 완료 ID, 자동 검사 결과, 실제 화면에서 확인한 모델과 시점, 미검증 조건, 다음 ID와 선행 조건을 남긴다. 자체 점검과 독립 리뷰를 구분한다.
- 핵심 행동 규칙이나 저장 형식 변경이 필요해지면 별도 범위로 기록한다. 해당 변경을 진행하는 PR은 저장소 지침에 따라 pytest·Ruff와 구현에 참여하지 않은 에이전트의 머지 전 리뷰를 거친다.
