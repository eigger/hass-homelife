# HomeLife documentation / 문서 목록

## For users / 사용자

| English | 한국어 |
|---|---|
| [User guide](USER-GUIDE.md) | [사용 안내](USER-GUIDE.ko.md) |
| [Installation checks](TESTING-BETA.md#english) | [설치 확인](TESTING-BETA.md#한국어) |

## For developers / 개발자 (한국어)

작업 순서와 진행 상태는 [게임 설계의 전체 개발 순서](GAME-DESIGN.md#전체-개발-순서)에서 관리합니다. 구현 지시서는 해당 설계의 작업을 맡을 때 함께 읽습니다.

| 주제 | 설계 | 구현 지시서 |
|---|---|---|
| 게임 전체와 구현 구조 | [GAME-DESIGN](GAME-DESIGN.md) | |
| 실제 기기 연동 | [HA-INTEGRATION-DESIGN](HA-INTEGRATION-DESIGN.md) | [HA-INTEGRATION-AGENT](HA-INTEGRATION-AGENT.md) |
| 가구·소품과 주민 상호작용 | [OBJECT-INTERACTION-ROADMAP](OBJECT-INTERACTION-ROADMAP.md) | |
| 관계 시스템 | [RELATIONSHIP-DESIGN](RELATIONSHIP-DESIGN.md) | |
| 주민 성장 | [RESIDENT-GROWTH-DESIGN](RESIDENT-GROWTH-DESIGN.md) | [RESIDENT-GROWTH-AGENT](RESIDENT-GROWTH-AGENT.md) |
| 주민 행동별 모션 | [RESIDENT-ACTION-DESIGN](RESIDENT-ACTION-DESIGN.md) | [RESIDENT-ACTION-AGENT](RESIDENT-ACTION-AGENT.md) |
| 주민 동작 기반 | [RESIDENT-MOTION-DESIGN](RESIDENT-MOTION-DESIGN.md) | |
| 주민 행동 선택 | [RESIDENT-CHOICE-DESIGN](RESIDENT-CHOICE-DESIGN.md) | [RESIDENT-PLAY-AGENT](RESIDENT-PLAY-AGENT.md#choice) |
| 월드 이벤트와 방문 인사 | [WORLD-EVENTS-DESIGN](WORLD-EVENTS-DESIGN.md) | [WORLD-EVENTS-AGENT](WORLD-EVENTS-AGENT.md) |
| 주민 행동 결정 구조 개선 | [RESIDENT-PLANNER-DESIGN](RESIDENT-PLANNER-DESIGN.md) | [RESIDENT-PLANNER-AGENT](RESIDENT-PLANNER-AGENT.md) |
| 주민과의 소통·놀이와 새 이벤트 | [RESIDENT-PLAY-DESIGN](RESIDENT-PLAY-DESIGN.md) | [RESIDENT-PLAY-AGENT](RESIDENT-PLAY-AGENT.md) |
| 추억 도감과 장면 재연 | [MEMORY-BOOK-DESIGN](MEMORY-BOOK-DESIGN.md) | |
| 생활 연출 | [LIFE-DIRECTION-DESIGN](LIFE-DIRECTION-DESIGN.md) | [LIFE-DIRECTION-AGENT](LIFE-DIRECTION-AGENT.md) |
| 평면도와 디오라마 구조 | [SPACE-DESIGN](SPACE-DESIGN.md) | [SPACE-AGENT](SPACE-AGENT.md) |
| 그래픽 | [GRAPHICS-DESIGN](GRAPHICS-DESIGN.md) | [GRAPHICS-AGENT](GRAPHICS-AGENT.md) |
| 3D 에셋 | [ASSETS-DESIGN](ASSETS-DESIGN.md) | [ASSETS-AGENT](ASSETS-AGENT.md) |
| LLM API와 MCP | [MCP-DESIGN](MCP-DESIGN.md) | [MCP-AGENT](MCP-AGENT.md) |

## README 이미지 다시 만들기

장면은 [`scripts/readme-scenes.mjs`](../scripts/readme-scenes.mjs)에 있고 실제 프런트엔드로 촬영합니다. 실제로 나올 수 있는 계절·시각·배치만 씁니다. `cwebp`와 `img2webp`(libwebp)가 필요합니다. macOS에서는 `HOMELIFE_ANGLE=metal`로 GPU를 쓰면 빠릅니다. `HOMELIFE_FRAMES=<폴더>`를 주면 PNG 프레임이 남아 영상을 한 장씩 확인할 수 있습니다.

```bash
python scripts/export_starter.py > starter.json
node scripts/capture-readme.mjs starter.json docs/images/readme
```
