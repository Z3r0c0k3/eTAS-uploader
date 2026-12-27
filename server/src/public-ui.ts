type PublicPage = "home" | "product-key" | "contact" | "privacy" | "location";

export function homePage(): string {
  return publicPage(
    "운행기록 제출을 더 간단하게",
    "휴대폰에서 DTR·D20 파일과 DATA 폴더의 TXT 운행기록을 접수하고 공단 eTAS 제출을 자동화합니다.",
    "home",
    `
      <main>
        <section class="hero wrap">
          <div class="hero-copy">
            <p class="eyebrow">ETAS SIMPLE UPLOAD</p>
            <h1>운행기록 제출,<br><span>더 짧고 확실하게.</span></h1>
            <p class="lead">Android에서 운행기록 폴더 접근을 허용하면 다음부터는 USB를 연결할 때 앱이 기록을 찾아 보냅니다. 파일이나 폴더를 직접 선택할 수도 있습니다.</p>
            <div class="hero-actions">
              <a class="button primary" href="/product-key">무료 제품 키 신청</a>
              <a class="button secondary" href="/contact">서비스 문의</a>
            </div>
            <div class="chips" aria-label="지원 범위"><span>Android 베타</span><span>ECO DTG-1000</span><span>ITR-100L</span><span>GNC-2000</span></div>
          </div>
          <div class="phone-preview" aria-label="앱 처리 흐름 미리보기">
            <div class="preview-top"><span>ETAS 간편 제출</span><i></i></div>
            <strong>운행기록 보내기</strong>
            <div class="preview-card accent"><b>01</b><span>USB 연결<small>등록한 폴더에서 기록 찾기</small></span></div>
            <div class="preview-card"><b>02</b><span>자동 접수<small>DTR · D20 · DATA 폴더</small></span></div>
            <div class="preview-card"><b>03</b><span>기록 처리<small>검사 후 설정에 따라 공단 전송</small></span></div>
          </div>
        </section>

        <section class="section wrap" id="how-it-works">
          <div class="section-heading"><p class="eyebrow">HOW IT WORKS</p><h2>복잡한 PC 작업을 세 단계로</h2><p>기존 eTAS 제출 절차는 그대로 사용하면서 반복되는 파일 처리와 화면 조작을 자동화합니다.</p></div>
          <div class="feature-grid">
            <article><span class="step">1</span><h3>계정 연결</h3><p>차량번호 뒤 4자리와 제품 키로 등록한 뒤 공단 계정과 운행기록장치 종류를 설정합니다.</p></article>
            <article><span class="step">2</span><h3>USB 연결</h3><p>ECO DTG-1000의 DTR 파일과 GNC-2000의 D20 파일을 읽습니다. ITR-100L은 DATA 폴더의 TXT를 한 곳에 모아 ZIP 파일로 보냅니다.</p></article>
            <article><span class="step">3</span><h3>자동 처리</h3><p>서버에 접수한 기록은 변환과 검사를 거칩니다. 공단 전송을 켜면 검사 후 eTAS로 전송합니다.</p></article>
          </div>
        </section>

        <section class="section contrast">
          <div class="wrap split">
            <div><p class="eyebrow">FOR DRIVERS</p><h2>차량 한 대에 필요한 것만</h2><p>제품 키 하나는 차량번호 뒤 4자리와 공단 계정 한 개에 연결됩니다. 휴대폰을 바꿔도 기존 제품 키로 무료 이전할 수 있고, 이전 즉시 예전 휴대폰은 사용할 수 없습니다.</p></div>
            <ul class="check-list"><li>공단 계정은 휴대폰에 저장하지 않음</li><li>전송 여부를 사용자가 직접 선택</li><li>진행 상태와 실패 사유를 한국어로 안내</li><li>광고나 복잡한 메뉴 없이 제출에 집중</li></ul>
          </div>
        </section>

        <section class="section wrap cta-card">
          <div><p class="eyebrow">START</p><h2>무료로 시작해보세요</h2><p>현재 베타 기간에는 차량 단위 제품 키를 무료로 발급합니다.</p></div>
          <a class="button primary" href="/product-key">무료 제품 키 신청</a>
        </section>
      </main>
    `,
  );
}

