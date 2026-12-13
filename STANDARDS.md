# 적용한 공통 규칙

- 표준: https://github.com/eigger/hass-repo-standards/tree/v1.3.3
- 참조 커밋 SHA: 39463345df66063305065891c32b184c41cfadc4
- Standards release: v1.3.3
- Resolved standards SHA: 39463345df66063305065891c32b184c41cfadc4
- 2026-12-13에 `verify-release`로 GitHub의 immutable/non-prerelease 발행과 peeled tag SHA를 확인했다. [중앙 릴리스](https://github.com/eigger/hass-repo-standards/releases/tag/v1.3.3)
- `integration / ha` 프로필과 `tests/components/homelife/`를 사용한다. 상세 검증은 [적용 점검표](ADOPTION_CHECKLIST.md)에 기록했다.
- 공개 소스 저장소는 `eigger/hass-homelife`이며 기본 브랜치는 `main`이다. 아래 검증은 최초 공개 전에 수행한 로컬 검증을 포함한다. GitHub Actions 실행 결과는 해당 커밋에서 확인한다.
- 첫 최소 지원은 Home Assistant 2026.9.3으로 선언했다. 2026.9.3과 2026.10.4에서 각각 실제 Home Assistant를 로드해 테스트했다.
- `system` 유형이며 별도 제품 분류는 생략한다. 기존 Home Assistant 조명을 사용하는 내부 시뮬레이션으로 제품별 통합이나 별도 엔티티를 제공하지 않는다.
- `ble_esl` 커밋 `e1731edca2660cd7077bf443c19603f850d80e5d`의 관리자 전용 패널 등록, 버전별 정적 파일 경로, 언로드 흐름을 참고했다. [ESL Manager 구현](https://github.com/eigger/hass-ble-esl/blob/e1731edca2660cd7077bf443c19603f850d80e5d/custom_components/ble_esl/designer/__init__.py)
- 런타임 Python 패키지 요구사항과 BLE 및 imagespec 연동은 없다. 실제 조명 서비스 호출에는 연결된 light 엔티티와 Home Assistant 사용자 컨텍스트를 사용한다.

## 예외

승인된 검사 예외 없음. 실물 조명과 HACS 원격 검증, 실제 GitHub Actions 실행, 채택 PR 및 중앙 현황표 반영은 대기 상태다.
