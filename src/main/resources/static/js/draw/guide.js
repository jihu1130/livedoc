// 그림판 사용법
import { setupGuide } from '../common/guide.js';

const SECTIONS = [
  ['tools', '도구 고르기', `
    <p>위 막대에서 도구를 고르고 하얀 판 위에서 끌면 그려집니다. 괄호 안 글자는 키보드로 바로 고르는 단축키입니다.</p>
    <table class="guide-table">
      <tr><th>도구</th><th>쓰는 법</th></tr>
      <tr><td>선택 <kbd>V</kbd></td><td>도형을 눌러 고르고, 끌어서 옮깁니다.</td></tr>
      <tr><td>손 <kbd>H</kbd></td><td>판 전체를 끌어 화면을 옮깁니다.</td></tr>
      <tr><td>펜 <kbd>P</kbd></td><td>자유롭게 그립니다. 펜 태블릿·스타일러스는 누르는 세기에 따라 굵기가 바뀌어요.</td></tr>
      <tr><td>직선 <kbd>L</kbd> · 사각형 <kbd>R</kbd> · 원 <kbd>O</kbd></td><td>끌어서 그립니다. <kbd>Shift</kbd>를 누르고 끌면 반듯하게(45도, 정사각형, 정원).</td></tr>
      <tr><td>화살표 <kbd>A</kbd></td><td>도형에서 다른 도형으로 끌면 둘이 이어집니다. 도형을 옮겨도 화살표가 따라와요.</td></tr>
      <tr><td>글상자 <kbd>T</kbd></td><td>누른 자리에 글을 쓰고 <kbd>Enter</kbd>. 줄을 바꾸려면 <kbd>Shift</kbd>+<kbd>Enter</kbd>. 있는 글은 두 번 눌러 고칩니다.</td></tr>
      <tr><td>이미지</td><td>툴바 버튼, 붙여넣기(<kbd>Ctrl</kbd>+<kbd>V</kbd>), 끌어다 놓기로 넣습니다. 모서리를 끌면 비율을 지키며 크기가 바뀌어요.</td></tr>
      <tr><td>지우개 <kbd>E</kbd></td><td>문지른 도형이 지워집니다.</td></tr>
    </table>`],
  ['style', '색·굵기 바꾸기', `
    <ul>
      <li>막대의 <b>선 색</b>, <b>채우기 색</b>, <b>선 굵기</b>를 먼저 고르고 그리면 그 모양으로 그려집니다.</li>
      <li>이미 그린 도형을 고른 채 바꾸면 그 도형이 바뀝니다.</li>
      <li><b>채우기 없음</b>을 누르면 사각형·원 속이 비어 있게 됩니다. 다시 누르면 칠해집니다.</li>
      <li>화살촉 상자에서 끝 / 양쪽 / 없음을 고릅니다.</li>
    </ul>`],
  ['select', '고르기·옮기기·크기', `
    <table class="guide-table">
      <tr><th>하고 싶은 것</th><th>이렇게</th></tr>
      <tr><td>여러 개 고르기</td><td><kbd>Shift</kbd>+누르기, 또는 빈 곳에서 끌어 네모로 감싸기. 전부는 <kbd>Ctrl</kbd>+<kbd>A</kbd></td></tr>
      <tr><td>크기 바꾸기</td><td>고른 것의 네 모서리 점을 끌기 (<kbd>Shift</kbd>: 비율 유지)</td></tr>
      <tr><td>지우기</td><td><kbd>Delete</kbd></td></tr>
      <tr><td>앞으로·뒤로</td><td><kbd>Ctrl</kbd>+<kbd>]</kbd> · <kbd>Ctrl</kbd>+<kbd>[</kbd> (Shift까지 누르면 맨 앞·맨 뒤)</td></tr>
      <tr><td>레이어</td><td>툴바의 <b>레이어</b> 버튼: 추가·순서·숨기기·잠그기. 새 도형은 파랗게 표시된 지금 레이어에 들어가요.</td></tr>
      <tr><td>복사·붙여넣기·복제</td><td><kbd>Ctrl</kbd>+<kbd>C</kbd> · <kbd>Ctrl</kbd>+<kbd>V</kbd> · <kbd>Ctrl</kbd>+<kbd>D</kbd></td></tr>
      <tr><td>화살표 다시 잇기</td><td>화살표를 고르면 양 끝에 동그란 점이 생깁니다. 끌어서 다른 도형에 놓으세요.</td></tr>
      <tr><td>되돌리기·다시 하기</td><td><kbd>Ctrl</kbd>+<kbd>Z</kbd> · <kbd>Ctrl</kbd>+<kbd>Y</kbd></td></tr>
    </table>`],
  ['view', '화면 옮기기·확대', `
    <ul>
      <li>마우스 휠로 위아래, <kbd>스페이스</kbd>를 누른 채 끌면 어느 방향이든 화면이 움직입니다.</li>
      <li><kbd>Ctrl</kbd>+휠, 또는 오른쪽 아래의 <b>− / +</b>로 확대·축소합니다. 가운데 숫자를 누르면 100%로.</li>
      <li>판은 끝이 없어요. 그림이 어디 있는지 모르겠으면 오른쪽 아래 <b>맞추기</b>로 전체를 봅니다.</li>
    </ul>`],
  ['share', '함께 그리기·내보내기', `
    <ul>
      <li><b>링크 복사</b>로 주소를 보내면 같이 그릴 수 있습니다. 다른 사람의 마우스와 그리는 중인 선이 흐리게 보여요.</li>
      <li>되돌리기는 내가 그린 것만 되돌립니다. 다른 사람이 그린 것은 그대로예요.</li>
      <li><b>내보내기</b>: PNG(사진 파일), SVG(늘려도 깨지지 않는 그림 파일)</li>
    </ul>`],
];

export const setupDrawGuide = ({ button }) => setupGuide({
  button,
  seenKey: 'livedoc.drawGuideSeen',
  title: '그림판 사용법',
  lead: '여럿이 함께 그리는 화이트보드입니다. 도형을 그리고 화살표로 이어 보세요.',
  sections: SECTIONS,
});
