package io.github.jihu1130.livedoc.doc.domain;

/** 문서 종류. 내용은 모두 Yjs로 저장되며, 종류에 따라 다른 편집 화면을 연다 */
public enum DocType {
    /** 문서(워드): 리치 텍스트 */
    DOC,
    /** 스프레드시트(엑셀): 셀 표 */
    SHEET,
    /** 그림판: 도형·펜 그림 */
    DRAW
}
