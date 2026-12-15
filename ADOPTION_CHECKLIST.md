# 공통 표준 적용 기록

HomeLife는 `integration / ha` 프로필을 사용한다. 적용한 표준 버전과 예외는 [저장소 표준](STANDARDS.md)에서 확인한다. [공통 판정 기준](https://github.com/eigger/hass-repo-standards/blob/v1.3.3/docs/checklist.md)

## 최초 채택

2026-12-13에 `homelife` 0.2.0을 대상으로 표준을 채택했다. 당시 Home Assistant 2026.9.3과 2026.10.4에서 백엔드 테스트를 각각 실행했으며, Chromium에서는 모의 WebSocket으로 패널을 검증했다. 도구 버전, 검증 범위, 당시 남은 작업과 자산 기록은 [최초 적용 점검표](https://github.com/eigger/hass-homelife/blob/f65f680d97bdb1c7dda202e87decbca3d9a6f446/ADOPTION_CHECKLIST.md)에서 확인할 수 있다.

## 구현 기준점 검증

2026-12-15에 디자인과 구현을 확인한 기준은 [`main`의 `cfc31f4`](https://github.com/eigger/hass-homelife/commit/cfc31f41c34ec5522cf2db2143af9677dbc769aa)다. 다음 GitHub Actions 실행은 해당 커밋에서 성공했다.

- [Tests](https://github.com/eigger/hass-homelife/actions/runs/49451424794)에서 현재 및 최소 지원 Home Assistant 환경을 검증했다.
- [Frontend](https://github.com/eigger/hass-homelife/actions/runs/49451424469)에서 프런트엔드 단위 테스트와 Chromium 테스트를 실행했다.
- [Validate](https://github.com/eigger/hass-homelife/actions/runs/49451424853)와 [Standards](https://github.com/eigger/hass-homelife/actions/runs/49451424452)에서 HACS, Hassfest, 저장소 표준을 검사했다.
