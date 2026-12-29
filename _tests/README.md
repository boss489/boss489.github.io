# 다이어그램 작성과 검증

게시글에 `mermaid` 코드 블록을 넣으면 공통 레이아웃이 SVG로 표시한다.

````markdown
```mermaid
sequenceDiagram
    accTitle: 상품 조회
    participant Client
    participant API
    Client->>API: GET /products/1
    API-->>Client: 상품 응답
```
````

- 관계·구조는 `flowchart`, 요청·응답 순서는 `sequenceDiagram`으로 작성한다.
- 원본 코드 보기·복사, 가로 스크롤, 확대·축소, 라이트·다크 모드를 지원한다.
- 렌더러가 로드되지 않거나 문법이 잘못되면 원본 코드를 펼쳐 보여 준다. JavaScript를 끈 경우에도 코드 블록은 남는다.
- 기존 이미지 파일과 외부에서 접근하는 URL은 유지한다.
- DNS 조회·설정·포함 관계를 HTTP 요청 경로와 구분한다. 실제 메시지의 발신자와 수신자를 시퀀스의 참여자로 둔다.
- 성공 경로만 그렸다면 조건을 명시한다. 캐시 Hit/Miss, 커밋과 무효화, 재시도 한도, 실패·보상 분기를 본문과 대조한다.
- 설정값·API 대응·선택 기준은 표로 표현한다. 여러 단계가 없는 항목까지 화살표로 만들지 않는다.

## 라이브러리

Mermaid **13.0.0**의 `dist/mermaid.min.js`를 `assets/journal/vendor/`에 포함했다. MIT 라이선스는 같은 디렉터리의 `mermaid-LICENSE.txt`에 있다. 도식이 있는 글에서만 로드하며 외부 CDN이나 Jekyll 플러그인은 필요하지 않다.

원본 패키지: https://registry.npmjs.org/mermaid/-/mermaid-13.0.0.tgz

버전 변경 시 배포 파일과 레이아웃의 경로를 함께 수정하고 아래 검사를 다시 실행한다.

## 브라우저 검사

Chrome과 Node.js용 Playwright가 설치된 환경에서 실행한다. Playwright가 별도 경로에 설치돼 있으면 해당 `node_modules`를 `NODE_PATH`로 지정한다. 테스트 도구는 GitHub Pages 빌드에 필요하지 않다.

```sh
JEKYLL_ENV=production bundle exec jekyll serve --host 127.0.0.1 --port 4001 --destination /tmp/diagram-site --disable-disk-cache
# 별도 터미널
node _tests/diagrams.cjs /tmp/diagram-site http://127.0.0.1:4001
node _tests/diagram-ui.cjs http://127.0.0.1:4001
```

첫 검사는 도식이 있는 모든 페이지를 찾아 360·390·430·768·1440·1920px, 라이트·다크 모드에서 확인한다. SVG 렌더링, 글자 겹침·잘림, 본문 가로 넘침, 14px 이상의 표시 글자 크기, 4.5:1 이상의 글자 대비를 검사한다. 상세 결과는 `/tmp/diagram-report.json`에 저장한다.

두 번째 검사는 코드 복사, 확대·축소·스크롤, 닫기와 포커스 복귀, SVG ID 중복, 라이브러리 로드 실패와 문법 오류 처리를 확인한다. 시퀀스의 메시지·분기 배경이 생명선을 가리는지, 넓은 구성도의 시작 노드가 모바일과 확대 창에서 보이는지도 검사한다.

대량 검사에서는 Utterances API의 호출 제한을 피하려고 댓글 스크립트를 제외한다. 댓글 연결과 대표 화면의 실제 가독성은 별도로 브라우저에서 확인한다. 자동 검사는 다이어그램에 기술된 시스템의 정확성을 검증하지 않는다.
