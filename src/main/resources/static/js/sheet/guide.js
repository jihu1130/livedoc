// 스프레드시트 사용법 (엑셀을 처음 쓰는 사람용)
// 상단 '사용법' 버튼으로 열고, 처음 스프레드시트를 열면 한 번 저절로 열린다.
// '연습용 시트 만들기'를 누르면 예제 가계부 시트를 만들어 직접 눌러 보며 배울 수 있다.

import { setupGuide } from '../common/guide.js';

const SEEN_KEY = 'livedoc.sheetGuideSeen';

const SECTIONS = [
  ['basics', '칸 이름 읽기', `
    <p>스프레드시트는 칸(<b>셀</b>)이 바둑판처럼 놓인 표입니다.</p>
    <ul>
      <li>세로 줄은 <b>열</b>이고 위에 <kbd>A</kbd> <kbd>B</kbd> <kbd>C</kbd>… 글자가 붙습니다.</li>
      <li>가로 줄은 <b>행</b>이고 왼쪽에 <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd>… 숫자가 붙습니다.</li>
      <li>칸 이름은 <b>열 글자 + 행 숫자</b>입니다. B열의 3번째 줄은 <code>B3</code>.</li>
    </ul>
    <p class="guide-tip">지금 고른 칸의 이름은 표 왼쪽 위(수식 입력줄 앞)에 보입니다.</p>`],
  ['typing', '입력하고 고치기', `
    <table class="guide-table">
      <tr><th>하고 싶은 것</th><th>이렇게</th></tr>
      <tr><td>글자·숫자 넣기</td><td>칸을 한 번 누르고 바로 입력</td></tr>
      <tr><td>다 쓰고 아래 칸으로</td><td><kbd>Enter</kbd> (오른쪽 칸으로는 <kbd>Tab</kbd>)</td></tr>
      <tr><td>이미 쓴 내용 일부 고치기</td><td>칸을 두 번 누르기 (또는 <kbd>F2</kbd>)</td></tr>
      <tr><td>쓰던 것 취소</td><td><kbd>Esc</kbd></td></tr>
      <tr><td>칸 비우기</td><td><kbd>Delete</kbd></td></tr>
      <tr><td>여러 칸 고르기</td><td>마우스로 끌기, 또는 <kbd>Shift</kbd>+방향키</td></tr>
      <tr><td>되돌리기</td><td><kbd>Ctrl</kbd>+<kbd>Z</kbd></td></tr>
    </table>
    <p class="guide-tip">숫자는 오른쪽, 글자는 왼쪽에 붙습니다. 숫자가 왼쪽에 붙으면 글자로 들어간 것이니 쉼표·띄어쓰기를 확인하세요.</p>`],
  ['formula', '계산하기 (수식)', `
    <p>칸에 <b><code>=</code>로 시작하는 식</b>을 쓰면 계산 결과가 보입니다. 다른 칸의 숫자가 바뀌면 결과도 저절로 바뀝니다.</p>
    <table class="guide-table">
      <tr><th>쓰는 것</th><th>뜻</th></tr>
      <tr><td><code>=1+2</code></td><td>3 (계산기처럼)</td></tr>
      <tr><td><code>=A1+A2</code></td><td>A1 칸과 A2 칸을 더하기</td></tr>
      <tr><td><code>=B2*0.1</code></td><td>B2의 10% (곱하기는 <code>*</code>, 나누기는 <code>/</code>)</td></tr>
      <tr><td><code>=SUM(B2:B5)</code></td><td>B2<b>부터</b> B5<b>까지</b> 모두 더하기. <code>:</code>는 "~부터 ~까지"</td></tr>
    </table>
    <p class="guide-tip">칸에는 결과가 보이고, 그 칸을 고르면 위의 수식 입력줄에 식이 보입니다.</p>`],
  ['functions', '자주 쓰는 함수', `
    <p>함수는 이름 뒤 괄호 안에 칸이나 값을 넣습니다. 여러 개는 쉼표로 나눕니다.</p>
    <table class="guide-table">
      <tr><th>함수</th><th>하는 일</th><th>예</th></tr>
      <tr><td><code>SUM</code></td><td>합계</td><td><code>=SUM(B2:B10)</code></td></tr>
      <tr><td><code>AVERAGE</code></td><td>평균</td><td><code>=AVERAGE(B2:B10)</code></td></tr>
      <tr><td><code>MAX</code> / <code>MIN</code></td><td>가장 큰 값 / 작은 값</td><td><code>=MAX(B2:B10)</code></td></tr>
      <tr><td><code>COUNT</code></td><td>숫자가 든 칸 개수</td><td><code>=COUNT(B2:B10)</code></td></tr>
      <tr><td><code>ROUND</code></td><td>반올림</td><td><code>=ROUND(B2/3, 1)</code> → 소수 첫째 자리</td></tr>
      <tr><td><code>IF</code></td><td>조건에 따라 다른 값</td><td><code>=IF(B2>=60, "합격", "불합격")</code></td></tr>
      <tr><td><code>SUMIF</code></td><td>조건에 맞는 것만 더하기</td><td><code>=SUMIF(C2:C10, "식비", B2:B10)</code><br>C열이 식비인 줄의 B열만 더함</td></tr>
      <tr><td><code>COUNTIF</code></td><td>조건에 맞는 칸 세기</td><td><code>=COUNTIF(B2:B10, ">100000")</code></td></tr>
      <tr><td><code>VLOOKUP</code></td><td>표에서 찾아오기</td><td><code>=VLOOKUP("사과", A2:B10, 2, FALSE)</code><br>A열에서 사과를 찾아 그 줄의 2번째 열 값</td></tr>
      <tr><td><code>IFERROR</code></td><td>오류 대신 다른 값</td><td><code>=IFERROR(B2/C2, 0)</code></td></tr>
    </table>
    <p class="guide-tip">글자는 큰따옴표로 감쌉니다: <code>"식비"</code>. 조건은 <code>">100"</code>, <code>"<>사과"</code>(사과가 아닌 것)처럼 씁니다.</p>`],
  ['sheets', '시트 여러 장', `
    <ul>
      <li>표 아래 탭이 <b>시트</b>입니다. 공책의 쪽처럼 표를 여러 장 둘 수 있습니다.</li>
      <li><kbd>+</kbd>로 추가, 탭을 두 번 눌러 이름 바꾸기, 탭에 마우스를 올리면 나오는 빨간 <kbd>×</kbd>로 삭제.</li>
      <li>다른 시트의 칸은 <code>시트이름!칸</code>으로 가져옵니다: <code>=1월!B7 + 2월!B7</code></li>
      <li>시트 이름에 띄어쓰기가 있으면 작은따옴표: <code>='1월 가계부'!B7</code></li>
    </ul>`],
  ['style', '보기 좋게 꾸미기', `
    <ul>
      <li>위 막대에서 <b>굵게</b>, 정렬, 글자 색, 칸 색(채우기), 테두리를 고를 수 있습니다.</li>
      <li><b>표시 형식</b>에서 <code>₩1,234</code>를 고르면 숫자가 돈처럼 보입니다. 값은 그대로라 계산에 문제없습니다.</li>
      <li>여러 칸을 고르고 <b>병합</b>을 누르면 한 칸으로 합쳐집니다(제목 줄에 좋아요).</li>
      <li>칸 위에서 오른쪽 클릭하면 줄·칸 넣기/지우기 메뉴가 나옵니다.</li>
      <li>열 머리(A, B…) 사이 경계를 끌면 칸 너비가 바뀝니다.</li>
    </ul>`],
  ['data', '정렬·필터·차트', `
    <p>표에 데이터가 쌓이면 줄을 세우고, 골라 보고, 그림으로 볼 수 있습니다.</p>
    <table class="guide-table">
      <tr><th>하고 싶은 것</th><th>이렇게</th></tr>
      <tr><td>금액 큰 순서로 줄 세우기</td><td>금액 열의 칸 하나를 누르고 <b>정렬·필터 ▾ → 내림차순</b>. 제목 줄은 그대로 있고 행이 통째로 움직입니다.</td></tr>
      <tr><td>'식비'만 보기</td><td>표 안을 누르고 <b>정렬·필터 ▾ → 필터 켜기</b>. 제목 칸의 <kbd>▾</kbd>를 눌러 볼 값만 체크합니다. 숨은 행은 지워진 게 아니라 잠시 안 보이는 것입니다.</td></tr>
      <tr><td>10,000원 넘는 칸을 빨갛게</td><td>금액 칸들을 고르고 <b>조건부 서식</b> → '보다 큼', <code>10000</code>, 빨강 → 규칙 추가. 값이 바뀌면 색도 저절로 바뀝니다.</td></tr>
      <tr><td>그래프 그리기</td><td>항목 이름과 숫자가 있는 칸을 고르고 <b>차트</b>. 차트 위쪽에서 막대·꺾은선·원을 고를 수 있습니다.</td></tr>
    </table>
    <p class="guide-tip">필터·조건부 서식·차트도 함께 편집하는 사람 모두에게 똑같이 보입니다. 잘못했으면 <kbd>Ctrl</kbd>+<kbd>Z</kbd>.</p>`],
  ['errors', '# 표시가 나오면', `
    <table class="guide-table">
      <tr><th>표시</th><th>뜻과 고치는 법</th></tr>
      <tr><td><code>#ERROR!</code></td><td>식을 잘못 썼어요. 괄호·따옴표 짝을 확인하세요.</td></tr>
      <tr><td><code>#NAME?</code></td><td>없는 함수 이름이에요. 철자를 확인하세요.</td></tr>
      <tr><td><code>#VALUE!</code></td><td>숫자 자리에 글자가 들어갔어요.</td></tr>
      <tr><td><code>#DIV/0!</code></td><td>0(또는 빈 칸)으로 나눴어요.</td></tr>
      <tr><td><code>#REF!</code></td><td>없는 칸·시트를 가리켜요. 지운 줄이나 시트를 확인하세요.</td></tr>
      <tr><td><code>#N/A</code></td><td>VLOOKUP이 찾는 값을 못 찾았어요.</td></tr>
      <tr><td><code>#CYCLE!</code></td><td>식이 자기 칸을 다시 가리켜요(돌고 도는 계산).</td></tr>
    </table>
    <p class="guide-tip">오류 칸에 마우스를 올리면 설명이 나옵니다.</p>`],
];

export const setupSheetGuide = ({ button, canEdit, makePractice }) => setupGuide({
  button,
  seenKey: SEEN_KEY,
  title: '스프레드시트 사용법',
  lead: '엑셀을 처음 써도 괜찮아요. 위에서부터 차례로 읽고, 연습용 시트에서 직접 눌러 보세요.',
  sections: SECTIONS,
  action: {
    label: '연습용 시트 만들기',
    note: '예제 가계부가 든 새 시트를 만들어요. 다 보면 탭의 ×로 지우면 됩니다.',
    visible: canEdit,
    run: makePractice,
  },
});
