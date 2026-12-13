# 공통 규칙 적용 체크리스트

[판정 기준](https://github.com/eigger/hass-repo-standards/blob/v1.3.3/docs/checklist.md) · [표준과 예외](STANDARDS.md)

## 검토 대상

| 항목 | 값 |
|---|---|
| 작업 시점 | 2026-12-13 KST |
| 통합 | `homelife`, `0.2.0`, `custom_components/homelife/` |
| 검토 대상 | 최초 공개 전 로컬 작업 트리. 원격 CI 결과는 해당 커밋에서 확인한다. |
| 원격 / 기본 브랜치 | `eigger/hass-homelife` / `main` |
| 표준 | immutable `v1.3.3` / `39463345df66063305065891c32b184c41cfadc4`. 중앙 `verify-release`에서 `verified: remote` 확인 |
| 프로필 | `integration / ha`, `tests/components/homelife/` |
| 최소 지원 | 신규 선언 `2026.9.3` |
| 판정 | 로컬 구현과 검증 완료. 실물 및 원격 검증 대기 |

## 채택·구조·사용자 데이터

| 규칙 | 상태 | 근거 |
|---|---|---|
| GOV-01, GOV-02 | PASS | 중앙 릴리스 확인과 `inspect`, `plan --mode adopt`, `apply` 실행. README의 기존 한국어 본문은 한국어 README에 보존했다. 표준 문서, 설정, CI 핀이 같은 release/SHA를 사용한다. |
| GOV-03, GOV-04 | TODO | 채택 PR과 중앙 현황표 갱신은 별도 작업으로 남아 있다. 다른 리포지터리는 수정하지 않았다. |
| GOV-05 | PASS | 로딩, 타이머, 실제 조명 동작의 변경으로 독립 리뷰를 받았다. 초기 소등 복원, 지연 타이머, 재연결, 조명 명령, V1 스탠드 폼과 침실 천장등 단독 진행을 검토하고 수정했다. 독립 검증자가 최소 HA에서 26개 테스트를 다시 실행해 통과했다. |
| HA-01~HA-07, HA-13 | PASS | 단일 UI config entry, 관리자 WebSocket, 버전별 패널 정적 경로, 실시간 light 이벤트, 타이머 및 언로드 정리를 확인했다. Store v2로 V1 침실과 조명 연결을 복원하고 평면도, 문과 천장등을 추가한다. V1 저장 데이터로 마이그레이션을 검증했다. |
| HA-02 | PASS | `system` 통합으로 분류하고 `categories` 키 생략 근거를 `.hass-standards.json`에 기록했다. |
| HA-08~HA-10 | N/A | 자체 HA 엔티티, BLE, 외부 장치 프로토콜과 라이브러리 통합이 없다. |
| HA-11, HA-12 | PASS | config flow 문자열과 en/ko 번역이 일치한다. 패널은 en/ko 문구를 사용하고 테스트에는 가상 조명을 사용한다. |

## 실제 HA 테스트·호환성·의존성

| 검증 | 환경 | 결과 |
|---|---|---|
| 현재 pytest 플러그인 환경 | Python 3.14.5, HA 2026.10.4, pytest HA 플러그인 0.13.375, frontend 20260930.5 | PASS, 26개 |
| 정확한 최소 HA | Python 3.14.5, HA 2026.9.3, pytest HA 플러그인 0.13.366, frontend 20260826.7 | PASS, 26개 |
| 설치 의존성 | 위 두 환경에서 각각 `uv pip check` | PASS |
| 브라우저 | Chromium 데스크톱 1200px 및 모바일 390px, 모의 WebSocket으로 패널 실행 | PASS, 기존 스탠드 연결, 방 추가·공유 문, 천장등 추가·이동·연결, 실제 조명 상태에 따른 공간 밝기 반영 |
| 실물 조명 | 사용자의 실제 조명은 조작하지 않았다. HA 테스트에서 조명 상태 피드백과 서비스 경계만 대체했다. | TODO |

두 HA 환경에서 `python -m pytest tests/components/homelife/ -q`를 실행했다. HA 로더, config entry manager, 실제 HTTP와 WebSocket, 상태 이벤트, 저장 복원으로 검증했다. 같은 시각에 다른 피로가 남긴 책의 위치, 잘못된 위치 및 조명 요청 거부, 초기 꺼짐과 이후 새 소등, 방 배치 충돌, 가상 천장등만 켠 침실에서의 독서, 복수 공간에 연결된 같은 실제 조명의 상태 동기화와 V1 저장 데이터 복원을 포함한다. skip이나 xfail은 없다. 추가 런타임 패키지 최저 버전 검증은 해당 없음이다.

## HACS·CI·의존성 업데이트

| 검증 | 상태 | 근거 |
|---|---|---|
| 중앙 형식 검사 | PASS | `python scripts/check_integration.py <target> --check` 및 표준 체크아웃의 `python scripts/check_repository.py` |
| 린트 | PASS | Ruff 0.17.1 `check .`, `format --check .`, actionlint 1.7.12, Node 구문 검사 |
| Hassfest | PASS | 공식 HA Core 2026.10.4 소스의 `python -m script.hassfest --action validate --integration-path <target>/custom_components/homelife`, 통합 1개 중 invalid 0개 |
| HACS 구조 및 ZIP | PASS | 중앙 `build_release_zip.py`로 격리된 로컬 테스트용 Git 복제본의 `v0.2.0` ZIP을 만들고 `unzip -t`로 통합 루트와 패널 자산을 확인했다. 기본 목록 등재와 릴리스는 대기 상태다. |
| 브랜딩 | PASS | `custom_components/homelife/brand/icon.png`는 이 작업에서 그린 오리지널 256×256 RGBA PNG다. |
| HACS action, Validate, Tests, Standards, Release | TODO | 원격 대상과 같은 커밋의 CI 증거를 확인하지 못했다. 로컬 Hassfest는 공식 GitHub Actions job의 성공을 대신하지 않는다. |
| DEP-03~DEP-05, CI-09~CI-10 | N/A | 갱신할 별도 manifest 패키지가 없다. Dependabot의 테스트 최소 파일 제외는 유지한다. |

## README·자산

양언어 안내는 수동 설치와 첫 플레이를 설명한다. GitHub 저장소와 지원 페이지는 공개 경로로 연결했다. HACS에 필요한 ZIP 릴리스 검증은 별도 작업이다. BLE 및 imagespec 전용 문서와 실행 계약은 해당 없음이다.

내장 ImageGen으로 생성한 무손실 WebP [한국 아파트 테마 자산](custom_components/homelife/frontend/themes/korean-apartment)과 [공용 투명 스프라이트 시트](custom_components/homelife/frontend/room-sprites.webp)를 사용했다. 미닫이 창, 마루, 조각보 액자를 넣은 침실과 밥솥·싱크대가 있는 주방, 소반과 방석이 있는 거실, 타일을 깐 화장실의 배경을 사용한다. 테마 등록은 [themes.js](custom_components/homelife/frontend/themes.js)에, 평면도의 벽·문과 조명 상태는 별도 모델에 둔다.

승인된 예외는 없다.