export function productKeyPage(): string {
  return publicPage(
    "무료 제품 키 신청",
    "차량 한 대와 공단 계정 한 개에 연결할 eTAS 간편 제출 제품 키를 무료로 신청합니다.",
    "product-key",
    `
      <main class="subpage wrap">
        <section class="subpage-title"><p class="eyebrow">PRODUCT KEY</p><h1>무료 제품 키 신청</h1><p>차량 한 대에 사용할 제품 키를 신청하면 관리자가 확인 후 입력하신 연락처로 전달합니다. 새 휴대폰에서는 기존 키를 그대로 입력해 무료로 이전할 수 있습니다.</p></section>
        <div class="purchase-layout">
          <section class="product-card">
            <div class="product-icon">PK</div>
            <p class="eyebrow">1 VEHICLE</p>
            <h2>차량용 제품 키</h2>
            <p class="product-description">차량번호 뒤 4자리를 기준으로 공단 계정 한 개를 연결합니다.</p>
            <ul class="check-list"><li>DTR·D20 파일과 DATA 폴더 접수</li><li>변환·검사·공단 전송 자동화</li><li>Android USB 자동 업로드</li><li>기존 키로 새 휴대폰 무료 이전</li></ul>
            <div class="price-note"><strong>이용 요금</strong><span>무료</span></div>
          </section>
          ${inquiryForm("PURCHASE")}
        </div>
        <section class="notice-box"><strong>알아두세요</strong><p>제품 키는 관리자가 직접 발급합니다. 안전한 곳에 보관하세요. 키를 새 휴대폰에 입력하면 기존 휴대폰 연결은 즉시 해제됩니다. 키를 분실한 경우 문의 페이지에서 무료 재발급을 요청할 수 있습니다.</p></section>
      </main>
    `,
  );
}

export function contactPage(): string {
  return publicPage(
    "문의하기",
    "eTAS 간편 제출의 설치, 지원 장치, 제품 키와 장애에 관해 문의합니다.",
    "contact",
    `
      <main class="subpage wrap">
        <section class="subpage-title"><p class="eyebrow">CONTACT</p><h1>무엇을 도와드릴까요?</h1><p>설치, 지원 장치, 제품 키, 제출 오류에 관한 내용을 남겨주시면 확인 후 입력하신 연락처로 답변드립니다.</p></section>
        <div class="contact-layout">
          <aside class="contact-guide">
            <h2>빠른 확인</h2>
            <div><b>제품 키가 없어요</b><p>무료 제품 키 신청 페이지에서 차량번호 뒤 4자리와 연락처를 남겨주세요.</p></div>
            <div><b>제출이 멈췄어요</b><p>오류가 발생한 시각과 앱에 표시된 문구, 운행기록장치 모델을 함께 적어주세요.</p></div>
            <div><b>휴대폰을 바꿨어요</b><p>새 휴대폰에서 기존 제품 키와 차량번호를 입력하면 무료로 이전됩니다. 이전 휴대폰은 즉시 로그아웃됩니다.</p></div>
          </aside>
          ${inquiryForm("SUPPORT")}
        </div>
      </main>
    `,
  );
}

export function productKeyHelpPage(): string {
  return `<!doctype html><html lang="ko"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex"><title>제품 키 도움말 · eTAS 간편 제출</title><link rel="stylesheet" href="/site/styles.css"></head><body class="help-body"><main class="help-card"><div class="mini-brand" aria-label="eTAS 간편 제출"><span>ET</span><strong>eTAS 간편 제출</strong></div><p class="eyebrow">PRODUCT KEY HELP</p><h1>제품 키는 어디에서 받나요?</h1><p>공식 제품 키 신청 페이지에서 차량번호 뒤 4자리와 연락처를 남겨주세요. 관리자가 확인 후 무료로 발급합니다. 휴대폰만 교체했다면 기존 키를 새 휴대폰에 입력하세요. 제품 키를 분실했다면 문의 페이지에서 재발급을 요청해주세요.</p><a class="button primary" href="/product-key?source=app">무료 제품 키 신청</a><small>제품 키는 관리자가 직접 발급해 입력하신 연락처로 안내합니다.</small></main></body></html>`;
}

