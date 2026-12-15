# (보령)유안메디 CSO

여러 사람이 함께 쓰는 CSO 관리 프로그램. 설계안: https://claude.ai/artifact/5t55LGPPDMd5ET76HZnUza

- 화면: React + Vite (`src/`)
- 데이터베이스·로그인·파일: Supabase (`supabase/`)
- 권한: 데이터베이스 규칙(RLS)으로 막는다. 보령 수수료율은 `product_rates_internal` 에만 있고 관리자·사무직원만 읽는다.
- 삭제 없음: 모든 표에 DELETE 정책이 없고, 대신 `archived_at`(보관). 모든 변경은 `audit_log` 에 남는다.

## 처음 설치 (한 번만)

1. Supabase → SQL Editor → New query → `setup_all.sql`(시트 자료가 들어 있어 저장소에는 없고 프로젝트 폴더 `cso-app/setup/`에 있음) 내용을 붙여 넣고 Run.
2. Supabase → Authentication → Users → Add user → Create new user: 관리자 이메일·비밀번호, Auto Confirm 체크. **맨 처음 만든 사용자가 자동으로 관리자**가 된다.
3. Supabase → Edge Functions → Deploy a new function → Via Editor: 이름 `create-user`, `supabase/functions/create-user/index.ts` 내용을 붙여 넣고 Deploy. (프로그램의 '사용자·권한' 화면에서 계정을 만들 때 쓰인다.)
4. 같은 방법으로 이름 `login-id`, `supabase/functions/login-id/index.ts` 를 Deploy. 함수 설정에서 **Verify JWT(Enforce JWT verification)를 끈다** (로그인 전에 부르는 기능). 아이디로 로그인할 때 쓰인다.
4. Cloudflare Pages → 이 GitHub 저장소 연결 → 빌드 명령 `npm run build`, 출력 폴더 `dist`.
5. Supabase → Authentication → URL Configuration → Site URL 에 배포된 주소를 넣는다.

## 개발

```bash
npm install
npm run dev        # http://localhost:5173
npm run build
```

연결 정보는 `.env.production` (공개 주소·공개 키만). 비밀 키(service_role, secret)는 저장소에 넣지 않는다.

## 검사

`supabase/tests/rls_test.sql` 은 권한 규칙 검사다(딜러가 보령 요율·다른 업체 자료를 못 보는지, 삭제가 막히는지, 잠긴 달 수정이 막히는지 등). 로컬 PostgreSQL 에 `stub_supabase.sql` → `migrations/0001_init.sql` → `rls_test.sql` 순서로 넣으면 된다.

`scripts/make_seed.py` 는 시트에서 옮긴 자료(`supabase/seed/*.tsv`)와 보령 요율표 엑셀로 `seed.sql` 을 만든다. 2026-11 보령 제출대상 합계 2,738,104원(메디칼파트너스 2,589,262 · 유안메디 148,842)이 시트와 일치하는 것을 확인했다.
