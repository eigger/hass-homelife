# 저장소 표준

- 적용 프로필은 `integration / ha`다. 표준 채택 근거와 검증 범위는 [적용 점검표](ADOPTION_CHECKLIST.md)에 기록한다.
- 참조 커밋 SHA: fea0ccb1a8457672a21750ed84c27fb1875742f5
- Standards release: v1.4.0
- Resolved standards SHA: fea0ccb1a8457672a21750ed84c27fb1875742f5

표준 릴리스와 커밋은 [`.hass-standards.json`](.hass-standards.json)과 공통 CI에서 고정한다. 최초 채택 시 `verify-release`로 immutable 릴리스와 태그의 커밋을 확인했다. [공통 표준 릴리스](https://github.com/eigger/hass-repo-standards/releases/tag/v1.4.0)

HomeLife는 Home Assistant 내에서 시뮬레이션을 실행하는 `system` 통합이다. 기존 엔티티의 상태와 서비스를 사용하며 자체 엔티티나 별도 런타임 Python 패키지 요구사항은 없다. 최소 지원 버전은 [`hacs.json`](hacs.json)에 선언한다. 관리자 전용 패널, 버전별 정적 경로, 언로드 흐름은 [ESL Manager 구현](https://github.com/eigger/hass-ble-esl/blob/e1731edca2660cd7077bf443c19603f850d80e5d/custom_components/ble_esl/designer/__init__.py)을 참고했다.

## 프런트엔드 CI

[Frontend](.github/workflows/frontend.yml)는 중앙 표준 v1.4.0의 검증된 PR 병합 판정을 [별도 스크립트](.github/scripts/frontend_merge.py)로 적용한다. 일반 `main` push에서 병합 PR이 하나이고, PR의 마지막 커밋이 직전 `main`을 포함하며 병합 결과와 파일 트리가 같아야 한다. 해당 커밋의 최신 Frontend PR 실행에서 단위 테스트와 Chromium 6개 작업의 테스트 단계가 모두 성공했을 때만 중복 실행을 생략한다. `changes` 작업은 근거가 된 실행 링크를 요약에 남긴다.

브랜치 자동 삭제 뒤에도 PR 번호와 대상 브랜치를 대조할 수 있도록 실행 이름에 두 값을 남긴다. PR, 직접 push, 강제 push, 수동 실행과 증거를 확인할 수 없는 경우에는 기존 경로 조건에 따라 검사한다. 실행 이름, 작업 이름, 테스트 단계 이름 또는 분할 수를 변경할 때는 `frontend_merge.py`의 판정도 함께 갱신한다. 병합 뒤 다시 검사하려면 Actions에서 Frontend를 수동 실행한다.

## 예외

### HL-CI-01

- `CI-04` 중 [tests.yml](.github/workflows/tests.yml)의 `current`·`minimum` 호출에만 변경 파일 판정과 실행 조건을 허용한다. v1.4.0 전환 시 예외를 재검토해 [프런트엔드 전용 파일](.github/scripts/backend_changes.py)만 바뀐 경우로 좁혔다. 이때 HA 검사와 해당 Ruff 작업을 생략하고 [Frontend](.github/workflows/frontend.yml)에서 Node.js 단위 테스트와 Chromium 테스트를 실행한다.
- 그 외 변경은 [중앙 실행 조건](https://github.com/eigger/hass-repo-standards/blob/v1.4.0/docs/ci.md#테스트-생략)을 따른다. 문서·버전 변경과 검증된 PR 병합의 pytest 생략 여부는 중앙에서 결정한다. 수동 실행, 강제 push, 빈 비교와 비교 실패 시에는 두 환경을 모두 호출한다. 브랜치 보호와 Standards·HACS·hassfest 검사는 유지한다.
- 승인 및 담당자 eigger, 2026-12-21 KST. HomeLife v0.1.6-beta.5 릴리스 작업 세션에서 “승인합니다. HomeLife tests.yml에만 적용”으로 승인했다. 중앙 워크플로가 경로별 실행을 지원하거나 검사 대상·필수 검사 이름이 바뀌면 재검토한다. 필요하면 Actions에서 Tests를 수동 실행한다.
