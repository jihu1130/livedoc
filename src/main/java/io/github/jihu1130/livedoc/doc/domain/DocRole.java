package io.github.jihu1130.livedoc.doc.domain;

/** 문서에 대한 한 사람의 권한. 뒤로 갈수록 강하다 */
public enum DocRole {
    VIEWER,
    EDITOR,
    OWNER;

    public boolean canEdit() {
        return this != VIEWER;
    }

    /** 둘 중 더 강한 권한 (null은 권한 없음) */
    public static DocRole max(DocRole a, DocRole b) {
        if (a == null) return b;
        if (b == null) return a;
        return a.compareTo(b) >= 0 ? a : b;
    }
}