export const PUBLIC_STYLES = `
:root{font-family:Pretendard,"Noto Sans KR",system-ui,-apple-system,BlinkMacSystemFont,sans-serif;color:#14251e;background:#f7f8f5;--green:#116149;--green-dark:#0b4434;--mint:#dff1e9;--blue:#2388ee;--paper:#fff;--line:#dce4df;--muted:#63736a;--shadow:0 18px 55px rgba(20,61,45,.1)}*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;min-width:320px;background:radial-gradient(circle at 85% 3%,#dff2e9 0,transparent 28%),#f7f8f5}a{color:inherit;text-decoration:none}button,input,textarea{font:inherit}.wrap{width:min(1120px,calc(100% - 40px));margin-inline:auto}.site-header{position:sticky;z-index:20;top:0;border-bottom:1px solid rgba(220,228,223,.8);background:rgba(247,248,245,.86);backdrop-filter:blur(18px)}.header-inner{display:flex;align-items:center;justify-content:space-between;min-height:74px}.logo{display:flex;align-items:center;gap:10px;font-weight:900;letter-spacing:-.03em}.logo-mark,.mini-brand span{display:grid;place-items:center;width:40px;height:40px;border-radius:13px;color:#fff;background:linear-gradient(145deg,#31bde9,#2475ef);box-shadow:0 8px 18px rgba(35,136,238,.22);font-size:.8rem;letter-spacing:-.03em}.site-nav{display:flex;align-items:center;gap:6px}.site-nav a{padding:10px 13px;border-radius:12px;color:#52635a;font-size:.9rem;font-weight:750}.site-nav a:hover,.site-nav a.active{color:var(--green);background:var(--mint)}.menu-button{display:none;border:0;background:transparent;font-size:1.5rem}.hero{display:grid;grid-template-columns:minmax(0,1.16fr) minmax(320px,.84fr);align-items:center;gap:70px;min-height:700px;padding-block:80px}.eyebrow{margin:0 0 10px;color:var(--green);font-size:.76rem;font-weight:900;letter-spacing:.13em}.hero h1,.subpage-title h1,.help-card h1{margin:0;letter-spacing:-.065em;line-height:1.06}.hero h1{font-size:clamp(3rem,7vw,5.6rem)}.hero h1 span{color:var(--green)}.lead{max-width:650px;margin:25px 0 31px;color:var(--muted);font-size:clamp(1.03rem,2vw,1.22rem);line-height:1.75}.hero-actions{display:flex;flex-wrap:wrap;gap:10px}.button{display:inline-flex;align-items:center;justify-content:center;min-height:52px;padding:13px 21px;border:1px solid transparent;border-radius:15px;font-weight:850;cursor:pointer}.button.primary{color:#fff;background:var(--green);box-shadow:0 10px 24px rgba(17,97,73,.2)}.button.primary:hover{background:var(--green-dark)}.button.secondary{border-color:var(--line);background:rgba(255,255,255,.85)}.chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:25px}.chips span{padding:7px 10px;border:1px solid var(--line);border-radius:999px;color:#66766d;background:rgba(255,255,255,.6);font-size:.76rem;font-weight:700}.phone-preview{justify-self:center;width:min(100%,370px);padding:25px;border:1px solid #d5e1da;border-radius:38px;background:#fff;box-shadow:var(--shadow)}.preview-top{display:flex;justify-content:space-between;color:var(--green);font-size:.75rem;font-weight:850;letter-spacing:.08em}.preview-top i{width:10px;height:10px;border-radius:50%;background:#31a675;box-shadow:0 0 0 5px #def2e9}.phone-preview>strong{display:block;margin:9px 0 28px;font-size:1.65rem;letter-spacing:-.05em}.preview-card{display:flex;align-items:center;gap:14px;margin-top:10px;padding:17px;border:1px solid var(--line);border-radius:18px}.preview-card.accent{color:white;border-color:var(--green);background:var(--green)}.preview-card b{display:grid;place-items:center;width:42px;height:42px;border-radius:13px;background:#edf6f2}.preview-card.accent b{color:var(--green);background:white}.preview-card span{display:grid;gap:4px;font-weight:850}.preview-card small{color:var(--muted);font-weight:600}.preview-card.accent small{color:#cfe5dc}.section{padding-block:105px}.section-heading{max-width:700px;margin-bottom:40px}.section-heading h2,.split h2,.cta-card h2{margin:0;font-size:clamp(2rem,4vw,3rem);letter-spacing:-.055em}.section-heading>p:last-child,.split>div>p:last-child,.cta-card p{color:var(--muted);line-height:1.7}.feature-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}.feature-grid article{min-height:250px;padding:27px;border:1px solid var(--line);border-radius:24px;background:var(--paper);box-shadow:0 8px 28px rgba(31,59,46,.05)}.step{display:grid;place-items:center;width:43px;height:43px;border-radius:14px;color:var(--green);background:var(--mint);font-weight:900}.feature-grid h3{margin:35px 0 10px;font-size:1.3rem}.feature-grid p{margin:0;color:var(--muted);line-height:1.65}.contrast{background:#102b22;color:white}.split{display:grid;grid-template-columns:1fr 1fr;align-items:center;gap:80px}.contrast .eyebrow{color:#7ed3b4}.contrast .split>div>p:last-child{color:#b7c9c1}.check-list{display:grid;gap:11px;margin:0;padding:0;list-style:none}.check-list li{position:relative;padding-left:28px;line-height:1.55}.check-list li:before{content:"✓";position:absolute;left:0;color:#6fd0ad;font-weight:900}.cta-card{display:flex;align-items:center;justify-content:space-between;gap:30px;margin-block:90px;padding:42px;border:1px solid #cfe2d9;border-radius:30px;background:linear-gradient(135deg,#fff,#e9f5ef)}.cta-card p{margin-bottom:0}.site-footer{border-top:1px solid var(--line);background:#fff}.footer-inner{display:flex;justify-content:space-between;gap:30px;padding-block:35px;color:var(--muted);font-size:.82rem}.footer-links{display:flex;gap:18px}.subpage{padding-block:85px 110px}.subpage-title{max-width:760px;margin-bottom:45px}.subpage-title h1{font-size:clamp(2.5rem,6vw,4.5rem)}.subpage-title>p:last-child{color:var(--muted);font-size:1.08rem;line-height:1.7}.purchase-layout,.contact-layout{display:grid;grid-template-columns:1fr 1fr;align-items:start;gap:20px}.product-card,.inquiry-card,.contact-guide{padding:31px;border:1px solid var(--line);border-radius:26px;background:white;box-shadow:0 8px 32px rgba(25,61,45,.05)}.product-icon{display:grid;place-items:center;width:64px;height:64px;margin-bottom:26px;border-radius:20px;color:white;background:var(--green);font-weight:900}.product-card h2,.inquiry-card h2,.contact-guide h2{margin:0 0 10px;font-size:1.55rem;letter-spacing:-.035em}.product-description,.form-intro{color:var(--muted);line-height:1.65}.product-card .check-list{margin-top:28px}.product-card .check-list li:before{color:var(--green)}.price-note{display:flex;justify-content:space-between;gap:15px;margin-top:28px;padding-top:20px;border-top:1px solid var(--line)}.price-note span{color:var(--green);font-weight:800}.inquiry-form{display:grid;gap:15px;margin-top:24px}.inquiry-form label{display:grid;gap:7px;color:#42534a;font-weight:780}.inquiry-form input,.inquiry-form textarea{width:100%;border:1px solid #cad5ce;border-radius:13px;padding:12px 13px;color:#14251e;background:#fff}.inquiry-form input{min-height:50px}.inquiry-form textarea{min-height:125px;resize:vertical}.inquiry-form input:focus,.inquiry-form textarea:focus{outline:3px solid #cce7db;border-color:var(--green)}.privacy-check{display:flex!important;grid-template-columns:auto 1fr!important;align-items:flex-start;gap:9px!important;color:var(--muted)!important;font-size:.82rem;font-weight:600!important;line-height:1.5}.privacy-check input{width:18px;min-height:18px;margin-top:2px}.honeypot{position:absolute!important;left:-9999px!important}.form-status{margin:0;padding:11px 12px;border-radius:11px;color:var(--green-dark);background:var(--mint);line-height:1.5}.form-status.error{color:#9f3c31;background:#f9e8e4}.notice-box{margin-top:20px;padding:22px 25px;border-radius:20px;color:#53645b;background:#eaf1ed}.notice-box p{margin:6px 0 0;line-height:1.65}.contact-guide{display:grid;gap:22px}.contact-guide>div{padding-top:20px;border-top:1px solid var(--line)}.contact-guide p{margin:6px 0 0;color:var(--muted);line-height:1.55}.help-body{display:grid;min-height:100vh;place-items:center;padding:20px;background:radial-gradient(circle at top right,#dff2e9 0,transparent 35%),#f7f8f5}.help-card{width:min(100%,520px);padding:34px;border:1px solid var(--line);border-radius:28px;background:white;box-shadow:var(--shadow)}.mini-brand{display:flex;align-items:center;gap:10px;margin-bottom:35px}.help-card h1{font-size:clamp(2.1rem,8vw,3.2rem)}.help-card>p:not(.eyebrow){margin:20px 0 26px;color:var(--muted);line-height:1.7}.help-card .button{width:100%}.help-card small{display:block;margin-top:14px;color:#8a968f;text-align:center}.help-card .mini-brand{cursor:default}@media(max-width:780px){.wrap{width:min(100% - 28px,1120px)}.site-nav{display:none}.site-nav.open{position:absolute;top:65px;right:14px;display:grid;width:210px;padding:8px;border:1px solid var(--line);border-radius:16px;background:#fff;box-shadow:var(--shadow)}.menu-button{display:block}.hero{grid-template-columns:1fr;gap:50px;min-height:auto;padding-block:65px}.hero h1{font-size:clamp(2.8rem,14vw,4.5rem)}.phone-preview{width:min(100%,390px)}.section{padding-block:78px}.feature-grid,.split,.purchase-layout,.contact-layout{grid-template-columns:1fr}.split{gap:45px}.cta-card{align-items:flex-start;flex-direction:column;margin-block:55px;padding:28px}.cta-card .button{width:100%}.footer-inner{align-items:flex-start;flex-direction:column}.subpage{padding-block:60px 85px}.subpage-title{margin-bottom:30px}.product-card,.inquiry-card,.contact-guide{padding:23px}.price-note{align-items:flex-start;flex-direction:column}}@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important}}
.legal-document{max-width:900px}.legal-meta{margin:12px 0 35px;color:var(--muted)}.legal-section{margin:18px 0;padding:26px;border:1px solid var(--line);border-radius:22px;background:#fff}.legal-section h2{margin:0 0 14px;font-size:1.35rem}.legal-section h3{margin:22px 0 8px}.legal-section p,.legal-section li{color:#53645b;line-height:1.7}.legal-section table{width:100%;border-collapse:collapse;font-size:.9rem}.legal-section th,.legal-section td{padding:12px;border:1px solid var(--line);vertical-align:top;text-align:left;white-space:normal}.legal-section th{background:#edf5f1}.legal-warning{padding:16px;border-radius:14px;color:#783e20;background:#fff0dd}.footer-links{flex-wrap:wrap}@media(max-width:620px){.legal-section{padding:19px;overflow-x:auto}.legal-section table{min-width:620px}}
`;

