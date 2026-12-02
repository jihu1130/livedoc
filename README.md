# LiveDoc

브라우저 창 여러 개에서 동시에 입력하면 실시간으로 동기화되는 가장 단순한 메모장입니다.

- **Backend**: Spring Boot 4 + WebSocket + JPA (Java 21, Gradle)
- **DB**: H2 (파일 모드, `./data/livedoc.mv.db`)
- **Frontend**: 바닐라 JS + [Yjs](https://github.com/yjs/yjs) (CRDT)

## 실행 방법

```bash
./gradlew bootRun        # Windows: .\gradlew.bat bootRun
```

브라우저 창 2개로 http://localhost:8081 을 열고 한쪽에 입력하면 다른 쪽에 바로 반영됩니다.

## 동작 방식

```
[브라우저 A] --Yjs update--> [Spring Boot /ws] --Yjs update--> [브라우저 B]
```

1. 각 브라우저는 `Y.Doc`의 `Y.Text`에 메모 내용을 저장합니다.
2. 입력이 생기면 변경된 부분만 `Y.Text`에 반영하고, Yjs가 만든 바이너리 업데이트를 WebSocket으로 보냅니다.
3. 서버(`YjsRelayHandler`)는 받은 업데이트를 다른 모든 클라이언트에 그대로 전달하고, DB(`doc_update` 테이블)에 저장합니다.
4. 새로 접속한 클라이언트는 DB에 저장된 업데이트를 받아 현재 문서 상태를 복원합니다.
5. 동시에 입력해도 Yjs(CRDT)가 충돌 없이 병합합니다.

### 스냅샷 (기록 압축)

입력할 때마다 기록이 1건씩 쌓이므로, 기록이 **100건** 이상 되면 스냅샷으로 합칩니다.

1. 서버가 방금 변경을 보낸 브라우저에 텍스트 메시지 `snapshot`을 보냅니다.
2. 브라우저는 `Y.encodeStateAsUpdate(doc)`로 현재 문서 전체를 하나의 업데이트로 만들어 보냅니다.
3. 서버는 요청 시점까지의 기록을 지우고 스냅샷 1건을 저장합니다. 요청 이후에 들어온 기록은 그대로 둡니다.

서버(Java)는 Yjs 데이터를 해석하지 못하므로 병합은 브라우저가 맡습니다.

### 메시지 형식

| 방향 | 형식 | 의미 |
|---|---|---|
| 브라우저 → 서버 | 바이너리 `0` + 데이터 | 일반 변경 |
| 브라우저 → 서버 | 바이너리 `1` + 데이터 | 스냅샷 |
| 서버 → 브라우저 | 바이너리 | Yjs 업데이트 |
| 서버 → 브라우저 | 텍스트 `snapshot` | 스냅샷 요청 |

## 구조

```
src/main/java/io/github/jihu1130/livedoc/
├── LivedocApplication.java   # 진입점
├── config/
│   └── WebSocketConfig.java       # /ws 엔드포인트 등록
├── doc/
│   ├── DocUpdate.java             # Yjs 업데이트 엔티티
│   ├── DocUpdateRepository.java   # JPA 리포지토리
│   └── DocService.java            # 저장/조회/스냅샷 교체 (트랜잭션)
└── websocket/
    └── YjsRelayHandler.java       # 업데이트 중계 + 스냅샷 요청
src/main/resources/
├── application.yaml          # 포트 8081, H2 DB 설정
└── static/
    ├── index.html            # 메모장 화면
    ├── css/style.css         # 스타일
    └── js/app.js             # Yjs 동기화 로직 (Yjs는 esm.sh CDN에서 로드)
```

## 한계

- 스냅샷은 접속 중인 브라우저가 있어야 만들어집니다.
- 서버를 끈 상태에서 `data/` 폴더를 지우면 메모가 초기화됩니다.
- 문서가 하나뿐이라 모든 접속자가 같은 메모를 공유합니다.
