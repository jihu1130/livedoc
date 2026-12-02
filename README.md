# LiveDoc

여러 사람이 같은 문서를 동시에 편집하는 실시간 협업 에디터입니다.

- **Backend**: Spring Boot 4 + WebSocket + JPA (Java 21, Gradle)
- **DB**: H2 (파일 모드, `./data/livedoc.mv.db`)
- **Frontend**: 바닐라 JS + [Quill](https://quilljs.com/) 리치 텍스트 에디터 + [Yjs](https://github.com/yjs/yjs) (CRDT)
  - 라이브러리는 import map으로 esm.sh CDN에서 로드합니다(빌드 과정 없음).

## 기능

- **리치 텍스트**: 제목, 굵게/기울임/밑줄/취소선, 글자색·배경색, 번호·글머리·체크 목록, 인용, 코드 블록, 링크, 정렬
- **문서(방) 분리**: `?room=문서ID` 로 문서를 구분. 주소 없이 열면 새 문서 ID가 만들어집니다.
  - `링크 복사`로 주소를 공유하면 같은 문서를 함께 편집합니다.
  - `+ 새 문서`로 빈 문서를 새 탭에 엽니다.
- **실시간 커서·접속자 목록**: 다른 사람의 커서와 선택 영역이 이름표와 함께 보이고, 상단에 접속자 아바타가 표시됩니다.
  - 내 이름은 상단 이름 버튼을 눌러 바꿀 수 있습니다(브라우저에 저장).
- **DB 저장 + 스냅샷**: 모든 변경을 DB에 저장하고, 기록이 100건 넘으면 스냅샷 1건으로 합칩니다.

## 실행 방법

```bash
./gradlew bootRun        # Windows: .\gradlew.bat bootRun
```

http://localhost:8081 을 열면 새 문서가 만들어집니다. 주소를 복사해 다른 창에서 열면 함께 편집할 수 있습니다.

## 동작 방식

```
[브라우저 A] ⇄ [Spring Boot /ws/{roomId}] ⇄ [브라우저 B]
  Y.Doc          방별 중계 + DB 저장            Y.Doc
  Awareness      (Awareness는 중계만)           Awareness
```

1. 각 브라우저는 `Y.Doc`의 `Y.Text`에 문서를 저장하고, `y-quill`이 Quill 에디터와 연결합니다(서식 포함).
2. 변경이 생기면 Yjs가 만든 바이너리 업데이트를 WebSocket으로 보냅니다.
3. 서버(`YjsRelayHandler`)는 같은 방의 다른 접속자에게 전달하고, DB(`doc_update` 테이블)에 방 ID와 함께 저장합니다.
4. 새로 접속한 브라우저는 그 방의 저장된 업데이트를 받아 문서를 복원합니다.
5. 동시에 입력해도 Yjs(CRDT)가 충돌 없이 병합합니다.

### 스냅샷 (기록 압축)

입력할 때마다 기록이 1건씩 쌓이므로, 방의 기록이 **100건** 이상 되면 스냅샷으로 합칩니다.

1. 서버가 방금 변경을 보낸 브라우저에 텍스트 메시지 `snapshot`을 보냅니다.
2. 브라우저는 `Y.encodeStateAsUpdate(doc)`로 현재 문서 전체를 하나의 업데이트로 만들어 보냅니다.
3. 서버는 요청 시점까지의 기록을 지우고 스냅샷 1건을 저장합니다. 요청 이후에 들어온 기록은 그대로 둡니다.

서버(Java)는 Yjs 데이터를 해석하지 못하므로 병합은 브라우저가 맡습니다.

### 접속자 상태 (Awareness)

이름·색·커서 위치는 `y-protocols`의 Awareness로 공유합니다. 문서 내용이 아니므로 **DB에 저장하지 않고 중계만** 합니다.

- 새 접속자가 들어오면 서버가 기존 접속자들에게 `awareness-query`를 보내고, 각자 자기 상태를 다시 보냅니다.
- 창을 닫으면 브라우저가 자기 상태 삭제를 알립니다. 연결이 갑자기 끊긴 경우에는 서버가 `leave:{clientId}`를 보내 남은 사람 화면에서 지웁니다.

### 메시지 형식

| 방향 | 형식 | 의미 |
|---|---|---|
| 양방향 | 바이너리 `0` + 데이터 | 문서 변경 (저장 + 중계) |
| 브라우저 → 서버 | 바이너리 `1` + 데이터 | 스냅샷 |
| 양방향 | 바이너리 `2` + 데이터 | 접속자 상태 (중계만) |
| 서버 → 브라우저 | 텍스트 `snapshot` | 스냅샷 요청 |
| 서버 → 브라우저 | 텍스트 `awareness-query` | 내 상태 다시 보내기 요청 |
| 서버 → 브라우저 | 텍스트 `leave:{clientId}` | 접속자 퇴장 알림 |

## 구조

```
src/main/java/io/github/jihu1130/livedoc/
├── LivedocApplication.java        # 진입점
├── config/
│   └── WebSocketConfig.java       # /ws/{roomId} 엔드포인트 등록
├── doc/
│   ├── DocUpdate.java             # Yjs 업데이트 엔티티 (방 ID 포함)
│   ├── DocUpdateRepository.java   # JPA 리포지토리
│   └── DocService.java            # 저장/조회/스냅샷 교체 (트랜잭션)
└── websocket/
    ├── Room.java                  # 방별 접속자·스냅샷 요청 상태
    └── YjsRelayHandler.java       # 중계, 스냅샷 요청, 접속자 상태 중계
src/main/resources/
├── application.yaml               # 포트 8081, H2 DB 설정
└── static/
    ├── index.html                 # 화면 + import map
    ├── css/style.css              # 스타일
    └── js/app.js                  # 에디터, 방, 동기화, 접속자 상태
```

## 한계

- 문서 ID를 아는 사람은 누구나 열고 편집할 수 있습니다(로그인·권한 없음).
- 스냅샷은 접속 중인 브라우저가 있어야 만들어집니다.
- 서버를 끈 상태에서 `data/` 폴더를 지우면 모든 문서가 초기화됩니다.
- 방 기능 이전에 저장된 메모는 `?room=default` 에서 볼 수 있습니다.
