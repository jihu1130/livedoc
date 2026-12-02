# LiveDoc

브라우저 창 여러 개에서 동시에 입력하면 실시간으로 동기화되는 가장 단순한 메모장입니다.

- **Backend**: Spring Boot 4 + WebSocket (Java 21, Gradle)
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
3. 서버(`YjsRelayHandler`)는 받은 업데이트를 다른 모든 클라이언트에 그대로 전달하고, 메모리에 쌓아둡니다.
4. 새로 접속한 클라이언트는 쌓인 업데이트를 받아 현재 문서 상태를 복원합니다.
5. 동시에 입력해도 Yjs(CRDT)가 충돌 없이 병합합니다.

## 구조

```
src/main/java/io/github/jihu1130/livedoc/
├── LivedocApplication.java   # 진입점
├── config/
│   └── WebSocketConfig.java  # /ws 엔드포인트 등록
└── websocket/
    └── YjsRelayHandler.java  # 업데이트 중계 + 히스토리 보관
src/main/resources/
├── application.yaml          # 포트 8081
└── static/
    ├── index.html            # 메모장 화면
    ├── css/style.css         # 스타일
    └── js/app.js             # Yjs 동기화 로직 (Yjs는 esm.sh CDN에서 로드)
```

## 한계

- 문서를 메모리에만 저장하므로 서버를 재시작하면 내용이 사라집니다.
- 문서가 하나뿐이라 모든 접속자가 같은 메모를 공유합니다.
