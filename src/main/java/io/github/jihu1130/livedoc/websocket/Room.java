package io.github.jihu1130.livedoc.websocket;

import org.springframework.web.socket.WebSocketSession;

import java.util.HashSet;
import java.util.Set;

/** 같은 문서를 편집 중인 접속자 묶음. 상태 변경은 Room 객체로 동기화(synchronized)해서 다룬다. */
class Room {

    final String id;
    final Set<WebSocketSession> sessions = new HashSet<>();

    /** 스냅샷을 요청한 접속자와, 요청 시점의 마지막 기록 id (스냅샷이 포함하는 범위) */
    WebSocketSession snapshotRequestedFrom;
    Long snapshotCoversUpTo;

    /** 문서의 수정 시각을 마지막으로 DB에 기록한 때 (자주 쓰지 않도록) */
    long updatedSavedAt;

    Room(String id) {
        this.id = id;
    }

    void clearSnapshotRequest() {
        snapshotRequestedFrom = null;
        snapshotCoversUpTo = null;
    }
}
