export function adminLoginPage(): string {
  return page("eTAS 관리자 로그인", `
    <main class="auth-shell">
      <section class="auth-card">
        <div class="brand">e</div>
        <p class="eyebrow">eTAS Uploader</p>
        <h1>관리자 로그인</h1>
        <p class="muted">관리자 비밀번호와 인증 앱의 6자리 코드를 입력하세요.</p>
        <form id="login-form" method="post" class="stack">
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
      <section class="panel">
        <h2>사용자 계정 발급</h2>
        <p class="muted">이용을 승인한 사용자에게 앱 로그인 정보를 개별 전달하세요. 발급한 비밀번호는 다시 볼 수 없습니다.</p>
        <form id="create-user-form" class="stack" method="post" autocomplete="off">
          <div class="credentials">
            <label>앱 아이디
              <input name="username" autocomplete="off" autocapitalize="none" spellcheck="false" pattern="[a-zA-Z0-9][a-zA-Z0-9._\\-]{2,31}" minlength="3" maxlength="32" placeholder="예시 driver01" required>
              <small>영문·숫자로 시작하는 3~32자입니다. 마침표, 밑줄, 하이픈을 허용하며 소문자로 저장합니다.</small>
            </label>
            <label>비밀번호
              <input name="password" type="password" autocomplete="new-password" minlength="10" maxlength="128" required>
              <small>공백을 포함해 10~128자입니다. 공백만 입력할 수 없습니다.</small>
            </label>
            <label>비밀번호 확인
              <input name="passwordConfirm" type="password" autocomplete="new-password" minlength="10" maxlength="128" required>
            </label>
          </div>
          <label>기존 기기 자료 연결 <small>선택 사항입니다. 기존 자료가 필요한 경우에만 사용자와 기기 정보를 대조한 후 선택하세요.</small>
            <select id="legacy-device" name="legacyDeviceId" autocomplete="off" disabled>
              <option value="">기존 기기 자료를 연결하지 않음</option>
            </select>
          </label>
          <div id="legacy-warning" class="warning" hidden>
            <strong>연결할 기기와 사용자를 다시 확인하세요.</strong>
            <p id="legacy-summary"></p>
            <label class="check"><input id="confirm-legacy" type="checkbox" disabled>이 사용자가 해당 기기의 공단 계정과 제출 이력에 접근할 권한이 있음을 확인했습니다.</label>
          </div>
          <p id="create-error" class="error" role="alert" hidden></p>
          <div class="dialog-actions"><button id="create-user" class="primary" type="submit" disabled>계정 발급</button></div>
        </form>
      </section>

      <section class="panel">
        <div class="section-heading">
          <div><h2>계정 목록</h2><p class="muted" id="user-summary">계정을 불러오는 중입니다.</p></div>
          <button id="refresh-button" class="ghost" type="button">새로고침</button>
        </div>
        <p id="user-status" role="status" hidden></p>
        <p id="page-error" class="error" role="alert" hidden></p>
        <div class="table-wrap">
          <table><thead><tr><th>앱 아이디</th><th>상태</th><th>발급일</th><th>마지막 로그인</th><th>관리</th></tr></thead><tbody id="user-list"></tbody></table>
        </div>
        <p id="empty-state" class="empty" hidden>아직 발급한 계정이 없습니다.</p>
      </section>

      <section class="panel">
        <div class="section-heading"><div><h2>서비스 문의</h2><p class="muted">웹사이트에서 접수된 최근 100건입니다. 문의 정보는 90일 후 자동 삭제됩니다.</p></div><button id="refresh-inquiries" class="ghost" type="button">새로고침</button></div>
        <p id="inquiry-error" class="error" role="alert" hidden></p>
        <div class="table-wrap">
          <table><thead><tr><th>전화번호</th><th>내용</th><th>접수일</th><th>관리</th></tr></thead><tbody id="inquiry-list"></tbody></table>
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
        <p class="warning"><strong>수정 전 주의사항</strong> 직접 수정하면 계정과 기기, 제출 기록의 연결이 끊어질 수 있습니다. 일반 작업은 위 전용 메뉴를 우선 사용하고 변경 전에 DB 볼륨을 백업하세요.</p>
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
    <dialog id="password-dialog" aria-labelledby="password-title">
      <form id="reset-password-form" method="post" class="stack" autocomplete="off">
        <div>
          <h2 id="password-title">비밀번호 재설정</h2>
          <p class="muted"><strong id="reset-username"></strong> 계정의 기존 로그인은 해제됩니다. 새 비밀번호를 사용자에게 개별 전달하세요.</p>
        </div>
        <label>새 비밀번호
          <input name="password" type="password" autocomplete="new-password" minlength="10" maxlength="128" required autofocus>
          <small>공백을 포함해 10~128자입니다. 공백만 입력할 수 없습니다.</small>
        </label>
        <label>새 비밀번호 확인
          <input name="passwordConfirm" type="password" autocomplete="new-password" minlength="10" maxlength="128" required>
        </label>
        <p id="password-error" class="error" role="alert" hidden></p>
        <div class="dialog-actions">
          <button type="button" id="cancel-reset" class="ghost">취소</button>
          <button type="submit" class="primary">비밀번호 재설정</button>
        </div>
      </form>
    </dialog>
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
:root{font-family:Pretendard,"Noto Sans KR",system-ui,-apple-system,sans-serif;color:#18251f;background:#f4f3ee;--green:#145c43;--dark:#0e4734;--soft:#e2efe8;--paper:#fffdf9;--line:#dedbd3;--muted:#667169;--danger:#a94032;--warning:#8b5b12}*{box-sizing:border-box}body{margin:0;min-width:320px;background:radial-gradient(circle at top right,#e6eee7 0,transparent 30%),#f4f3ee}button,input,select,textarea{font:inherit}button{cursor:pointer}.auth-shell{min-height:100vh;display:grid;place-items:center;padding:24px}.auth-card{width:min(100%,430px);padding:32px;border:1px solid var(--line);border-radius:26px;background:var(--paper);box-shadow:0 18px 50px rgba(30,55,42,.1)}.brand{display:grid;place-items:center;width:58px;height:58px;margin-bottom:22px;border-radius:18px;color:white;background:var(--green);font:900 2rem Georgia,serif}.eyebrow{margin:0;color:var(--green);font-size:.76rem;font-weight:850;letter-spacing:.1em;text-transform:uppercase}h1{margin:5px 0 10px;font-size:clamp(1.7rem,5vw,2.2rem);letter-spacing:-.04em}h2{margin:0 0 5px;font-size:1.2rem}.muted{margin:0;color:var(--muted);line-height:1.55}.stack{display:grid;gap:16px;margin-top:25px}label{display:grid;gap:7px;font-weight:750}input,select,textarea{width:100%;min-height:50px;padding:11px 13px;border:1px solid #cfcac1;border-radius:13px;color:#18251f;background:white}textarea{resize:vertical;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.85rem;line-height:1.5}input:focus,select:focus,textarea:focus{outline:3px solid #cde3d9;border-color:var(--green)}button{min-height:44px;border-radius:12px;padding:10px 16px;font-weight:800}.primary{border:0;color:white;background:var(--green)}.primary:hover{background:var(--dark)}.secondary,.ghost{border:1px solid var(--line);color:var(--dark);background:white}.error{margin:0;padding:10px 12px;border-radius:10px;color:var(--danger);background:#f9e8e4}.topbar{display:flex;align-items:center;justify-content:space-between;gap:20px;width:min(1280px,100%);margin:auto;padding:30px 24px 18px}.dashboard{display:grid;gap:16px;width:min(1280px,100%);margin:auto;padding:0 24px 50px}.panel{padding:22px;border:1px solid var(--line);border-radius:22px;background:var(--paper);box-shadow:0 5px 18px rgba(48,56,51,.04)}.section-heading{display:flex;align-items:center;justify-content:space-between;gap:22px}
[hidden]{display:none!important}button:disabled{cursor:not-allowed;opacity:.5}
.panel,label,select,.credentials>label{min-width:0}
.credentials{display:grid;gap:16px;grid-template-columns:repeat(3,minmax(0,1fr));align-items:start}
label small{font-size:.85rem;font-weight:500;line-height:1.5;color:var(--muted)}
#legacy-warning{margin:0;overflow-wrap:anywhere}.check{display:flex;align-items:flex-start;font-weight:650}.check input{width:18px;min-height:18px;margin:3px 3px 0 0;flex:none;accent-color:var(--green)}
#password-dialog{max-width:460px;overflow-wrap:anywhere}
#user-status{margin:16px 0 0;padding:12px 14px;border-radius:12px;background:var(--soft);color:var(--dark);font-weight:700;overflow-wrap:anywhere}
#page-error{margin-top:16px}#user-list td:first-child{font-weight:750}.actions .disable-user{color:var(--danger)}
@media(max-width:800px){.credentials{grid-template-columns:1fr}}
.table-wrap{overflow-x:auto;margin-top:18px}table{width:100%;border-collapse:collapse;text-align:left}th,td{padding:13px 10px;border-bottom:1px solid #ece9e2;white-space:nowrap}th{color:var(--muted);font-size:.8rem}td{font-size:.92rem}.inquiry-message{min-width:220px;max-width:360px;white-space:pre-wrap;overflow-wrap:anywhere}.badge{display:inline-flex;padding:5px 8px;border-radius:999px;color:var(--green);background:var(--soft);font-size:.78rem;font-weight:800}.badge.disabled{color:var(--danger);background:#f9e8e4}.actions{display:flex;gap:7px}.actions button{min-height:36px;padding:7px 10px;font-size:.8rem}.empty{text-align:center;color:var(--muted);padding:28px}code{display:block;padding:11px;border-radius:10px;background:#f1efe9;overflow-wrap:anywhere}.database-toolbar{display:flex;flex-wrap:wrap;gap:8px}.database-toolbar select{min-height:44px;min-width:220px;width:auto;padding-block:8px}.warning{margin:18px 0 0;padding:12px 14px;border:1px solid #ead5aa;border-radius:12px;color:var(--warning);background:#fff8e8;line-height:1.5}.database-summary{margin-top:15px}.database-table-wrap{max-height:620px}.database-table-wrap th{position:sticky;top:0;z-index:1;background:var(--paper)}.database-cell{max-width:260px;overflow:hidden;text-overflow:ellipsis}.database-pager{display:flex;align-items:center;justify-content:center;gap:14px;margin-top:16px}.database-pager button{min-height:38px}.database-pager button:disabled{cursor:not-allowed;opacity:.45}dialog{width:min(760px,calc(100% - 30px));padding:24px;border:1px solid var(--line);border-radius:22px;color:#18251f;background:var(--paper);box-shadow:0 24px 70px rgba(15,35,25,.25)}dialog::backdrop{background:rgba(10,20,15,.48)}dialog .stack{margin-top:0}.dialog-actions{display:flex;justify-content:flex-end;gap:9px}@media(max-width:700px){.section-heading{align-items:stretch;flex-direction:column}.topbar{padding-top:22px}.dashboard{padding-inline:14px}.panel{padding:17px}.database-toolbar{display:grid;grid-template-columns:1fr 1fr}.database-toolbar select{grid-column:1/-1;width:100%}}
`;

export const ADMIN_SCRIPT = `
const csrf=document.querySelector('meta[name="csrf-token"]')?.content||'';
const loginForm=document.querySelector('#login-form');
const errorText=(body,status)=>body?.error?.message||('요청을 처리하지 못했습니다 ('+status+')');
async function jsonRequest(url,options={}){const method=options.method||'GET';const headers={...(options.headers||{})};if(method!=='GET'&&csrf)headers['x-csrf-token']=csrf;const response=await fetch(url,{...options,headers,credentials:'same-origin'});const body=await response.json().catch(()=>({}));if(response.status===401&&url!=='/admin/login')location.assign('/admin');if(!response.ok)throw new Error(errorText(body,response.status));return body}
function cell(text,className=''){const td=document.createElement('td');td.textContent=text;if(className)td.className=className;return td}
function actionButton(label,handler){const button=document.createElement('button');button.type='button';button.className='secondary';button.textContent=label;button.addEventListener('click',handler);return button}
if(loginForm){loginForm.addEventListener('submit',async event=>{event.preventDefault();const message=document.querySelector('#login-error');message.hidden=true;const form=new FormData(loginForm);try{await jsonRequest('/admin/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:String(form.get('password')||''),totp:String(form.get('totp')||'')})});location.replace('/admin')}catch(error){message.textContent=error.message;message.hidden=false}})}
const list=document.querySelector('#user-list');
if(list){
  const create=document.querySelector('#create-user-form');
  const legacy=document.querySelector('#legacy-device');
  const approve=document.querySelector('#confirm-legacy');
  const createError=document.querySelector('#create-error');
  const refresh=document.querySelector('#refresh-button');
  const pageError=document.querySelector('#page-error');
  const status=document.querySelector('#user-status');
  const summary=document.querySelector('#user-summary');
  const dialog=document.querySelector('#password-dialog');
  const reset=document.querySelector('#reset-password-form');
  const passwordError=document.querySelector('#password-error');
  let resetUser=null;
  let busy=false;
  let loaded=false;

  function show(element,message){
    element.textContent=message;
    element.hidden=false;
  }
  function setBusy(value){
    busy=value;
    refresh.disabled=value;
    for(const control of document.querySelectorAll('#create-user-form input, #create-user-form button, #user-list button, #reset-password-form input, #reset-password-form button')){
      control.disabled=value;
    }
    legacy.disabled=value||legacy.options.length<=1;
    approve.disabled=value||!legacy.value;
    document.querySelector('#create-user').disabled=value||!loaded;
  }
  function updateLegacy(){
    const selected=legacy.value;
    approve.checked=false;
    approve.required=!!selected;
    approve.disabled=busy||!selected;
    document.querySelector('#legacy-warning').hidden=!selected;
    document.querySelector('#legacy-summary').textContent=selected
      ?legacy.selectedOptions[0].textContent+' → '+(create.elements.username.value.toLowerCase()||'발급할 아이디')
      :'';
  }
  function formatDate(value){
    return value?new Date(value).toLocaleString('ko-KR'):'로그인 기록 없음';
  }
  function renderUsers(items,devices){
    legacy.replaceChildren(new Option('기존 기기 자료를 연결하지 않음',''));
    for(const device of devices){
      legacy.add(new Option([device.name,formatDate(device.createdAt),device.id].join(' · '),device.id));
    }
    legacy.value='';
    updateLegacy();
    const active=items.filter(user=>user.active).length;
    summary.textContent='전체 '+items.length+'개 · 사용 중 '+active+'개 · 중지 '+(items.length-active)+'개';
    document.querySelector('#empty-state').hidden=items.length!==0;
    list.replaceChildren();
    for(const user of items){
      const row=document.createElement('tr');
      const state=cell('');
      const badge=document.createElement('span');
      badge.className=user.active?'badge':'badge disabled';
      badge.textContent=user.active?'사용 중':'중지';
      state.append(badge);
      const actions=cell('','actions');
      const toggle=actionButton(user.active?'사용 중지':'다시 활성화',()=>toggleUser(user));
      if(user.active)toggle.classList.add('disable-user');
      actions.append(toggle,actionButton('비밀번호 재설정',()=>{
        resetUser=user;
        reset.reset();
        passwordError.hidden=true;
        document.querySelector('#reset-username').textContent=user.username;
        dialog.showModal();
      }));
      row.append(cell(user.username),state,cell(formatDate(user.createdAt)),cell(formatDate(user.lastLoginAt)),actions);
      list.append(row);
    }
  }
  async function loadUsers(){
    pageError.hidden=true;
    try{
      const result=await jsonRequest('/admin/api/users');
      renderUsers(result.items,result.unassignedDevices);
      loaded=true;
    }catch(error){
      loaded=false;
      renderUsers([],[]);
      document.querySelector('#empty-state').hidden=true;
      summary.textContent='새로고침을 눌러 목록을 다시 불러오세요.';
      show(pageError,error.message);
    }
  }
  async function refreshUsers(){
    if(busy)return;
    setBusy(true);
    status.hidden=true;
    try{await loadUsers()}finally{setBusy(false)}
  }
  async function mutate(user,payload,errorElement,message){
    if(busy)return;
    setBusy(true);
    status.hidden=true;
    errorElement.hidden=true;
    try{
      const url='/admin/api/users'+(user?'/'+encodeURIComponent(user.id):'');
      await jsonRequest(url,{
        method:user?'PATCH':'POST',
        headers:{'content-type':'application/json'},
        body:JSON.stringify(payload),
      });
      if(!user)create.reset();
      if(dialog.open)dialog.close();
      show(status,message);
      await loadUsers();
    }catch(error){
      show(errorElement,error.message);
    }finally{
      setBusy(false);
    }
  }
  function toggleUser(user){
    const prompt=user.active
      ?' 계정의 사용을 중지할까요? 현재 로그인은 해제되고 계정 자료는 유지됩니다.'
      :' 계정을 다시 활성화할까요? 기존 비밀번호로 로그인할 수 있습니다.';
    if(!confirm(user.username+prompt))return;
    return mutate(user,{active:!user.active},pageError,user.username+(user.active?' 계정 사용을 중지했습니다.':' 계정을 다시 활성화했습니다.'));
  }
  function takePassword(form,error){
    const password=form.elements.password.value;
    const confirmation=form.elements.passwordConfirm.value;
    form.elements.password.value='';
    form.elements.passwordConfirm.value='';
    if(!password.trim()||password.length<10||password.length>128){
      show(error,'공백만으로는 사용할 수 없습니다. 비밀번호를 10~128자로 입력하세요.');
    }else if(password!==confirmation){
      show(error,'비밀번호가 일치하지 않습니다. 두 칸에 같은 비밀번호를 입력하세요.');
    }else{
      return password;
    }
    form.elements.password.focus();
  }
  legacy.addEventListener('change',updateLegacy);
  create.elements.username.addEventListener('input',updateLegacy);
  create.addEventListener('submit',event=>{
    event.preventDefault();
    if(busy||!loaded)return;
    const username=create.elements.username.value.toLowerCase();
    if(!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)){
      return show(createError,'아이디에 허용된 문자와 길이를 확인하세요.');
    }
    if(legacy.value&&!approve.checked)return show(createError,'기존 기기 자료의 접근 권한을 확인하세요.');
    const password=takePassword(create,createError);
    if(!password)return;
    const payload={username,password};
    if(legacy.value)payload.legacyDeviceId=legacy.value;
    mutate(null,payload,createError,username+' 계정을 발급했습니다.'+(legacy.value?' 선택한 기존 기기 자료를 연결했습니다.':''));
  });
  reset.addEventListener('submit',event=>{
    event.preventDefault();
    if(busy||!resetUser)return;
    const password=takePassword(reset,passwordError);
    if(password)mutate(resetUser,{password},passwordError,resetUser.username+' 계정의 비밀번호를 재설정했습니다.');
  });
  dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault()});
  dialog.addEventListener('close',()=>{reset.reset();resetUser=null});
  document.querySelector('#cancel-reset').addEventListener('click',()=>dialog.close());
  refresh.addEventListener('click',refreshUsers);
  document.querySelector('#logout-button').addEventListener('click',async()=>{
    try{await jsonRequest('/admin/logout',{method:'POST'})}finally{location.replace('/admin')}
  });
  refreshUsers();
}
const inquiryList=document.querySelector('#inquiry-list');
if(inquiryList){const empty=document.querySelector('#inquiry-empty');const error=document.querySelector('#inquiry-error');function showInquiryError(caught){error.textContent=caught.message;error.hidden=false}function renderInquiries(items){inquiryList.replaceChildren();empty.hidden=items.length!==0;for(const item of items){const row=document.createElement('tr');row.append(cell(item.contact));row.append(cell(item.message||'-','inquiry-message'));row.append(cell(new Date(item.createdAt).toLocaleString('ko-KR')));const manage=document.createElement('td');manage.className='actions';manage.append(actionButton('삭제',async()=>{if(!confirm('이 문의를 삭제할까요?'))return;try{await jsonRequest('/admin/api/inquiries/'+encodeURIComponent(item.id),{method:'DELETE'});await loadInquiries()}catch(caught){showInquiryError(caught)}}));row.append(manage);inquiryList.append(row)}}async function loadInquiries(){error.hidden=true;try{const result=await jsonRequest('/admin/api/inquiries');renderInquiries(result.items)}catch(caught){showInquiryError(caught)}}document.querySelector('#refresh-inquiries').addEventListener('click',loadInquiries);loadInquiries()}
const dbSelect=document.querySelector('#db-table-select');
if(dbSelect){const dbHead=document.querySelector('#db-head');const dbBody=document.querySelector('#db-body');const dbError=document.querySelector('#db-error');const dbSummary=document.querySelector('#db-summary');const dbPageText=document.querySelector('#db-page');const dbPrev=document.querySelector('#db-prev');const dbNext=document.querySelector('#db-next');const dbDialog=document.querySelector('#db-editor');const dbForm=document.querySelector('#db-editor-form');const dbValues=document.querySelector('#db-editor-values');const dbEditorError=document.querySelector('#db-editor-error');const pageSize=50;let offset=0;let currentPage;let editKey=null;function showDbError(caught){dbError.textContent=caught.message;dbError.hidden=false}function displayValue(value){if(value===null)return 'null';if(typeof value==='string')return value;return JSON.stringify(value)}function openDbEditor(row){editKey=row?String(row[currentPage.primaryKey]):null;document.querySelector('#db-editor-title').textContent=editKey===null?'새 '+currentPage.name+' 행':'행 수정 · '+editKey;const values={};if(row){for(const column of currentPage.columns){if(column.name!==currentPage.primaryKey)values[column.name]=row[column.name]}}dbValues.value=JSON.stringify(values,null,2);dbEditorError.hidden=true;dbDialog.showModal()}function renderDb(page){currentPage=page;dbHead.replaceChildren();dbBody.replaceChildren();const header=document.createElement('tr');for(const column of page.columns){const th=document.createElement('th');th.textContent=column.name+(column.primaryKey?' · PK':'');th.title=column.type+(column.notNull?' · NOT NULL':'');header.append(th)}const actionHead=document.createElement('th');actionHead.textContent='관리';header.append(actionHead);dbHead.append(header);for(const item of page.rows){const row=document.createElement('tr');for(const column of page.columns){const td=cell(displayValue(item[column.name]),'database-cell');td.title=displayValue(item[column.name]);row.append(td)}const actions=document.createElement('td');actions.className='actions';actions.append(actionButton('수정',()=>openDbEditor(item)));actions.append(actionButton('삭제',async()=>{const key=String(item[page.primaryKey]);if(!confirm(page.name+'의 '+key+' 행을 삭제할까요? 관련 데이터가 함께 삭제되거나 작업이 실패할 수 있습니다.'))return;dbError.hidden=true;try{await jsonRequest('/admin/api/database/'+encodeURIComponent(page.name)+'/'+encodeURIComponent(key),{method:'DELETE'});await loadDb()}catch(caught){showDbError(caught)}}));row.append(actions);dbBody.append(row)}const start=page.total===0?0:page.offset+1;const end=Math.min(page.offset+page.rows.length,page.total);dbSummary.textContent=page.name+' · '+page.total.toLocaleString('ko-KR')+'행 · 기본 키 '+page.primaryKey;dbPageText.textContent=start+'–'+end+' / '+page.total.toLocaleString('ko-KR');dbPrev.disabled=page.offset===0;dbNext.disabled=page.offset+page.rows.length>=page.total}async function loadTables(){dbError.hidden=true;try{const selected=dbSelect.value;const result=await jsonRequest('/admin/api/database/tables');dbSelect.replaceChildren();for(const item of result.items){const option=document.createElement('option');option.value=item.name;option.textContent=item.name+' ('+item.rowCount.toLocaleString('ko-KR')+')';dbSelect.append(option)}if(selected&&result.items.some(item=>item.name===selected))dbSelect.value=selected;await loadDb()}catch(caught){showDbError(caught)}}async function loadDb(){if(!dbSelect.value)return;dbError.hidden=true;try{const page=await jsonRequest('/admin/api/database/'+encodeURIComponent(dbSelect.value)+'?limit='+pageSize+'&offset='+offset);renderDb(page)}catch(caught){showDbError(caught)}}dbSelect.addEventListener('change',()=>{offset=0;loadDb()});document.querySelector('#db-refresh').addEventListener('click',loadTables);document.querySelector('#db-create').addEventListener('click',()=>openDbEditor(null));dbPrev.addEventListener('click',()=>{offset=Math.max(0,offset-pageSize);loadDb()});dbNext.addEventListener('click',()=>{offset+=pageSize;loadDb()});document.querySelector('#db-editor-cancel').addEventListener('click',()=>dbDialog.close());dbForm.addEventListener('submit',async event=>{event.preventDefault();dbEditorError.hidden=true;try{const values=JSON.parse(dbValues.value);if(!values||typeof values!=='object'||Array.isArray(values))throw new Error('JSON 객체를 입력하세요');const table=currentPage.name;const url='/admin/api/database/'+encodeURIComponent(table)+(editKey===null?'':'/'+encodeURIComponent(editKey));await jsonRequest(url,{method:editKey===null?'POST':'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({values})});dbDialog.close();await loadTables()}catch(caught){dbEditorError.textContent=caught.message;dbEditorError.hidden=false}});loadTables()}
`;

function page(title: string, body: string): string {
  return `<!doctype html><html lang="ko"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>${escapeHtml(title)}</title><link rel="stylesheet" href="/admin/styles.css"><script src="/admin/app.js" defer></script></head><body>${body}</body></html>`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[character]!);
}
