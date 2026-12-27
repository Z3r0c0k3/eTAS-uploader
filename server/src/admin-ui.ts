export function adminLoginPage(): string {
  return page("eTAS 관리자 로그인", `
    <main class="auth-shell">
      <section class="auth-card">
        <div class="brand">e</div>
        <p class="eyebrow">eTAS Uploader</p>
        <h1>관리자 로그인</h1>
        <p class="muted">관리자 비밀번호와 인증 앱의 6자리 코드를 입력하세요.</p>
        <form id="login-form" class="stack">
          <label>비밀번호<input name="password" type="password" autocomplete="current-password" minlength="12" required autofocus></label>
          <label>인증 코드<input name="totp" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" placeholder="000000" required></label>
          <p id="login-error" class="error" role="alert" hidden></p>
          <button class="primary" type="submit">로그인</button>
        </form>
      </section>
    </main>
  `);
}

export function adminDashboardPage(csrfToken: string): string {
  return page("eTAS 서비스 통합 관리", `
    <meta name="csrf-token" content="${escapeHtml(csrfToken)}">
    <header class="topbar">
      <div><p class="eyebrow">eTAS Uploader</p><h1>서비스 통합 관리자</h1></div>
      <button id="logout-button" class="ghost" type="button">로그아웃</button>
    </header>
    <main class="dashboard">
      <section class="panel issue-panel">
        <div><h2>새 차량 제품 키</h2><p class="muted">차량번호 뒤 4자리에 연결할 제품 키를 수동 발급합니다.</p></div>
        <form id="issue-form" class="issue-form">
          <input name="vehicleNumber" aria-label="차량번호 뒤 4자리" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" placeholder="1234" required>
          <button class="primary" type="submit">제품 키 발급</button>
        </form>
      </section>

      <section id="issued-key" class="issued-key" hidden>
        <div><strong id="issued-title">제품 키가 발급됐습니다</strong><p>이 키는 다시 조회할 수 없으니 지금 전달하거나 보관하세요.</p></div>
        <code id="issued-value"></code>
        <button id="copy-key" class="secondary" type="button">복사</button>
      </section>

      <section class="panel">
        <div class="section-heading"><div><h2>등록 차량</h2><p class="muted">이용 상태와 휴대폰 연결 여부를 관리합니다.</p></div><button id="refresh-button" class="ghost" type="button">새로고침</button></div>
        <p id="page-error" class="error" role="alert" hidden></p>
        <div class="table-wrap">
          <table><thead><tr><th>차량번호</th><th>상태</th><th>기기 연결</th><th>발급일</th><th>관리</th></tr></thead><tbody id="vehicle-list"></tbody></table>
        </div>
        <p id="empty-state" class="empty" hidden>아직 발급한 차량 제품 키가 없습니다.</p>
      </section>

      <section class="panel">
        <div class="section-heading"><div><h2>제품 키·서비스 문의</h2><p class="muted">웹사이트에서 접수된 최근 100건입니다. 문의 정보는 90일 후 자동 삭제됩니다.</p></div><button id="refresh-inquiries" class="ghost" type="button">새로고침</button></div>
        <p id="inquiry-error" class="error" role="alert" hidden></p>
        <div class="table-wrap">
          <table><thead><tr><th>유형</th><th>차량번호</th><th>전화번호</th><th>내용</th><th>접수일</th><th>관리</th></tr></thead><tbody id="inquiry-list"></tbody></table>
        </div>
        <p id="inquiry-empty" class="empty" hidden>접수된 문의가 없습니다.</p>
      </section>

      <section class="panel database-panel">
        <div class="section-heading">
          <div><h2>데이터베이스 관리</h2><p class="muted">운영 DB의 허용된 테이블을 조회하고 행을 직접 추가·수정·삭제합니다.</p></div>
          <div class="database-toolbar">
            <select id="db-table-select" aria-label="데이터베이스 테이블"></select>
            <button id="db-refresh" class="ghost" type="button">새로고침</button>
            <button id="db-create" class="primary" type="button">행 추가</button>
          </div>
        </div>
        <p class="warning"><strong>주의:</strong> 직접 수정은 제품 키·기기·제출 관계를 깨뜨릴 수 있습니다. 일반 작업은 위 전용 메뉴를 우선 사용하고 변경 전에 DB 볼륨을 백업하세요.</p>
        <p id="db-error" class="error" role="alert" hidden></p>
        <p id="db-summary" class="muted database-summary"></p>
        <div class="table-wrap database-table-wrap">
          <table><thead id="db-head"></thead><tbody id="db-body"></tbody></table>
        </div>
        <div class="database-pager">
          <button id="db-prev" class="ghost" type="button">이전</button>
          <span id="db-page" class="muted"></span>
          <button id="db-next" class="ghost" type="button">다음</button>
        </div>
      </section>
    </main>
    <dialog id="db-editor">
      <form id="db-editor-form" class="stack">
        <div><h2 id="db-editor-title">DB 행 편집</h2><p class="muted">열 이름을 키로 하는 JSON 객체를 입력하세요. boolean 값은 1 또는 0으로 저장됩니다.</p></div>
        <textarea id="db-editor-values" rows="16" spellcheck="false" required></textarea>
        <p id="db-editor-error" class="error" role="alert" hidden></p>
        <div class="dialog-actions"><button id="db-editor-cancel" class="ghost" type="button">취소</button><button class="primary" type="submit">저장</button></div>
      </form>
    </dialog>
  `);
}

