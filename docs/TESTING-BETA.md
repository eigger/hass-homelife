# HomeLife installation checks / HomeLife 설치 확인

## English

`v0.1.6-beta.6` requires **Home Assistant 2026.9.3 or later**. Automated tests do not replace checking the integration in a running Home Assistant installation. These checks are a test plan, not a claim that a real installation has already been tested.

1. Back up your Home Assistant configuration and HomeLife data. In HACS, find HomeLife and select **Download** or **Redownload** from its menu. Under **Need a different version?**, select `v0.1.6-beta.6`, download it, and restart Home Assistant. See the [HACS version selection guide](https://www.hacs.xyz/docs/use/repositories/dashboard/#downloading-a-specific-version-of-a-repository). Keep the existing integration entry when upgrading.
2. Open HomeLife's sidebar panel and dashboard card. Confirm that an existing home, residents, device links, and settings load; check Home Assistant logs and the browser console for errors. Restart Home Assistant and check that the saved home still opens.
3. In **Edit**, place, rotate and save some of the new objects: thermometer, humidifier, fan or circulator, heater, electric blanket (on a bed or sofa), charging station, dryer, dishwasher, water purifier, doorbell, mailbox, wall calendar, alarm clock, umbrella stand, battery box and smart panel. Reopen the panel and check their placement. Avoid resetting an existing home to perform this test.
4. Link the objects to your devices where you have them: an air purifier power switch, a dehumidifier or humidifier, floor heating or a heater, a washer, dryer or dishwasher status sensor, a fridge door sensor, a doorbell event, a mailbox sensor, a calendar, an alarm timestamp sensor and battery sensors. Check that the object shows the device's state, such as a thermometer reading, a status light or a door glow.
5. In **Live**, observe residents over time while the devices change state. Check short reactions to an air purifier, floor heating, a running or finished machine, an open fridge door, a doorbell, mail, a calendar event, an alarm, rain and low batteries. A device that stays on for hours should only draw residents for short moments, and a finished machine is unloaded by one person. Try reduced-motion mode.
6. Leave some objects unlinked, or make the linked entity unavailable, and check that residents continue with virtual routines (refilling a humidifier, checking the mail, glancing at the calendar or panel) and that nothing operates a real device. Inspect the Home Assistant logs and browser console again, and report the version, layout, linked entities, resident state, local time, observed behavior, and steps to reproduce any issue.
7. In **Edit**, click an existing room or object and check that its edit controls open. Add a room and drag its preview along a wall. Apply a valid placement and verify that cancelling a second move preserves the saved layout. Move a door and check that the highlighted wall slot matches the saved position. Try deleting a doorway that is the only route to a room and verify that the editor explains the restriction.
8. Watch a resident walk around a corner, sit and go to bed. Check that the resident stops at the destination and a pet circles its bed only once before settling. Try reduced motion and check that poses update without a walk. On mobile, pan the camera with sensors visible and check for overlapping labels and thought bubbles.
9. Place a cat wand or dog cushion in a room with a person and the matching pet. Leave both sides clear. When both are free, look for the cat jumping for the feather or the dog leaning into a stroke. Check the panel and card again when play ends.
10. When a resident finishes a creative project, display the work and restart Home Assistant. Check that the work and its placement are preserved. Compare a household event on the panel and card, and try turning the panel’s automatic camera on and off.
11. Open today's scenes in the journal. Check that up to three entries appear for the Home Assistant local date. Try the artwork or feather shortcut when available. Remove the artwork or wait for the feather to expire and check that the shortcut disappears.
12. Watch a human resident cook, go to bed and wake up. Check that the apron and pajamas clear when appropriate. Try white in the resident editor. With two free desks away from the TV, move a lit lamp between them. Observe several reading turns and record which desk is chosen.
13. Place a ball in a room with an available pet. Select ⚾ in Live and drag onto empty floor. Check that only one pet approaches and the ball returns after 10 seconds. Try Escape, a cancelled touch, a 15-second pause and simultaneous throws from two clients. During fetch or the sofa event, check that the same ball cannot be thrown again. Confirm that no linked device changes state.
14. Open the dashboard card with a resting resident facing the camera. Keep at least half the scene visible for two seconds after the camera stops. Look for brief eye contact without a wave or a selection.
15. If testing [MCP diagnostics](../README.md#mcp-diagnostics-for-administrators), check that the tool list starts empty. Enable diagnostics as an administrator and try `get_daily_summary` after the next tick. With virtual interactions enabled, preview a greeting and verify it only runs after selecting the proposal and saving in HomeLife settings. Disable both options and check that previous calls are denied.
16. While diagnostics are enabled, run `simulate` twice on the same clone with `mode="full"`, `steps=96`, seed 0 and the same weather. Check that both reports match, activity seconds total 86,400 and `inspect_clone` still reports the initial needs.
17. Watch two residents drink at a purifier and a nearby fridge on both the panel and the card. Check that they stand apart. With motion enabled, check that residents approaching a doorway from opposite sides can pass when there is space to step aside.
18. Enable **Auto cutaway** and focus on a room behind a shared wall. Switch back to the whole home and rotate the camera. Check that the entire shared wall and door frame return to full height and only exterior walls facing the camera lower.
19. Switch between Low, Balanced and High. Check that the head and outer ears of a white cat match its coat. Focus the 3D view and hold WASD, an arrow key or a direction button. Confirm smooth camera motion and release the control to stop. Check that arrow keys in settings leave the camera still.
20. Drag a thermometer, doorbell, wall calendar, smart panel, boiler thermostat or wall AC toward a wall. Check the facing direction, use Rotate to change walls and confirm that doors and windows stay clear. Resize the room and restart. Check the attachment and entity link on the panel and card.
21. Link the thermostat and both AC models to climate entities. Check current and target temperatures, the heating light, and airflow while running and idle. Check the new bathroom fixtures and make sure small appliances sit on their tables.
22. On a phone, rotate the home in Balanced mode at 30 FPS. Check that the entry stays upright, the curtains flank joined windows and each window opens independently. Move a window in Edit and verify that furniture and wallpaper are preserved.
23. Compare the panel and card while a resident washes, cooks, refills a pet bowl or hangs laundry. Check that hands and props move smoothly into place and the water, steam, food and towels follow the activity. Watch for a brief icon above an unselected resident. Try reduced motion and check that the icon disappears without fading.
24. In Edit, move a light or a piece of furniture between valid and blocked positions. Check that the outline changes from green to red and disappears when you cancel and clear the selection. In Live, check that light halos follow the device state.
25. With motion enabled and Balanced quality, look for fading footprints when a resident walks near the entrance in the rain. Check that they stay on the floor or rug. On High, rotate the camera on a sunny day and check that shafts of light stay inside rooms with sunlit windows and disappear at night.

Reactions depend on residents being in the same room at the right time, so some of them can be rare. Keep a record of what was actually observed, including steps that could not be reproduced.

## 한국어

`v0.1.6-beta.6`는 **Home Assistant 2026.9.3 이상**에서 사용할 수 있습니다. 자동 테스트 통과와 실제 Home Assistant 설치 환경에서의 확인은 별개입니다. 아래 항목은 테스트 계획이며 실기기 확인이 이미 완료되었다는 뜻이 아닙니다.

1. Home Assistant 설정과 HomeLife 데이터를 백업합니다. HACS에서 HomeLife 메뉴의 **Download** 또는 **Redownload**를 누르고 **Need a different version?**에서 `v0.1.6-beta.6` 버전을 선택해 다운로드한 뒤 Home Assistant를 재시작합니다. [HACS 버전 선택 안내](https://www.hacs.xyz/docs/use/repositories/dashboard/#downloading-a-specific-version-of-a-repository)를 참고하세요. 업데이트할 때 기존 통합 항목은 유지합니다.
2. HomeLife 사이드바와 대시보드 카드를 열어 기존 집, 주민, 기기 연결과 설정이 표시되는지 확인합니다. Home Assistant 로그와 브라우저 콘솔의 오류를 살펴보고 재시작 후에도 저장된 집이 열리는지 확인합니다.
3. **편집**에서 새 오브제 일부를 배치하고 회전·저장합니다: 온도계, 가습기, 선풍기나 서큘레이터, 전기난로, 전기장판(침대나 소파 위), 충전 스테이션, 건조기, 식기세척기, 정수기, 초인종, 우편함, 벽걸이 달력, 알람시계, 우산꽂이, 배터리 보관함, 스마트홈 패널. 패널을 다시 열어 위치를 확인합니다. 테스트를 위해 기존 집을 초기화하지 않습니다.
4. 가진 기기가 있으면 오브제에 연결합니다: 공기청정기 전원 스위치, 제습기나 가습기, 바닥 난방이나 난로, 세탁기·건조기·식기세척기 상태 센서, 냉장고 문 센서, 초인종 이벤트, 우편함 센서, 캘린더, 알람 시각 센서, 배터리 센서. 온도계 값, 상태등, 문 불빛처럼 오브제가 기기 상태를 보여 주는지 확인합니다.
5. **라이브**에서 기기 상태가 바뀌는 동안 주민을 관찰합니다. 공기청정기, 바닥 난방, 작동 중이거나 끝난 가전, 열린 냉장고 문, 초인종, 우편, 캘린더 일정, 알람, 비, 배터리 부족에 대한 짧은 반응을 확인합니다. 몇 시간씩 켜져 있는 기기는 주민을 잠깐씩만 붙잡아야 하고, 끝난 가전은 한 명이 꺼냅니다. 모션 감소 모드도 확인합니다.
6. 일부 오브제는 연결하지 않거나 연결한 엔티티를 사용 불가로 만들어, 주민이 가상 일과(가습기 물 보충, 우편 확인, 달력·패널 보기)를 이어가고 실제 기기를 작동시키지 않는지 확인합니다. Home Assistant 로그와 브라우저 콘솔을 다시 확인하고, 이상이 있으면 버전, 방 배치, 연결한 엔티티, 주민 상태, 현지 시각, 관찰 결과와 재현 절차를 함께 기록합니다.
7. **편집**에서 기존 방이나 오브제를 눌러 해당 편집 화면이 열리는지 확인합니다. 방을 만들고 미리보기를 벽으로 끌어 배치합니다. 유효한 위치를 적용한 뒤 다시 이동을 시도하고, 취소하면 저장된 위치가 유지되는지 확인합니다. 방문을 옮겨 선택한 벽 칸과 저장 위치가 같은지 확인합니다. 방으로 통하는 유일한 방문을 삭제하려고 하면 이유가 표시되는지 확인합니다.
8. 주민이 모퉁이를 돌아 걷고 의자에 앉거나 잠자리에 드는 모습을 관찰합니다. 목적지에서 걸음을 멈추고 반려동물은 침대에서 한 바퀴만 돈 뒤 웅크리는지 확인합니다. 동작 줄이기를 켜면 걷지 않고 바로 자세가 바뀌는지 확인합니다. 모바일에서 센서 표시를 켜고 카메라를 움직여 센서 이름과 말풍선이 겹치는지 확인합니다.
9. 사람과 고양이가 있는 방에 낚싯대를, 사람과 강아지가 있는 방에 방석을 놓고 양쪽 통로를 비웁니다. 여가 시간이 겹칠 때 고양이가 깃털을 향해 뛰거나 사람이 쓰다듬는 강아지가 고개를 기울이는지 관찰합니다. 놀이가 끝난 뒤 패널과 카드에서 동작이 해제되는지 확인합니다.
10. 주민이 창작을 마치면 작품을 전시하고 Home Assistant를 재시작합니다. 작품과 전시 위치가 유지되는지 확인합니다. 패널과 카드에서 같은 집안 사건을 비교하고 패널에서 자동 카메라를 켰다가 꺼 봅니다.
11. 생활 일지의 ‘오늘의 장면’에서 Home Assistant 현지 날짜 기준으로 최대 세 건이 표시되는지 확인합니다. 작품이나 깃털 바로가기를 눌러 보고 작품을 삭제하거나 깃털이 만료되면 바로가기가 사라지는지 확인합니다.
12. 사람형 주민이 요리하고 잠들고 일어날 때 앞치마와 잠옷이 활동에 맞게 해제되는지 살펴봅니다. 주민 편집에서 흰색을 선택해 봅니다. TV에서 떨어진 빈 책상 두 곳 사이로 켜진 램프를 옮기고 여러 번의 독서에서 어떤 책상을 고르는지 기록합니다.
13. 놀 수 있는 반려동물이 있는 방에 공을 놓습니다. 라이브에서 ⚾를 선택해 빈 바닥으로 끌어 놓고 한 마리만 다가오는지, 10초 뒤 공이 돌아오는지 확인합니다. Esc, 터치 취소, 15초 대기, 두 기기 동시 투척을 시험합니다. 물어오기나 소파 밑 공 사건 중 같은 공을 다시 던질 수 없는지, 연결된 기기가 동작하지 않는지 확인합니다.
14. 쉬고 있는 주민이 카메라를 향하는 방을 대시보드 카드로 엽니다. 카메라가 멈춘 뒤 장면의 절반 이상을 2초간 보이게 유지합니다. 주민이 선택되거나 손을 흔들지 않고 잠깐 시선을 보내는지 확인합니다.
15. [MCP 진단](../README.ko.md#관리자용-mcp-진단)을 시험하려면 기본 상태에서 도구 목록이 비어 있는지 확인합니다. 관리자로 진단을 켜고 다음 틱 이후 `get_daily_summary`를 호출합니다. 가상 상호작용을 허용한 뒤 인사를 미리 보고 HomeLife 구성에서 제안을 선택하고 저장할 때만 실행되는지 확인합니다. 두 옵션을 끈 뒤 기존 호출이 거부되는지 확인합니다.
16. 진단을 켠 동안 같은 복제본에서 `mode="full"`, `steps=96`, 시드 0과 같은 날씨로 `simulate`를 두 번 실행합니다. 두 결과가 같고 행동별 시간의 합이 86,400초이며 `inspect_clone`의 욕구가 초기값 그대로인지 확인합니다.
17. 패널과 카드에서 정수기와 인접한 냉장고 앞에 두 주민이 서서 음료를 마실 때 몸이 겹치지 않는지 확인합니다. 동작 효과를 켜고 문 양쪽에서 마주 오는 주민이 비킬 공간이 있을 때 서로 지나갈 수 있는지 확인합니다.
18. **자동 벽 자르기**를 켜고 내벽 뒤의 방에 집중합니다. 전체 보기로 돌아와 카메라를 회전합니다. 내벽 전체와 문틀이 원래 높이로 돌아오고 카메라 쪽 외벽만 낮아지는지 확인합니다.
19. 낮음·균형·높음에서 흰 고양이의 머리와 바깥 귀가 몸통과 같은 흰색인지 확인합니다. 3D 화면에서 WASD, 방향키 또는 화면 방향 버튼을 길게 누르면 카메라가 부드럽게 움직이고 놓으면 멈추는지 확인합니다. 설정 메뉴에서 방향키로 항목을 바꿀 때는 시점이 유지되어야 합니다.
20. 온도계, 초인종, 벽걸이 달력, 스마트홈 패널, 보일러 룸콘이나 벽걸이 에어컨을 벽으로 끌어 봅니다. 실내를 향하는지, 회전으로 벽을 바꿀 수 있는지, 문과 창문을 피하는지 확인합니다. 방 크기를 바꾸고 재시작한 뒤 패널과 카드에서 부착 위치와 기기 연결을 확인합니다.
21. 룸콘과 두 에어컨을 climate 엔티티에 연결합니다. 현재·설정 온도와 난방 표시등, 운전·대기 중 바람 효과를 확인합니다. 욕실 설비와 소형 가전의 테이블도 확인합니다.
22. 휴대폰에서 균형 모드와 30FPS를 선택하고 집을 회전하세요. 현관 벽의 높이가 유지되는지, 연속 창 양 끝에 커튼이 달리고 각 창이 따로 열리는지 확인하세요. 편집에서 창을 옮긴 뒤 기존 가구와 벽지가 유지되는지 확인하세요.
23. 주민이 세면, 요리, 사료 보충, 빨래 널기를 할 때 패널과 카드를 비교하세요. 손과 소품이 자연스럽게 움직이고 물줄기, 김, 사료 높이와 빨래가 동작에 맞춰 바뀌는지 확인하세요. 선택하지 않은 주민의 머리 위에 활동 아이콘이 잠깐 나타나는지, 모션 감소 모드에서 투명도 변화 없이 사라지는지 살펴보세요.
24. 편집 화면에서 조명이나 가구를 배치할 수 있는 곳에서 막힌 곳으로 옮겨 보세요. 윤곽선이 초록색에서 빨간색으로 바뀌고 편집을 취소한 뒤 선택을 해제하면 사라지는지 확인하세요. 라이브 화면에서는 조명 상태에 따라 빛무리가 켜지고 꺼지는지 살펴보세요.
25. 균형 품질에서 모션을 켜고 비 오는 날 현관 근처를 걷는 주민의 발자국이 바닥이나 러그 위에 남았다가 사라지는지 확인하세요. 높음 품질에서는 맑은 날 카메라를 돌려 햇빛이 드는 창의 빛줄기가 방 안에만 보이고 밤에는 사라지는지 살펴보세요.

반응은 주민이 그 시각에 같은 방에 있어야 일어나므로 일부는 드물 수 있습니다. 실제로 관찰한 내용과 재현하지 못한 항목을 구분해 기록하세요.
