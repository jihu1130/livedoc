package io.github.jihu1130.livedoc.doc.domain;

/** 문서 코드(링크)만 아는 사람이 할 수 있는 일 */
public enum LinkAccess {
    /** 누구나 편집 (기본값, 권한 기능 이전과 같은 동작) */
    EDIT,
    /** 누구나 보기만. 편집은 소유자와 편집자로 등록된 회원만 */
    VIEW,
    /** 소유자와 등록된 회원만 열 수 있음 */
    NONE
}