export const PUBLIC_SCRIPT = `
const menu=document.querySelector('#menu-button');const nav=document.querySelector('#site-nav');menu?.addEventListener('click',()=>{const open=nav?.classList.toggle('open')||false;menu.setAttribute('aria-expanded',String(open))});
for(const form of document.querySelectorAll('.inquiry-form')){form.addEventListener('submit',async event=>{event.preventDefault();const button=form.querySelector('button[type="submit"]');const status=form.querySelector('.form-status');button.disabled=true;status.hidden=true;status.classList.remove('error');const data=Object.fromEntries(new FormData(form));try{const response=await fetch('/v1/public/inquiries',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});const body=await response.json().catch(()=>({}));if(!response.ok)throw new Error(body?.error?.message||'문의 접수에 실패했습니다.');form.reset();status.textContent='접수됐습니다. 확인 후 입력하신 연락처로 답변드리겠습니다.';status.hidden=false}catch(error){status.textContent=error.message||'문의 접수에 실패했습니다.';status.classList.add('error');status.hidden=false}finally{button.disabled=false}})}
`;

function inquiryForm(type: "PURCHASE" | "SUPPORT"): string {
  const purchase = type === "PURCHASE";
  return `<section class="inquiry-card"><h2>${purchase ? "무료 발급 요청" : "문의 내용 남기기"}</h2><p class="form-intro">${purchase ? "관리자가 제품 키를 발급해 안내할 전화번호를 입력해주세요." : "답변을 받을 전화번호와 차량번호 뒤 4자리를 입력해주세요."}</p><form class="inquiry-form"><input type="hidden" name="type" value="${type}"><label>전화번호<input name="contact" type="tel" inputmode="tel" minlength="9" maxlength="20" pattern="0[0-9() -]{8,19}" placeholder="010-0000-0000" autocomplete="tel" required></label><label>차량번호 뒤 4자리<input name="vehicleNumber" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" placeholder="1234" required></label><label>${purchase ? "추가 요청사항 (선택)" : "문의 내용"}<textarea name="message" maxlength="1000" placeholder="${purchase ? "사용 중인 운행기록장치 모델이나 차량 수를 적어주세요." : "오류 문구, 운행기록장치 모델 등 필요한 내용을 적어주세요."}" ${purchase ? "" : "required"}></textarea></label><label class="honeypot" aria-hidden="true">웹사이트<input name="website" tabindex="-1" autocomplete="off"></label><label class="privacy-check"><input name="privacyConsent" type="checkbox" value="yes" required><span>문의 처리에 필요한 전화번호, 차량번호 뒤 4자리와 문의 내용을 수집해 90일간 보관하고, 관리자 알림을 위해 Telegram Bot API로 전송하는 것에 동의합니다.</span></label><p class="form-status" role="status" hidden></p><button class="button primary" type="submit">${purchase ? "무료 발급 요청 접수" : "문의 접수"}</button></form></section>`;
}

