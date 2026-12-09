// 문서(워드) 사용법
import { setupGuide } from '../common/guide.js';

const SECTIONS = [
  ['write', '글 쓰고 꾸미기', `
    <p>흰 용지를 누르고 바로 쓰면 됩니다. 꾸미고 싶은 글자를 마우스로 끌어 고른 뒤 위 막대의 버튼을 누르세요.</p>
    <table class="guide-table">
      <tr><th>하고 싶은 것</th><th>이렇게</th></tr>
      <tr><td>굵게·기울임·밑줄</td><td><kbd>Ctrl</kbd>+<kbd>B</kbd> · <kbd>Ctrl</kbd>+<kbd>I</kbd> · <kbd>Ctrl</kbd>+<kbd>U</kbd></td></tr>
      <tr><td>글꼴·글자 크기</td><td>막대 맨 왼쪽의 <b>기본 글꼴</b>, <b>16</b> 상자</td></tr>
      <tr><td>큰 제목 만들기</td><td><b>본문 ▾</b>에서 제목 1~3. 줄 전체가 제목이 됩니다.</td></tr>
      <tr><td>글자 색·형광펜</td><td><b>A</b> 버튼(글자 색), 옆 버튼(배경색)</td></tr>
      <tr><td>가운데 맞추기</td><td>정렬 버튼에서 가운데</td></tr>
      <tr><td>번호·점 목록, 할 일 체크</td><td>목록 버튼 세 개. 줄 앞에서 <kbd>Tab</kbd>을 누르면 한 단계 안으로</td></tr>
      <tr><td>링크 걸기</td><td>글자를 고르고 링크 버튼 → 주소 입력</td></tr>
      <tr><td>꾸밈 모두 지우기</td><td>글자를 고르고 막대 맨 오른쪽 <b>T<sub>x</sub></b> 버튼</td></tr>
      <tr><td>되돌리기·다시 하기</td><td><kbd>Ctrl</kbd>+<kbd>Z</kbd> · <kbd>Ctrl</kbd>+<kbd>Y</kbd></td></tr>
    </table>
    <p class="guide-tip">따로 저장할 필요가 없습니다. 쓰는 즉시 저장되고, 함께 보는 사람 화면에도 바로 나옵니다.</p>`],
  ['table', '표 넣기', `
    <ul>
      <li>표를 넣을 자리에 커서를 두고 막대의 <b>표</b> 버튼을 누르면 3×3 표가 생깁니다.</li>
      <li>표 안을 누르면 위에 <b>표</b> 막대가 나옵니다. 행·열 추가, 행·열 삭제, 표 삭제가 여기 있어요.</li>
      <li>칸 사이는 <kbd>Tab</kbd>이나 방향키, 마우스로 옮겨 다닙니다.</li>
    </ul>`],
  ['image', '사진 넣고 크기 바꾸기', `
    <ul>
      <li><b>사진</b> 버튼을 누르거나, 사진을 복사해 <kbd>Ctrl</kbd>+<kbd>V</kbd>, 또는 파일을 용지 위로 끌어다 놓습니다. (PNG·JPG·GIF·WEBP, 5MB까지)</li>
      <li>넣은 사진을 <b>한 번 누르면</b> 파란 틀이 생깁니다.
        <ul>
          <li>네 모서리를 끌면 크기가 바뀝니다(비율은 그대로).</li>
          <li>사진을 끌어 글 사이 다른 곳에 놓으면 그 자리로 옮겨집니다.</li>
          <li>위에 뜨는 막대: 왼쪽·가운데·오른쪽, 절반, 쪽 너비, 원래 크기, 삭제</li>
        </ul>
      </li>
    </ul>
    <p class="guide-tip">사진만 가운데로 보내고 싶으면 사진을 따로 한 줄에 두세요. 정렬은 줄 전체에 적용됩니다.</p>`],
  ['pages', '쪽 나누기·지우기', `
    <table class="guide-table">
      <tr><th>하고 싶은 것</th><th>이렇게</th></tr>
      <tr><td>여기서부터 다음 쪽에 쓰기</td><td><kbd>Ctrl</kbd>+<kbd>Enter</kbd> (또는 막대의 쪽 나눔 버튼)</td></tr>
      <tr><td>맨 끝에 빈 쪽 만들기</td><td>문서 아래 <b>+ 새 쪽</b></td></tr>
      <tr><td>쪽 하나 통째로 지우기</td><td>그 쪽 위에서 <b>오른쪽 클릭 → N쪽 삭제</b>. 실수했으면 <kbd>Ctrl</kbd>+<kbd>Z</kbd></td></tr>
      <tr><td>복사·붙여넣기 메뉴 쓰기</td><td>글자를 고른 채 오른쪽 클릭, 또는 <kbd>Shift</kbd>+오른쪽 클릭</td></tr>
    </table>
    <p class="guide-tip">글이 쪽 아래 끝에 닿으면 저절로 다음 쪽으로 넘어갑니다. 쪽 나눔은 일부러 새 쪽에서 시작하고 싶을 때만 쓰면 돼요.</p>`],
  ['headerfooter', '머리글·바닥글·쪽 번호', `
    <ul>
      <li>막대의 <b>머리글</b> 버튼(종이 모양)을 누르거나, 용지 <b>맨 위·맨 아래 여백을 두 번</b> 누르세요.</li>
      <li>머리글은 모든 쪽 위에, 바닥글은 모든 쪽 아래에 똑같이 들어갑니다. 쪽 번호는 아래 가운데나 오른쪽에 붙습니다.</li>
      <li>표지가 있다면 <b>첫 쪽에는 넣지 않기</b>를 체크하세요.</li>
    </ul>`],
  ['share', '함께 쓰기·내보내기', `
    <ul>
      <li><b>링크 복사</b>로 주소를 보내면 받은 사람도 같은 문서를 함께 고칩니다. 다른 사람의 커서는 색과 이름으로 보입니다.</li>
      <li>내가 소유한 문서는 <b>공유</b>에서 '보기만' 또는 '편집'을 정할 수 있습니다.</li>
      <li><b>버전 기록</b>: 예전 모습을 보고 그때로 되돌립니다.</li>
      <li><b>내보내기</b>: PDF(인쇄 창에서 'PDF로 저장'), Word(.docx)</li>
    </ul>`],
];

export const setupDocGuide = ({ button }) => setupGuide({
  button,
  seenKey: 'livedoc.docGuideSeen',
  title: '문서 사용법',
  lead: '워드처럼 쓰는 문서입니다. 궁금한 항목을 왼쪽에서 골라 보세요.',
  sections: SECTIONS,
});
