# duo-seen

사용자와 AI Agent가 같은 workbook을 동시에 읽고 수정하는 local-first 앱입니다. 사용자는 웹 브라우저에서 workbook을 편집하고, AI Agent는 MCP를 통해 동일한 workbook을 조회하고 수정합니다. 한쪽에서 수정한 내용은 다른 쪽에 실시간으로 반영됩니다.

이 프로젝트는 조사 내용을 Excel 파일에 저장하면 사용자와 AI Agent가 그 파일을 동시에 확인할 수 없다는 불편함을 해결하기 위해 시작되었습니다.

## 핵심 개념

| 용어 | 의미 |
| --- | --- |
| workbook | 하나의 문서 단위입니다. 제목, 상단 정보 영역(`info`, Markdown), 여러 sheet를 포함합니다. |
| folder | workbook을 정리하는 단위입니다. data 폴더 안의 실제 directory이며, workbook을 옮겨도 id와 변경 로그는 바뀌지 않습니다. |
| sheet | 표 하나입니다. column 목록과 row 목록을 가집니다. |
| column | 이름과 type을 가집니다. type은 `text`, `number`, `checkbox`, `date`, `select`, `multi_select`, `url` 중 하나입니다. |
| row | 표의 한 행입니다. 선택 사항으로 body를 가질 수 있습니다. |
| body | row를 선택했을 때 표시되는 본문입니다. json-render spec으로 저장되며 Generative UI로 렌더링됩니다. |
| change | 한 번의 수정입니다. 수정한 actor, 수정 사유(`reason`), 수정 내용(`ops`)을 기록합니다. |
| rev | workbook에 적용된 change의 개수입니다. 수정할 때마다 1씩 증가합니다. |
| timeline | change 목록을 사용자에게 보여주는 화면입니다. 특정 rev로 복원할 수 있습니다. |

## 구조

npm workspace이며 package는 3개입니다.

| Package | 경로 | 역할 |
| --- | --- | --- |
| `@duo-seen/core` | `packages/core` | Domain model과 순수 함수(`prepare`, `applyChange`, `diff`)가 있습니다. I/O가 없습니다. |
| `duo-seen` | `apps/server` | Node.js 서버입니다. 파일 저장, HTTP API, SSE, MCP, export, CLI를 담당합니다. |
| `@duo-seen/web` | `apps/web` | React 웹 클라이언트입니다. |

## 반드시 지켜야 하는 규칙

1. `changes.jsonl`이 유일한 원본(source of truth)입니다. workbook 폴더에 있는 나머지 파일은 서버가 매번 다시 생성하는 snapshot이므로, 서버는 snapshot을 읽지 않습니다.
2. `changes.jsonl`에 이미 기록된 줄은 수정하거나 삭제하지 않습니다. 배포된 operation kind의 의미도 변경하지 않으며, 새로운 동작이 필요하면 새로운 kind를 추가합니다.
3. workbook state는 `applyChange`만 변경합니다. Parsing, validation, id 할당, type 변환은 모두 `prepare`에서 수행합니다.
4. HTTP route와 MCP tool은 동일한 `WorkbookService` 함수를 호출합니다. 한쪽에만 존재하는 로직을 만들지 않습니다.
5. AI Agent가 수행하는 모든 수정에는 비어 있지 않은 `reason`이 필요합니다.
6. `packages/core`에서는 Node.js API와 DOM API를 사용하지 않습니다.
7. MCP tool의 결과는 context window를 절약하도록 작성합니다. 결과는 간결한 text이며, 기본값으로 paging과 truncation을 적용합니다.
8. 서버는 기본적으로 `127.0.0.1`에만 bind하며, 모든 요청에서 `Host`와 `Origin`을 검사합니다.
9. On-disk format, MCP tool, HTTP API, package 경계를 변경하려면 먼저 ADR을 작성합니다.

## 문서

작업을 시작하기 전에 `.agents/docs/develop/README.md`에 있는 index를 읽고, 작업과 관련된 문서만 추가로 읽습니다.

| 경로 | 내용 | 언어 |
| --- | --- | --- |
| `AGENTS.md` | 앱 설명과 기본 지침입니다. | 한국어 (개발 용어는 영어) |
| `.agents/docs/develop/` | 코드 규칙, 폴더 규칙, 파일 형식, API, MCP tool, test, 작업 절차에 대한 지침입니다. | 영어 |
| `.agents/docs/adr/` | ADR(Architecture Decision Records)입니다. `duo-seen-adr` 저장소를 연결한 git submodule입니다. 이 저장소는 비공개이므로, 접근 권한이 있는 사람만 가져올 수 있습니다. | 영어 |

- `develop/` 문서는 현재 적용되는 규칙을 기술하고, ADR은 그 규칙을 정한 이유를 기술합니다.
- 코드 변경으로 인해 문서의 내용이 사실과 달라지면, 같은 commit에서 문서를 수정합니다.
- `README.md`(영어)와 `README.ko.md`(한국어)는 같은 내용을 담습니다. 한쪽을 수정하면 같은 commit에서 다른 쪽도 수정합니다.
- 문서를 작성하는 규칙은 각 폴더의 `README.md`에 있습니다.
- ADR을 추가할 때는 submodule 안에서 먼저 commit한 다음, 이 저장소에서 submodule pointer를 commit합니다.

## 명령

Repository root에서 실행합니다.

| 명령 | 동작 |
| --- | --- |
| `git submodule update --init` | Clone 직후에 ADR submodule을 가져옵니다. ADR 저장소에 접근 권한이 있을 때만 실행합니다. |
| `npm install` | Dependency를 설치합니다. |
| `npm run dev` | 서버(port 4820)와 Vite dev server(port 5173)를 실행합니다. |
| `npm run check` | Biome과 TypeScript compiler로 검사합니다. |
| `npm test` | 모든 test를 실행합니다. |
| `npm run build` | 배포용으로 build합니다. |
| `npm run e2e` | build된 앱을 Firefox로 실행하여, MCP로 수정한 내용이 화면에 반영되는지 검증합니다. |

## 작업 완료 기준

1. `npm run check`와 `npm test`가 통과해야 합니다.
2. 변경한 동작을 실제로 실행하여 확인해야 합니다. 서버를 변경했다면 실행 중인 서버에 route나 MCP tool을 호출하고, 웹을 변경했다면 `npm run build`와 `npm run e2e`를 실행합니다.
3. Commit message는 Conventional Commits 형식(`type(scope): description`)으로 작성하며, description과 body는 한국어로 작성하되, 각 줄은 `~함`, `~추가`, `~변경`과 같은 명사형으로 끝냅니다. AI co-author나 model 정보는 포함하지 않습니다.