export function adminSetupRequiredPage(): string {
  return page("eTAS 관리자 설정 필요", `
    <main class="auth-shell">
      <section class="auth-card">
        <div class="brand">e</div>
        <h1>관리자 인증 설정 필요</h1>
        <p class="muted">서버에 관리자 비밀번호 해시와 TOTP 비밀키를 설정한 뒤 다시 시작하세요.</p>
        <code>pnpm admin:credentials</code>
      </section>
    </main>
  `);
}

export const ADMIN_STYLES = `
:root{font-family:Pretendard,"Noto Sans KR",system-ui,-apple-system,sans-serif;color:#18251f;background:#f4f3ee;--green:#145c43;--dark:#0e4734;--soft:#e2efe8;--paper:#fffdf9;--line:#dedbd3;--muted:#667169;--danger:#a94032;--warning:#8b5b12}*{box-sizing:border-box}body{margin:0;min-width:320px;background:radial-gradient(circle at top right,#e6eee7 0,transparent 30%),#f4f3ee}button,input,select,textarea{font:inherit}button{cursor:pointer}.auth-shell{min-height:100vh;display:grid;place-items:center;padding:24px}.auth-card{width:min(100%,430px);padding:32px;border:1px solid var(--line);border-radius:26px;background:var(--paper);box-shadow:0 18px 50px rgba(30,55,42,.1)}.brand{display:grid;place-items:center;width:58px;height:58px;margin-bottom:22px;border-radius:18px;color:white;background:var(--green);font:900 2rem Georgia,serif}.eyebrow{margin:0;color:var(--green);font-size:.76rem;font-weight:850;letter-spacing:.1em;text-transform:uppercase}h1{margin:5px 0 10px;font-size:clamp(1.7rem,5vw,2.2rem);letter-spacing:-.04em}h2{margin:0 0 5px;font-size:1.2rem}.muted{margin:0;color:var(--muted);line-height:1.55}.stack{display:grid;gap:16px;margin-top:25px}label{display:grid;gap:7px;font-weight:750}input,select,textarea{width:100%;min-height:50px;padding:11px 13px;border:1px solid #cfcac1;border-radius:13px;color:#18251f;background:white}textarea{resize:vertical;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.85rem;line-height:1.5}input:focus,select:focus,textarea:focus{outline:3px solid #cde3d9;border-color:var(--green)}button{min-height:44px;border-radius:12px;padding:10px 16px;font-weight:800}.primary{border:0;color:white;background:var(--green)}.primary:hover{background:var(--dark)}.secondary,.ghost{border:1px solid var(--line);color:var(--dark);background:white}.error{margin:0;padding:10px 12px;border-radius:10px;color:var(--danger);background:#f9e8e4}.topbar{display:flex;align-items:center;justify-content:space-between;gap:20px;width:min(1280px,100%);margin:auto;padding:30px 24px 18px}.dashboard{display:grid;gap:16px;width:min(1280px,100%);margin:auto;padding:0 24px 50px}.panel{padding:22px;border:1px solid var(--line);border-radius:22px;background:var(--paper);box-shadow:0 5px 18px rgba(48,56,51,.04)}.issue-panel,.section-heading{display:flex;align-items:center;justify-content:space-between;gap:22px}.issue-form{display:grid;grid-template-columns:120px auto;gap:9px}.issued-key{display:grid;grid-template-columns:1fr minmax(220px,auto) auto;align-items:center;gap:14px;padding:18px 22px;border:1px solid #acd0be;border-radius:18px;background:var(--soft)}.issued-key p{margin:4px 0 0;color:var(--muted);font-size:.88rem}.issued-key code{overflow-wrap:anywhere;font-weight:800}.table-wrap{overflow-x:auto;margin-top:18px}table{width:100%;border-collapse:collapse;text-align:left}th,td{padding:13px 10px;border-bottom:1px solid #ece9e2;white-space:nowrap}th{color:var(--muted);font-size:.8rem}td{font-size:.92rem}.inquiry-message{min-width:220px;max-width:360px;overflow:hidden;text-overflow:ellipsis}.badge{display:inline-flex;padding:5px 8px;border-radius:999px;color:var(--green);background:var(--soft);font-size:.78rem;font-weight:800}.badge.disabled{color:var(--danger);background:#f9e8e4}.actions{display:flex;gap:7px}.actions button{min-height:36px;padding:7px 10px;font-size:.8rem}.empty{text-align:center;color:var(--muted);padding:28px}code{display:block;padding:11px;border-radius:10px;background:#f1efe9;overflow-wrap:anywhere}.database-toolbar{display:flex;flex-wrap:wrap;gap:8px}.database-toolbar select{min-height:44px;min-width:220px;width:auto;padding-block:8px}.warning{margin:18px 0 0;padding:12px 14px;border:1px solid #ead5aa;border-radius:12px;color:var(--warning);background:#fff8e8;line-height:1.5}.database-summary{margin-top:15px}.database-table-wrap{max-height:620px}.database-table-wrap th{position:sticky;top:0;z-index:1;background:var(--paper)}.database-cell{max-width:260px;overflow:hidden;text-overflow:ellipsis}.database-pager{display:flex;align-items:center;justify-content:center;gap:14px;margin-top:16px}.database-pager button{min-height:38px}.database-pager button:disabled{cursor:not-allowed;opacity:.45}dialog{width:min(760px,calc(100% - 30px));padding:24px;border:1px solid var(--line);border-radius:22px;color:#18251f;background:var(--paper);box-shadow:0 24px 70px rgba(15,35,25,.25)}dialog::backdrop{background:rgba(10,20,15,.48)}dialog .stack{margin-top:0}.dialog-actions{display:flex;justify-content:flex-end;gap:9px}@media(max-width:700px){.issue-panel,.section-heading{align-items:stretch;flex-direction:column}.issue-form{grid-template-columns:1fr}.issued-key{grid-template-columns:1fr}.topbar{padding-top:22px}.dashboard{padding-inline:14px}.panel{padding:17px}.database-toolbar{display:grid;grid-template-columns:1fr 1fr}.database-toolbar select{grid-column:1/-1;width:100%}}
`;

