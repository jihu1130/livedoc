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

    /** 이 방(문서)에 저장된 기록 수. -1이면 아직 모름(다음 변경 때 DB에서 센다) */
    long updateCount = -1;

    /**
     * 방 목록(rooms)에서 빠진 방. 마지막 사람이 나갔거나 문서가 삭제된 경우.
     * 이 방을 막 받아 든 새 접속자는 여기에 들어가지 말고 방을 다시 구해야 한다
     */
    boolean closed;

    Room(String id) {
        this.id = id;
    }

    void clearSnapshotRequest() {
        snapshotRequestedFrom = null;
        snapshotCoversUpTo = null;
    }
}
