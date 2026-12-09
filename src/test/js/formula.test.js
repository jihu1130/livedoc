// 수식 계산(sheet/formula.js) 테스트
// FormulaJsTest(JUnit)가 GraalJS로 이 파일을 불러 tests의 각 항목을 하나의 테스트로 돌린다.
// 항목: [이름, 함수]. 함수가 예외를 던지면 실패.
import {
  evaluateFormula, CellError, isError, shiftRefs, renameSheetRefs, sheetPrefix,
  literalValue, formatValue, formatCell, colName, parseRef,
} from '../../main/resources/static/js/sheet/formula.js';

const same = (actual, expected, label = '') => {
  const a = isError(actual) ? actual.code : actual;
  if (a !== expected) throw new Error(`${label}기대 ${JSON.stringify(expected)}, 실제 ${JSON.stringify(a)}`);
};

/**
 * 시트 묶음을 만들고 수식을 계산하는 도우미.
 * book: { 시트이름: { A1: 값, ... } }, 첫 시트가 수식이 있는 시트
 */
const workbook = (book) => {
  const names = Object.keys(book);
  const cells = Object.fromEntries(names.map((n) => [n.toLowerCase(), Object.fromEntries(
    Object.entries(book[n]).map(([ref, v]) => {
      const { r, c } = parseRef(ref);
      return [`${r},${c}`, v];
    }),
  )]));
  const valueIn = (sheet, r, c, depth = 0) => {
    if (r < 0 || c < 0 || r >= 100 || c >= 26) return undefined;
    const raw = cells[sheet]?.[`${r},${c}`];
    if (typeof raw === 'string' && raw.startsWith('=')) {
      if (depth > 20) return new CellError('#CYCLE!');
      return evaluateFormula(raw.slice(1), (rr, cc, sh) => {
        const target = sh == null ? sheet : sh.toLowerCase();
        if (!(target in cells)) return undefined;
        return valueIn(target, rr, cc, depth + 1);
      });
    }
    return literalValue(raw === undefined ? undefined : String(raw));
  };
  const home = names[0].toLowerCase();
  return (formula) => evaluateFormula(formula, (r, c, sh) => {
    const target = sh == null ? home : sh.toLowerCase();
    if (!(target in cells)) return undefined;
    return valueIn(target, r, c);
  });
};

const calc = workbook({
  시트1: { A1: 10, A2: 20, A3: 30, B1: '사과', B2: '배', B3: '사과', C1: '', D1: '=A1*2' },
  매출: { A1: 100, B2: 5 },
  '판매 실적': { A1: 7 },
});