export const ADMIN_SCRIPT = `
const csrf=document.querySelector('meta[name="csrf-token"]')?.content||'';
const loginForm=document.querySelector('#login-form');
const errorText=(body,status)=>body?.error?.message||('요청을 처리하지 못했습니다 ('+status+')');
async function jsonRequest(url,options={}){const method=options.method||'GET';const headers={...(options.headers||{})};if(method!=='GET'&&csrf)headers['x-csrf-token']=csrf;const response=await fetch(url,{...options,headers,credentials:'same-origin'});const body=await response.json().catch(()=>({}));if(response.status===401&&url!=='/admin/login')location.assign('/admin');if(!response.ok)throw new Error(errorText(body,response.status));return body}
function cell(text,className=''){const td=document.createElement('td');td.textContent=text;if(className)td.className=className;return td}
function actionButton(label,handler){const button=document.createElement('button');button.type='button';button.className='secondary';button.textContent=label;button.addEventListener('click',handler);return button}
if(loginForm){loginForm.addEventListener('submit',async event=>{event.preventDefault();const message=document.querySelector('#login-error');message.hidden=true;const form=new FormData(loginForm);try{await jsonRequest('/admin/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:String(form.get('password')||''),totp:String(form.get('totp')||'')})});location.replace('/admin')}catch(error){message.textContent=error.message;message.hidden=false}})}
const list=document.querySelector('#vehicle-list');
if(list){const pageError=document.querySelector('#page-error');const empty=document.querySelector('#empty-state');const issued=document.querySelector('#issued-key');const issuedTitle=document.querySelector('#issued-title');const issuedValue=document.querySelector('#issued-value');function showError(error){pageError.textContent=error.message;pageError.hidden=false}function showKey(vehicle,key,reissued=false){issuedTitle.textContent=(reissued?'새 제품 키':'제품 키')+'가 발급됐습니다 · '+vehicle;issuedValue.textContent=key;issued.hidden=false;issued.scrollIntoView({behavior:'smooth',block:'nearest'})}function render(items){list.replaceChildren();empty.hidden=items.length!==0;for(const item of items){const row=document.createElement('tr');row.append(cell(item.vehicleNumber));const status=document.createElement('td');const badge=document.createElement('span');badge.className='badge'+(item.active?'':' disabled');badge.textContent=item.active?'이용 중':'중지';status.append(badge);row.append(status);row.append(cell(item.claimed?'연결됨':'미등록'));row.append(cell(new Date(item.createdAt).toLocaleDateString('ko-KR')));const manage=document.createElement('td');manage.className='actions';manage.append(actionButton(item.active?'중지':'재개',async()=>{if(item.active&&!confirm(item.vehicleNumber+' 차량 이용을 중지할까요?'))return;try{await jsonRequest('/admin/api/product-keys/'+encodeURIComponent(item.id),{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({active:!item.active})});await load()}catch(error){showError(error)}}));manage.append(actionButton('재발급',async()=>{if(!confirm('기존 휴대폰 연결이 즉시 해제됩니다. 새 제품 키를 발급할까요?'))return;try{const result=await jsonRequest('/admin/api/product-keys/'+encodeURIComponent(item.id)+'/reissue',{method:'POST'});showKey(item.vehicleNumber,result.productKey,true);await load()}catch(error){showError(error)}}));row.append(manage);list.append(row)}}async function load(){pageError.hidden=true;try{const result=await jsonRequest('/admin/api/product-keys');render(result.items)}catch(error){showError(error)}}document.querySelector('#refresh-button').addEventListener('click',load);document.querySelector('#issue-form').addEventListener('submit',async event=>{event.preventDefault();pageError.hidden=true;const form=new FormData(event.currentTarget);try{const result=await jsonRequest('/admin/api/product-keys',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({vehicleNumber:String(form.get('vehicleNumber')||'')})});showKey(result.vehicleNumber,result.productKey);event.currentTarget.reset();await load()}catch(error){showError(error)}});document.querySelector('#copy-key').addEventListener('click',async()=>{await navigator.clipboard.writeText(issuedValue.textContent||'');document.querySelector('#copy-key').textContent='복사됨'});document.querySelector('#logout-button').addEventListener('click',async()=>{try{await jsonRequest('/admin/logout',{method:'POST'})}finally{location.replace('/admin')}});load()}
const inquiryList=document.querySelector('#inquiry-list');
if(inquiryList){const empty=document.querySelector('#inquiry-empty');const error=document.querySelector('#inquiry-error');function showInquiryError(caught){error.textContent=caught.message;error.hidden=false}function renderInquiries(items){inquiryList.replaceChildren();empty.hidden=items.length!==0;for(const item of items){const row=document.createElement('tr');row.append(cell(item.type==='PURCHASE'?'제품 키':'서비스'));row.append(cell(item.vehicleNumber||'-'));row.append(cell(item.contact));row.append(cell(item.message||'-','inquiry-message'));row.append(cell(new Date(item.createdAt).toLocaleString('ko-KR')));const manage=document.createElement('td');manage.className='actions';manage.append(actionButton('삭제',async()=>{if(!confirm('이 문의를 삭제할까요?'))return;try{await jsonRequest('/admin/api/inquiries/'+encodeURIComponent(item.id),{method:'DELETE'});await loadInquiries()}catch(caught){showInquiryError(caught)}}));row.append(manage);inquiryList.append(row)}}async function loadInquiries(){error.hidden=true;try{const result=await jsonRequest('/admin/api/inquiries');renderInquiries(result.items)}catch(caught){showInquiryError(caught)}}document.querySelector('#refresh-inquiries').addEventListener('click',loadInquiries);loadInquiries()}
const dbSelect=document.querySelector('#db-table-select');
if(dbSelect){const dbHead=document.querySelector('#db-head');const dbBody=document.querySelector('#db-body');const dbError=document.querySelector('#db-error');const dbSummary=document.querySelector('#db-summary');const dbPageText=document.querySelector('#db-page');const dbPrev=document.querySelector('#db-prev');const dbNext=document.querySelector('#db-next');const dbDialog=document.querySelector('#db-editor');const dbForm=document.querySelector('#db-editor-form');const dbValues=document.querySelector('#db-editor-values');const dbEditorError=document.querySelector('#db-editor-error');const pageSize=50;let offset=0;let currentPage;let editKey=null;function showDbError(caught){dbError.textContent=caught.message;dbError.hidden=false}function displayValue(value){if(value===null)return 'null';if(typeof value==='string')return value;return JSON.stringify(value)}function openDbEditor(row){editKey=row?String(row[currentPage.primaryKey]):null;document.querySelector('#db-editor-title').textContent=editKey===null?'새 '+currentPage.name+' 행':'행 수정 · '+editKey;const values={};if(row){for(const column of currentPage.columns){if(column.name!==currentPage.primaryKey)values[column.name]=row[column.name]}}dbValues.value=JSON.stringify(values,null,2);dbEditorError.hidden=true;dbDialog.showModal()}function renderDb(page){currentPage=page;dbHead.replaceChildren();dbBody.replaceChildren();const header=document.createElement('tr');for(const column of page.columns){const th=document.createElement('th');th.textContent=column.name+(column.primaryKey?' · PK':'');th.title=column.type+(column.notNull?' · NOT NULL':'');header.append(th)}const actionHead=document.createElement('th');actionHead.textContent='관리';header.append(actionHead);dbHead.append(header);for(const item of page.rows){const row=document.createElement('tr');for(const column of page.columns){const td=cell(displayValue(item[column.name]),'database-cell');td.title=displayValue(item[column.name]);row.append(td)}const actions=document.createElement('td');actions.className='actions';actions.append(actionButton('수정',()=>openDbEditor(item)));actions.append(actionButton('삭제',async()=>{const key=String(item[page.primaryKey]);if(!confirm(page.name+'의 '+key+' 행을 삭제할까요? 관련 데이터가 함께 삭제되거나 작업이 실패할 수 있습니다.'))return;dbError.hidden=true;try{await jsonRequest('/admin/api/database/'+encodeURIComponent(page.name)+'/'+encodeURIComponent(key),{method:'DELETE'});await loadDb()}catch(caught){showDbError(caught)}}));row.append(actions);dbBody.append(row)}const start=page.total===0?0:page.offset+1;const end=Math.min(page.offset+page.rows.length,page.total);dbSummary.textContent=page.name+' · '+page.total.toLocaleString('ko-KR')+'행 · 기본 키 '+page.primaryKey;dbPageText.textContent=start+'–'+end+' / '+page.total.toLocaleString('ko-KR');dbPrev.disabled=page.offset===0;dbNext.disabled=page.offset+page.rows.length>=page.total}async function loadTables(){dbError.hidden=true;try{const selected=dbSelect.value;const result=await jsonRequest('/admin/api/database/tables');dbSelect.replaceChildren();for(const item of result.items){const option=document.createElement('option');option.value=item.name;option.textContent=item.name+' ('+item.rowCount.toLocaleString('ko-KR')+')';dbSelect.append(option)}if(selected&&result.items.some(item=>item.name===selected))dbSelect.value=selected;await loadDb()}catch(caught){showDbError(caught)}}async function loadDb(){if(!dbSelect.value)return;dbError.hidden=true;try{const page=await jsonRequest('/admin/api/database/'+encodeURIComponent(dbSelect.value)+'?limit='+pageSize+'&offset='+offset);renderDb(page)}catch(caught){showDbError(caught)}}dbSelect.addEventListener('change',()=>{offset=0;loadDb()});document.querySelector('#db-refresh').addEventListener('click',loadTables);document.querySelector('#db-create').addEventListener('click',()=>openDbEditor(null));dbPrev.addEventListener('click',()=>{offset=Math.max(0,offset-pageSize);loadDb()});dbNext.addEventListener('click',()=>{offset+=pageSize;loadDb()});document.querySelector('#db-editor-cancel').addEventListener('click',()=>dbDialog.close());dbForm.addEventListener('submit',async event=>{event.preventDefault();dbEditorError.hidden=true;try{const values=JSON.parse(dbValues.value);if(!values||typeof values!=='object'||Array.isArray(values))throw new Error('JSON 객체를 입력하세요');const table=currentPage.name;const url='/admin/api/database/'+encodeURIComponent(table)+(editKey===null?'':'/'+encodeURIComponent(editKey));await jsonRequest(url,{method:editKey===null?'POST':'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({values})});dbDialog.close();await loadTables()}catch(caught){dbEditorError.textContent=caught.message;dbEditorError.hidden=false}});loadTables()}
`;

function page(title: string, body: string): string {
  return `<!doctype html><html lang="ko"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>${escapeHtml(title)}</title><link rel="stylesheet" href="/admin/styles.css"><script src="/admin/app.js" defer></script></head><body>${body}</body></html>`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[character]!);
}
