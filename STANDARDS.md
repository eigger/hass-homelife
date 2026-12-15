# 저장소 표준

- 적용 프로필은 `integration / ha`다. 표준 채택 근거와 검증 범위는 [적용 점검표](ADOPTION_CHECKLIST.md)에 기록한다.
- 참조 커밋 SHA: 39463345df66063305065891c32b184c41cfadc4
- Standards release: v1.3.3
- Resolved standards SHA: 39463345df66063305065891c32b184c41cfadc4

표준 릴리스와 커밋은 [`.hass-standards.json`](.hass-standards.json)과 공통 CI에서 고정한다. 최초 채택 시 `verify-release`로 immutable 릴리스와 태그의 커밋을 확인했다. [공통 표준 릴리스](https://github.com/eigger/hass-repo-standards/releases/tag/v1.3.3)

HomeLife는 Home Assistant 내에서 시뮬레이션을 실행하는 `system` 통합이다. 기존 엔티티의 상태와 서비스를 사용하며 자체 엔티티나 별도 런타임 Python 패키지 요구사항은 없다. 최소 지원 버전은 [`hacs.json`](hacs.json)에 선언한다. 관리자 전용 패널, 버전별 정적 경로, 언로드 흐름은 [ESL Manager 구현](https://github.com/eigger/hass-ble-esl/blob/e1731edca2660cd7077bf443c19603f850d80e5d/custom_components/ble_esl/designer/__init__.py)을 참고했다.

## 예외

승인된 검사 예외는 없다.