export const tests = [
  // ---------- 계산 ----------
  ['사칙연산과 우선순위', () => {
    same(calc('1+2*3'), 7);
    same(calc('(1+2)*3'), 9);
    same(calc('2^3^1'), 8);
    same(calc('-2^2'), 4); // 단항이 거듭제곱보다 먼저 (엑셀과 같음)
    same(calc('50%'), 0.5);
  }],
  ['문자 잇기와 비교', () => {
    same(calc('"가"&"나"&1'), '가나1');
    same(calc('A1<A2'), true);
    same(calc('"abc"="ABC"'), true); // 대소문자 무시
    same(calc('A1<>10'), false);
  }],
  ['셀·범위 참조', () => {
    same(calc('A1+A2'), 30);
    same(calc('SUM(A1:A3)'), 60);
    same(calc('SUM(A3:A1)'), 60); // 거꾸로 쓴 범위
    same(calc('D1+1'), 21); // 수식 칸을 참조
    same(calc('Z100'), null); // 빈 칸
  }],
  ['오류 표시', () => {
    same(calc('1/0'), '#DIV/0!');
    same(calc('NOPE(1)'), '#NAME?');
    same(calc('1+'), '#ERROR!');
    same(calc('A101'), '#REF!');
    same(calc('B1*2'), '#VALUE!');
    same(calc('A1:A2'), '#VALUE!'); // 범위는 함수 안에서만
    same(evaluateFormula('#REF!+1', () => null), '#REF!');
  }],

  // ---------- 함수 ----------
  ['기본 함수', () => {
    same(calc('AVERAGE(A1:A3)'), 20);
    same(calc('MIN(A1:A3)'), 10);
    same(calc('MAX(A1:A3, 99)'), 99);
    same(calc('COUNT(A1:B3)'), 3); // 숫자 칸만
    same(calc('COUNTA(A1:B3)'), 6); // 빈 칸이 아닌 칸
    same(calc('ROUND(2.345, 2)'), 2.35);
    same(calc('ABS(-3)'), 3);
    same(calc('AVERAGE(B1:B3)'), '#DIV/0!');
  }],
  ['IF·IFERROR·AND·OR·NOT', () => {
    same(calc('IF(A1>5,"크다","작다")'), '크다');
    same(calc('IF(0,1)'), false);
    same(calc('IFERROR(1/0,"대신")'), '대신');
    same(calc('IFERROR(A1,"대신")'), 10);
    same(calc('AND(1,A1>5)'), true);
    same(calc('OR(0,A1>50)'), false);
    same(calc('NOT(0)'), true);
  }],
  ['SUMIF·COUNTIF·AVERAGEIF', () => {
    same(calc('SUMIF(B1:B3,"사과",A1:A3)'), 40);
    same(calc('COUNTIF(A1:A3,">15")'), 2);
    same(calc('COUNTIF(B1:B3,"<>사과")'), 1);
    same(calc('COUNTIF(A1:A3,20)'), 1);
    same(calc('SUMIF(A1:A3,">=20")'), 50); // 합칠 범위를 생략하면 조건 범위를 더한다
    same(calc('AVERAGEIF(B1:B3,"사과",A1:A3)'), 20);
    same(calc('AVERAGEIF(B1:B3,"귤",A1:A3)'), '#DIV/0!');
  }],
  ['VLOOKUP', () => {
    // 표 A1:B3 (숫자 첫 열, 오름차순)에서 근사 일치
    same(calc('VLOOKUP(25,A1:B3,2)'), '배');
    same(calc('VLOOKUP(5,A1:B3,2)'), '#N/A');
    same(calc('VLOOKUP(30,A1:B3,2,FALSE)'), '사과');
    same(calc('VLOOKUP(31,A1:B3,2,FALSE)'), '#N/A');
    same(calc('VLOOKUP(10,A1:B3,3,FALSE)'), '#REF!');
  }],

  // ---------- 다른 시트 ----------
  ['다른 시트 참조', () => {
    same(calc('매출!A1+A1'), 110);
    same(calc('SUM(매출!A1:B2)'), 105);
    same(calc("'판매 실적'!A1*2"), 14);
    same(calc("'판매 실적'!A1+매출!A1"), 107);
    same(calc('없는시트!A1'), '#REF!');
  }],
  ['시트 이름 쓰는 법', () => {
    same(sheetPrefix('매출'), '매출');
    same(sheetPrefix('Sales_2'), 'Sales_2');
    same(sheetPrefix('판매 실적'), "'판매 실적'");
    same(sheetPrefix('2024'), "'2024'"); // 숫자로 시작
    same(sheetPrefix("철수's"), "'철수''s'"); // 따옴표는 두 번
  }],
  ['시트 이름 바꾸기·삭제에 맞춰 수식 고치기', () => {
    const rename = (src) => renameSheetRefs(src, (n) => (n === '매출' ? '판매 실적' : undefined));
    same(rename('매출!A1+A1'), "'판매 실적'!A1+A1");
    same(rename('SUM(매출!B2:B9)'), "SUM('판매 실적'!B2:B9)");
    same(rename('"매출!A1"&매출!A1'), "\"매출!A1\"&'판매 실적'!A1"); // 문자열 안은 그대로
    same(rename('다른!A1'), '다른!A1');
    same(renameSheetRefs('매출!A1*2', () => null), '#REF!*2');
  }],

  // ---------- 행·열 삽입/삭제 ----------
  ['행 삽입·삭제에 맞춰 참조 옮기기', () => {
    same(shiftRefs('A5+B2', 'row', 3, 2), 'A7+B2');
    same(shiftRefs('SUM(A1:A10)', 'row', 5, 1), 'SUM(A1:A11)');
    same(shiftRefs('A5', 'row', 4, -1), '#REF!');
    same(shiftRefs('A6', 'row', 4, -1), 'A5');
    same(shiftRefs('SUM(A1:A10)', 'row', 2, -3), 'SUM(A1:A7)');
    same(shiftRefs('"A5"&A5', 'row', 0, 1), '"A5"&A6');
  }],
  ['열 삽입과 다른 시트 참조', () => {
    same(shiftRefs('C1', 'col', 1, 1), 'D1');
    // 이 시트(매출)가 옮겨질 때: 다른 시트에서 매출을 가리키는 참조만 옮긴다
    same(shiftRefs('매출!A5+A5', 'row', 0, 1, { home: false, target: '매출' }), '매출!A6+A5');
    // 매출 시트 안의 수식: 시트 이름 없는 참조만 옮기고 다른 시트 참조는 그대로
    same(shiftRefs('A5+기타!A5', 'row', 0, 1, { home: true, target: '매출' }), 'A6+기타!A5');
  }],

  // ---------- 입력값·표시 ----------
  ['입력한 글자 → 값', () => {
    same(literalValue('12'), 12);
    same(literalValue('1,234,567'), 1234567);
    same(literalValue('15%'), 0.15);
    same(literalValue('true'), true);
    same(literalValue('12a'), '12a');
    same(literalValue(''), null);
  }],
  ['화면 표시', () => {
    same(formatValue(0.1 + 0.2), '0.3');
    same(formatValue(new CellError('#N/A')), '#N/A');
    same(formatCell(1234.5, 'comma'), '1,235');
    same(formatCell(1234.5, 'decimal2'), '1,234.50');
    same(formatCell(0.125, 'percent'), '13%');
    same(formatCell('글자', 'currency'), '글자');
  }],
  ['열 이름', () => {
    same(colName(0), 'A');
    same(colName(25), 'Z');
    same(colName(26), 'AA');
    same(JSON.stringify(parseRef('b3')), '{"r":2,"c":1}');
  }],
];