export function publicPage(title: string, description: string, active: PublicPage, body: string): string {
  const nav = (key: PublicPage, href: string, label: string) => `<a href="${href}"${active === key ? ' class="active" aria-current="page"' : ""}>${label}</a>`;
  return `<!doctype html><html lang="ko"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="description" content="${description}"><title>${title} · eTAS 간편 제출</title><link rel="stylesheet" href="/site/styles.css"><script src="/site/app.js" defer></script></head><body><header class="site-header"><div class="header-inner wrap"><a class="logo" href="/"><span class="logo-mark">ET</span><span>eTAS 간편 제출</span></a><button id="menu-button" class="menu-button" type="button" aria-label="메뉴 열기" aria-expanded="false">☰</button><nav id="site-nav" class="site-nav" aria-label="주 메뉴">${nav("home", "/", "서비스 소개")}${nav("product-key", "/product-key", "제품 키")}${nav("contact", "/contact", "문의하기")}</nav></div></header>${body}<footer class="site-footer"><div class="footer-inner wrap"><div><strong>eTAS 간편 제출</strong><p>운행기록 제출 자동화 서비스 · Android 베타</p></div><div class="footer-links"><a href="/contact">문의하기</a><a href="/privacy">개인정보처리방침</a><a href="/location-terms">개인위치정보 처리 안내</a></div></div></footer></body></html>`;
}
