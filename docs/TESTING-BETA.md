# Testing the HomeLife beta / HomeLife 베타 테스트

## English

`v0.1.2-beta.1` is a test pre-release for **Home Assistant 2026.9.3 or later**. Automated tests do not replace checking the integration in a running Home Assistant installation. These checks are a test plan, not a claim that a real installation has already been tested.

1. Back up your Home Assistant configuration and HomeLife data. In HACS, find HomeLife and select **Download** or **Redownload** from its menu. Under **Need a different version?**, select `v0.1.2-beta.1`, download it, and restart Home Assistant. See the [HACS version selection guide](https://www.hacs.xyz/docs/use/repositories/dashboard/#downloading-a-specific-version-of-a-repository). Keep the existing integration entry when upgrading.
2. Open HomeLife's sidebar panel and dashboard card. Confirm that an existing home, residents, device links, and settings load; check Home Assistant logs and the browser console for errors. Restart Home Assistant and check that the saved home still opens.
3. In **Edit**, place, rotate and save a washbasin, shower booth and toilet with unobstructed entrances; reopen the panel and check their placement. Add people and a pet if needed. Avoid resetting an existing home to perform this test.
4. In **Live**, observe residents over time. Check washbasin stages, a private shower followed by a towel, and private toilet use followed by a flush and hand washing when a basin in the same room is free. These are autonomous choices and may take time; a toilet's ordinary cycle is approximately four hours. Confirm the occupant is hidden from different camera angles, and try reduced-motion mode.
5. With two people and one fixture, check that it has at most one user and that the other continues another activity. Try blocking an entrance and removing a fixture during use; check that residents do not remain visibly exposed inside an enclosure and effects clear. A blocked or long route can skip a visual stage. A busy or missing basin causes toilet hand washing to be skipped; a scheduled wash can retry if the basin is occupied.
6. Check a pet bowl, bed, cat tree or ball and an ordinary resident activity. Confirm that virtual chores do not operate real devices. Inspect the Home Assistant logs and browser console again, and report the version, layout, resident state, local time, observed behavior, and steps to reproduce any issue.

Interaction progress for bathroom fixtures and some pet actions is held in memory and can reset after a restart. Keep a record of what was actually observed, including steps that could not be reproduced.

## 한국어

`v0.1.2-beta.1`은 **Home Assistant 2026.9.3 이상**을 위한 테스트 프리릴리스입니다. 자동 테스트 통과와 실제 Home Assistant 설치 환경에서의 확인은 별개입니다. 아래 항목은 테스트 계획이며 실기기 확인이 이미 완료되었다는 뜻이 아닙니다.

1. Home Assistant 설정과 HomeLife 데이터를 백업합니다. HACS에서 HomeLife 메뉴의 **Download** 또는 **Redownload**를 누르고 **Need a different version?**에서 `v0.1.2-beta.1`을 선택해 다운로드한 뒤 Home Assistant를 재시작합니다. [HACS 버전 선택 안내](https://www.hacs.xyz/docs/use/repositories/dashboard/#downloading-a-specific-version-of-a-repository)를 참고하세요. 업데이트할 때 기존 통합 항목은 유지합니다.
2. HomeLife 사이드바와 대시보드 카드를 열어 기존 집, 주민, 기기 연결과 설정이 표시되는지 확인합니다. Home Assistant 로그와 브라우저 콘솔의 오류를 살펴보고 재시작 후에도 저장된 집이 열리는지 확인합니다.
3. **편집**에서 세면대, 샤워부스, 변기를 출입구가 막히지 않게 배치하고 회전·저장한 뒤 패널을 다시 열어 위치를 확인합니다. 필요하면 사람과 반려동물을 추가합니다. 테스트를 위해 기존 집을 초기화하지 않습니다.
4. **라이브**에서 시간을 두고 주민을 관찰합니다. 세면대 단계, 가려진 샤워와 이후 수건 사용, 가려진 변기 사용과 물 내림, 같은 방 세면대가 비었을 때의 손 씻기를 확인합니다. 자율 행동이므로 시간이 걸릴 수 있으며 변기의 일반 주기는 약 4시간입니다. 여러 카메라 각도와 모션 감소 모드에서도 가림을 확인합니다.
5. 사람 둘과 가구 하나로 동시 점유가 없는지, 다른 주민이 일과를 이어가는지 확인합니다. 출입구를 막거나 사용 중 가구를 삭제해 주민이 가림막 안에서 노출된 채 남지 않고 효과가 정리되는지도 확인합니다. 경로가 막히거나 이동이 길면 화면 단계가 생략될 수 있습니다. 세면대가 없거나 사용 중이면 변기 뒤 손 씻기를 건너뛰며, 일반 세면은 점유 시 나중에 재시도할 수 있습니다.
6. 반려동물 식기·침대·캣타워·공과 일반 주민 행동도 살펴보고 가상 집안일이 실제 기기를 작동시키지 않는지 확인합니다. Home Assistant 로그와 브라우저 콘솔을 다시 확인하고, 이상이 있으면 버전, 방 배치, 주민 상태, 현지 시각, 관찰 결과와 재현 절차를 함께 기록합니다.

욕실 가구와 일부 반려동물 행동의 진행 상태는 메모리에만 저장되어 재시작 시 초기화될 수 있습니다. 실제로 관찰한 내용과 재현하지 못한 항목을 구분해 기록하세요.
