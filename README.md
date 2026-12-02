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

## 구조

```
src/main/java/io/github/jihu1130/livedoc/
├── LivedocApplication.java   # 진입점
├── config/
│   └── WebSocketConfig.java       # /ws 엔드포인트 등록
├── doc/
│   ├── DocUpdate.java             # Yjs 업데이트 엔티티
│   └── DocUpdateRepository.java   # JPA 리포지토리
└── websocket/
    └── YjsRelayHandler.java       # 업데이트 중계 + DB 저장
src/main/resources/
├── application.yaml          # 포트 8081, H2 DB 설정
└── static/
    ├── index.html            # 메모장 화면
    ├── css/style.css         # 스타일
    └── js/app.js             # Yjs 동기화 로직 (Yjs는 esm.sh CDN에서 로드)
```

## 한계

- 업데이트를 합치지 않고 전부 저장하므로, 오래 쓰면 DB와 새 접속자가 받을 데이터가 커집니다.
- 서버를 끈 상태에서 `data/` 폴더를 지우면 메모가 초기화됩니다.
- 문서가 하나뿐이라 모든 접속자가 같은 메모를 공유합니다.
